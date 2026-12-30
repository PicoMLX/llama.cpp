import { StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { MessageRole, MessageType, ToolPermissionDecision, ToolSource } from '$lib/enums';
import { MCPService } from '$lib/services/mcp.service';
import { OpenResponsesService } from '$lib/services/open-responses';
import { ToolsService } from '$lib/services/tools.service';
import { AgenticGates } from '$lib/stores/agentic/gates.svelte';
import { mcpStore } from '$lib/stores/mcp/index.svelte';
import { permissionsStore } from '$lib/stores/permissions.svelte';
import { serverStore } from '$lib/stores/server.svelte';
import { settingsStore } from '$lib/stores/settings/index.svelte';
import { toolsStore } from '$lib/stores/tools.svelte';
import type {
	ApiLlamaCppServerProps,
	DatabaseMessage,
	MCPConnection,
	PicoToolInfo,
	ResponsesMcpCallItem,
	ResponsesMcpItem
} from '$lib/types';
import {
	isPicoMcpUrl,
	mcpCallErrorText,
	mcpItemRuns,
	picoDocumentPreviewPath,
	picoToolFilePath,
	picoToolFiles,
	serializeStoredToolCalls,
	splitStoredToolCalls,
	unansweredApprovalRequests
} from '$lib/utils/pico-tools';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Streams mirror OpenAI's documented Responses MCP items and events (openai npm SDK 7.65.0, resources/responses/responses.d.ts).
const fixturesDir = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'open-responses');
const fixture = (name: string) => readFileSync(resolve(fixturesDir, name), 'utf8');
const PICO_ORIGIN = 'http://pico.local:8080/';
const listItem: ResponsesMcpItem = {
	id: 'mcpl_1',
	server_label: 'pico',
	tools: [{ input_schema: { type: 'object' }, name: 'weather_current' }],
	type: 'mcp_list_tools'
};
const weatherCall: ResponsesMcpItem = {
	approval_request_id: null,
	arguments: '{"location":"Amsterdam"}',
	error: null,
	id: 'mcp_1',
	name: 'weather_current',
	output: '{"temperature_c":12}',
	server_label: 'pico',
	status: 'completed',
	type: 'mcp_call'
};
const reminderRequest: ResponsesMcpItem = {
	arguments: '{"title":"Buy milk"}',
	id: 'mcpr_1',
	name: 'reminders_create',
	server_label: 'pico',
	type: 'mcp_approval_request'
};
const picoTools: PicoToolInfo[] = [
	{ approvalRequired: false, name: 'weather_current', title: 'Current Weather' },
	{ approvalRequired: true, name: 'reminders_create', title: 'Create Reminder' },
	{ approvalRequired: true, name: 'files_write', title: 'Write File' }
];

function streamResponse(body: string): Response {
	return new Response(
		new ReadableStream({
			start(controller) {
				controller.enqueue(new TextEncoder().encode(body));
				controller.close();
			}
		}),
		{ status: 200 }
	);
}

function storedAssistant(content: string, items: unknown[]): DatabaseMessage {
	return {
		children: [],
		content,
		convId: 'conv-1',
		id: 'assistant-1',
		parent: null,
		role: MessageRole.ASSISTANT,
		timestamp: 0,
		toolCalls: JSON.stringify(items),
		type: MessageType.TEXT
	};
}

function usePicoServer(): void {
	serverStore.props = { server_name: 'Pico AI Server' } as ApiLlamaCppServerProps;
}

beforeEach(() => {
	const storage = new Map<string, string>();

	vi.stubGlobal('location', new URL(PICO_ORIGIN));
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => storage.get(key) ?? null,
		removeItem: (key: string) => storage.delete(key),
		setItem: (key: string, value: string) => storage.set(key, value)
	});
});

afterEach(() => {
	serverStore.props = null;
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('Pico MCP stream items', () => {
	it('reports a streamed mcp_call live, then with its result, in text order', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue(streamResponse(fixture('openai-mcp-call.sse')))
		);

		const snapshots: ResponsesMcpItem[][] = [];
		const onComplete = vi.fn();

		await OpenResponsesService.sendMessage([{ content: 'Weather?', role: 'user' }], {
			onComplete,
			onMcpItems: (items: ResponsesMcpItem[]) => snapshots.push(items),
			stream: true
		});

		const live = snapshots.find((items) =>
			items.some((item) => item.type === 'mcp_call' && item.arguments === '{"location":')
		);

		expect(live?.find((item) => item.type === 'mcp_call')).toMatchObject({
			arguments: '{"location":',
			status: 'in_progress'
		});

		const final = snapshots.at(-1)!;

		expect(final.map((item) => item.type)).toEqual(['mcp_list_tools', 'mcp_call']);
		expect(final[0]).toMatchObject({ content_offset: 0, tools: [{ name: 'weather_current' }] });
		expect(final[1]).toEqual({
			approval_request_id: null,
			arguments: '{"location":"Amsterdam"}',
			content_offset: 'Let me check.'.length,
			error: null,
			id: 'mcp_1',
			name: 'weather_current',
			output: '{"temperature_c":12,"condition":"Cloudy"}',
			server_label: 'pico',
			status: 'completed',
			type: 'mcp_call'
		});

		const [content, , , toolCalls, finishReason] = onComplete.mock.calls[0];

		expect(content).toBe('Let me check.It is 12 C and cloudy.');
		expect(toolCalls).toBeUndefined();
		expect(finishReason).toBe('stop');
	});

	it('ends the response on an unanswered mcp_approval_request', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue(streamResponse(fixture('openai-mcp-approval.sse')))
		);

		let items: ResponsesMcpItem[] = [];

		const onComplete = vi.fn();

		await OpenResponsesService.sendMessage([{ content: 'Remind me', role: 'user' }], {
			onComplete,
			onMcpItems: (next: ResponsesMcpItem[]) => (items = next),
			stream: true
		});

		expect(unansweredApprovalRequests(items)).toEqual([
			{ ...reminderRequest, content_offset: 'I will add that reminder.'.length }
		]);
		expect(onComplete.mock.calls[0][0]).toBe('I will add that reminder.');
	});

	it('reads mcp items from a non-stream response', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue(
				new Response(
					JSON.stringify({
						id: 'resp_1',
						output: [
							weatherCall,
							{ content: [{ text: 'Cloudy.', type: 'output_text' }], type: 'message' }
						],
						status: 'completed'
					}),
					{ status: 200 }
				)
			)
		);

		const onMcpItems = vi.fn();

		await OpenResponsesService.sendMessage([{ content: 'Weather?', role: 'user' }], {
			onMcpItems,
			stream: false
		});

		expect(onMcpItems).toHaveBeenCalledWith([{ ...weatherCall, content_offset: 0 }]);
	});
});

describe('tool permissions', () => {
	it('uses the enabled source for both the advertised schema and the MCP connection', async () => {
		const name = 'get_datetime';
		const connection = (description: string) =>
			({ tools: [{ description, name }] }) as unknown as MCPConnection;
		const connections = mcpStore.getConnections();
		const first = connection('First MCP clock');
		const second = connection('Second MCP clock');

		connections.set('clock-a', first);
		connections.set('clock-b', second);
		try {
			expect(toolsStore.getEnabledToolEntries().get(name)?.key).toBe('browser:get_datetime');

			const enabled = toolsStore.getEnabledToolEntries(
				new Set(['browser:get_datetime', 'mcp-clock-a:get_datetime']),
				new Set()
			);
			const entry = enabled.get(name);

			expect(entry?.key).toBe('mcp-clock-b:get_datetime');
			expect(entry?.definition.function.description).toBe('Second MCP clock');
			const call = vi
				.spyOn(MCPService, 'callTool')
				.mockResolvedValue({ content: 'second', isError: false });

			await mcpStore.executeTool(
				{ function: { arguments: '{}', name }, id: 'clock-call' },
				undefined,
				entry?.serverId
			);
			expect(call).toHaveBeenCalledWith(second, { arguments: {}, name }, undefined);
		} finally {
			connections.delete('clock-a');
			connections.delete('clock-b');
		}
	});

	it('keeps a server-wide grant on one connection when two servers share a label', async () => {
		const connections = mcpStore.getConnections();
		const tools = [{ name: 'read' }, { name: 'write' }];

		vi.spyOn(mcpStore, 'getServerDisplayName').mockReturnValue('Shared name');
		connections.set('first', { tools } as unknown as MCPConnection);
		connections.set('second', { tools } as unknown as MCPConnection);
		try {
			const gates = new AgenticGates();
			const decision = gates.requestPermission('conv-1', 'read', 'Shared name', undefined, {
				permissionKey: 'mcp-second:read',
				source: ToolSource.MCP
			});

			gates.resolvePermission('conv-1', ToolPermissionDecision.ALWAYS_SERVER);
			await decision;
			for (const { name } of tools) {
				expect(permissionsStore.hasTool(`mcp-first:${name}`)).toBe(false);
				expect(permissionsStore.hasTool(`mcp-second:${name}`)).toBe(true);
			}
		} finally {
			for (const id of ['first', 'second']) {
				connections.delete(id);
				for (const { name } of tools) permissionsStore.revokeTool(`mcp-${id}:${name}`);
			}
		}
	});

	it('reads the browser clock without prompting or saving a user grant', async () => {
		const gates = new AgenticGates();
		const decision = gates.requestPermission('conv-1', 'get_datetime', 'Browser Tools');

		expect(gates.getPendingPermissionRequest('conv-1')).toBeNull();
		expect(await decision).toBe(ToolPermissionDecision.ONCE);
		expect(permissionsStore.hasTool('browser:get_datetime')).toBe(false);
	});

	it.each([
		['get_datetime', 'pico:get_datetime'],
		['get_datetime', 'server:get_datetime'],
		['get_datetime', 'mcp-another:get_datetime'],
		['run_javascript', 'browser:run_javascript']
	])('still prompts for %s with permission key %s', async (toolName, permissionKey) => {
		const gates = new AgenticGates();
		const decision = gates.requestPermission('conv-1', toolName, 'Tools', undefined, {
			permissionKey
		});

		expect(gates.getPendingPermissionRequest('conv-1')?.toolName).toBe(toolName);
		gates.resolvePermission('conv-1', ToolPermissionDecision.DENY);
		expect(await decision).toBe(ToolPermissionDecision.DENY);
	});
});

describe('Pico mcp tool entry', () => {
	it('sends the entry it is given next to the function tools', async () => {
		usePicoServer();
		const fetchMock = vi.fn().mockResolvedValue(streamResponse(fixture('openai-mcp-call.sse')));

		vi.stubGlobal('fetch', fetchMock);

		const entry = {
			allowed_tools: ['weather_current', 'reminders_create'],
			require_approval: { never: { tool_names: ['weather_current'] } },
			server_label: 'pico',
			server_url: `${PICO_ORIGIN}mcp`,
			type: 'mcp' as const
		};

		await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			picoMcpTool: entry,
			tools: [
				{
					function: { name: 'get_datetime', parameters: { type: 'object' } },
					type: 'function'
				}
			]
		});

		const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);

		expect(body.tools).toEqual([
			{ name: 'get_datetime', parameters: { type: 'object' }, type: 'function' },
			entry
		]);
	});

	it('names no Pico tools in a request without an entry', async () => {
		usePicoServer();
		const fetchMock = vi.fn().mockResolvedValue(streamResponse(fixture('openai-mcp-call.sse')));

		vi.stubGlobal('fetch', fetchMock);

		await OpenResponsesService.sendMessage([{ content: 'Title this chat', role: 'user' }], {});

		const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);

		expect(body.tools).toEqual([
			{ allowed_tools: [], server_label: 'pico', server_url: `${PICO_ORIGIN}mcp`, type: 'mcp' }
		]);
	});

	it('allows enabled tools and never asks for approval-free or always-allowed ones', async () => {
		usePicoServer();
		vi.spyOn(ToolsService, 'listPicoTools').mockResolvedValue(picoTools);
		await toolsStore.fetchPicoTools();
		permissionsStore.allowTool('pico:reminders_create');

		const entry = toolsStore.getPicoMcpTool(new Set(['pico:files_write']), new Set());

		permissionsStore.revokeTool('pico:reminders_create');

		expect(entry).toEqual({
			allowed_tools: ['weather_current', 'reminders_create'],
			require_approval: { never: { tool_names: ['weather_current', 'reminders_create'] } },
			server_label: 'pico',
			server_url: `${PICO_ORIGIN}mcp`,
			type: 'mcp'
		});
		expect(toolsStore.getPicoMcpTool(new Set(), new Set([ToolSource.PICO]))).toEqual({
			allowed_tools: [],
			server_label: 'pico',
			server_url: `${PICO_ORIGIN}mcp`,
			type: 'mcp'
		});
		expect(
			toolsStore
				.getEnabledToolsForLLM(new Set(), new Set())
				.map((tool) => tool.function.name)
				.filter((name) => picoTools.some((tool) => tool.name === name))
		).toEqual([]);
	});

	it('asks Pico before a tool it lists as always asking, even when the user always allows it', async () => {
		usePicoServer();
		const query = 'mcp__filemaker__execute_filemaker_sql';

		vi.spyOn(ToolsService, 'listPicoTools').mockResolvedValue([
			...picoTools,
			{ alwaysAsks: true, approvalRequired: true, name: query, title: 'Execute FileMaker SQL' }
		]);
		await toolsStore.fetchPicoTools();
		permissionsStore.allowTool(toolsStore.getPicoToolKey(query));

		const entry = toolsStore.getPicoMcpTool(new Set(['pico:files_write']), new Set());

		permissionsStore.revokeTool(toolsStore.getPicoToolKey(query));

		expect(entry).toEqual({
			allowed_tools: ['weather_current', 'reminders_create', query],
			require_approval: { never: { tool_names: ['weather_current'] } },
			server_label: 'pico',
			server_url: `${PICO_ORIGIN}mcp`,
			type: 'mcp'
		});
	});

	it('"Always allow all tools from Pico" keeps the key of a Pico tool named like a WebUI tool', async () => {
		usePicoServer();
		vi.spyOn(ToolsService, 'listPicoTools').mockResolvedValue([
			...picoTools,
			{ approvalRequired: true, name: 'get_datetime', title: 'Pico Time' }
		]);
		await toolsStore.fetchPicoTools();

		const gates = new AgenticGates();
		const decision = gates.requestPermission('conv-1', 'reminders_create', 'Pico', undefined, {
			permissionKey: 'pico:reminders_create'
		});

		gates.resolvePermission('conv-1', ToolPermissionDecision.ALWAYS_SERVER);
		await decision;

		expect(
			['pico:get_datetime', 'pico:reminders_create', 'browser:get_datetime'].map((key) =>
				permissionsStore.hasTool(key)
			)
		).toEqual([true, true, false]);

		for (const key of permissionsStore.tools) permissionsStore.revokeTool(key);
	});

	it('coalesces a pending listing and drops it when a different account lists its tools', async () => {
		usePicoServer();
		const previousKey = settingsStore.config.apiKey;

		let finishFirst!: (tools: PicoToolInfo[]) => void;

		const pending = new Promise<PicoToolInfo[]>((resolve) => (finishFirst = resolve));
		const list = vi
			.spyOn(ToolsService, 'listPicoTools')
			.mockReturnValueOnce(pending)
			.mockResolvedValue([]);

		try {
			settingsStore.config.apiKey = 'key-a';
			const first = toolsStore.fetchPicoTools();
			const concurrent = toolsStore.fetchPicoTools();

			expect(toolsStore.picoToolsLoading).toBe(true);
			expect(list).toHaveBeenCalledTimes(1);

			settingsStore.config.apiKey = 'key-b';
			expect(toolsStore.picoToolsLoading).toBe(false);
			expect(await toolsStore.fetchPicoTools()).toBe(true);
			finishFirst(picoTools);

			expect(await first).toBe(false);
			expect(await concurrent).toBe(false);
			expect(toolsStore.hasListedPicoTools).toBe(true);
			expect(toolsStore.picoTools).toEqual([]);
			expect(toolsStore.picoToolsError).toBeNull();
		} finally {
			settingsStore.config.apiKey = previousKey;
		}
	});

	it('shares one listener and re-lists after changes during the first request', async () => {
		usePicoServer();
		const initial = Promise.withResolvers<MCPConnection>();
		const listTools = vi.fn().mockResolvedValue({
			tools: [
				{ _meta: { 'pico/approval': 'always' }, name: 'new_tool' },
				{ name: 'list_scheduled_tasks' }
			]
		});
		const connect = vi.spyOn(MCPService, 'connect').mockReturnValue(initial.promise);
		const disconnect = vi.spyOn(MCPService, 'disconnect').mockResolvedValue();
		const stopFirst = toolsStore.watchPicoTools();
		const stopSecond = toolsStore.watchPicoTools();
		const changed = connect.mock.calls[0][5]!.tools!.onChanged;

		stopFirst();
		changed(null, null);
		changed(null, null);
		initial.resolve({
			client: { listTools },
			serverCapabilities: { tools: { listChanged: true } },
			tools: [{ name: 'old_tool' }]
		} as unknown as MCPConnection);
		await vi.waitFor(() => expect(toolsStore.picoToolsLoading).toBe(false));
		expect(toolsStore.picoTools).toMatchObject([{ alwaysAsks: true, name: 'new_tool' }]);
		expect(connect).toHaveBeenCalledOnce();
		expect(listTools).toHaveBeenCalledOnce();
		expect(disconnect).not.toHaveBeenCalled();

		stopSecond();
		changed(null, null);
		expect(disconnect).toHaveBeenCalledOnce();
		expect(listTools).toHaveBeenCalledOnce();
		expect(connect).toHaveBeenCalledOnce();
	});

	it('keeps a shared discovery alive when the last picker closes during a send', async () => {
		usePicoServer();
		const initial = Promise.withResolvers<MCPConnection>();
		const connect = vi.spyOn(MCPService, 'connect').mockReturnValue(initial.promise);
		const disconnect = vi.spyOn(MCPService, 'disconnect').mockResolvedValue();
		const close = toolsStore.watchPicoTools();
		const send = toolsStore.fetchPicoTools();

		close();
		initial.resolve({
			serverCapabilities: { tools: { listChanged: true } },
			tools: [{ name: 'weather_current' }]
		} as unknown as MCPConnection);

		expect(await send).toBe(true);
		expect(toolsStore.getPicoMcpTool()?.allowed_tools).toEqual(['weather_current']);
		expect(connect).toHaveBeenCalledOnce();
		expect(disconnect).toHaveBeenCalledOnce();
	});

	it('reconnects once if the open picker session expired and accepts an empty new list', async () => {
		usePicoServer();
		const serverCapabilities = { tools: { listChanged: true } };
		const expired = {
			client: { listTools: vi.fn().mockRejectedValue(new StreamableHTTPError(404, 'Expired')) },
			serverCapabilities,
			tools: [{ name: 'old' }]
		};
		const replacement = {
			client: { listTools: vi.fn().mockResolvedValue({ tools: [] }) },
			serverCapabilities,
			tools: []
		};
		const connect = vi
			.spyOn(MCPService, 'connect')
			.mockResolvedValueOnce(expired as unknown as MCPConnection)
			.mockResolvedValueOnce(replacement as unknown as MCPConnection);
		const disconnect = vi.spyOn(MCPService, 'disconnect').mockResolvedValue();
		const close = toolsStore.watchPicoTools();

		try {
			await vi.waitFor(() => expect(toolsStore.picoToolsLoading).toBe(false));
			connect.mock.calls[0][5]!.tools!.onChanged(null, null);
			await vi.waitFor(() => expect(toolsStore.picoTools).toEqual([]));
			expect(toolsStore.hasListedPicoTools).toBe(true);
			expect(connect).toHaveBeenCalledTimes(2);
			expect(disconnect).toHaveBeenCalledWith(expired);
		} finally {
			close();
		}
		expect(disconnect).toHaveBeenCalledWith(replacement);
	});

	it('releases a late connection and ignores notifications from a previous account', async () => {
		usePicoServer();
		const previousKey = settingsStore.config.apiKey;
		const initial = Promise.withResolvers<MCPConnection>();
		const old = { serverCapabilities: { tools: { listChanged: true } }, tools: [{ name: 'old' }] };
		const legacy = { serverCapabilities: { tools: {} }, tools: [{ name: 'current' }] };
		const connect = vi
			.spyOn(MCPService, 'connect')
			.mockReturnValueOnce(initial.promise)
			.mockResolvedValue(legacy as unknown as MCPConnection);
		const disconnect = vi.spyOn(MCPService, 'disconnect').mockResolvedValue();

		settingsStore.config.apiKey = 'key-a';
		const stop = toolsStore.watchPicoTools();
		const changed = connect.mock.calls[0][5]!.tools!.onChanged;

		stop();
		settingsStore.config.apiKey = 'key-b';
		const close = toolsStore.watchPicoTools();

		try {
			await vi.waitFor(() => expect(toolsStore.picoToolsLoading).toBe(false));
			expect(disconnect).toHaveBeenCalledWith(legacy);
			initial.resolve(old as unknown as MCPConnection);
			await vi.waitFor(() => expect(disconnect).toHaveBeenCalledWith(old));
			changed(null, null);
			expect(toolsStore.picoTools).toMatchObject([{ name: 'current' }]);
			expect(connect).toHaveBeenCalledTimes(2);
		} finally {
			close();
			settingsStore.config.apiKey = previousKey;
		}
	});

	it('clears stale tools when a refresh fails and can retry immediately', async () => {
		usePicoServer();
		const list = vi.spyOn(ToolsService, 'listPicoTools').mockResolvedValue(picoTools);

		vi.spyOn(console, 'warn').mockImplementation(() => {});

		await toolsStore.fetchPicoTools();
		list.mockRejectedValueOnce(new Error('offline'));
		expect(await toolsStore.fetchPicoTools()).toBe(false);
		expect(toolsStore.picoTools).toEqual([]);
		expect(toolsStore.picoToolsError).toBeTruthy();
		expect(toolsStore.hasListedPicoTools).toBe(false);

		expect(await toolsStore.fetchPicoTools()).toBe(true);
		expect(toolsStore.picoTools).toEqual(picoTools);
		expect(toolsStore.picoToolsError).toBeNull();
	});

	it('fails a listing whose tools/list failed instead of listing no tools', async () => {
		usePicoServer();
		vi.spyOn(MCPService, 'connect').mockResolvedValue({
			client: { listTools: vi.fn().mockRejectedValue(new Error('tools/list failed')) },
			tools: []
		} as unknown as MCPConnection);
		vi.spyOn(MCPService, 'disconnect').mockResolvedValue();

		await expect(ToolsService.listPicoTools()).rejects.toThrow('tools/list failed');
	});

	it('lists Pico tools from /mcp with their title, icons and approval decision', async () => {
		usePicoServer();
		const icon = { mimeType: 'image/svg+xml', sizes: ['any'], src: 'data:image/svg+xml;base64,AA' };
		const connect = vi.spyOn(MCPService, 'connect').mockResolvedValue({
			tools: [
				{
					_meta: { 'pico/approval': 'none' },
					annotations: { readOnlyHint: true },
					icons: [icon],
					inputSchema: { type: 'object' },
					name: 'weather_current',
					title: 'Current Weather'
				},
				{
					_meta: { 'pico/approval': 'required' },
					inputSchema: { type: 'object' },
					name: 'reminders_create',
					title: 'Create Reminder'
				},
				{
					_meta: { 'pico/approval': 'always' },
					inputSchema: { type: 'object' },
					name: 'mcp__filemaker__execute_filemaker_sql',
					title: 'Execute FileMaker SQL'
				},
				{ inputSchema: { type: 'object' }, name: 'external_tool' }
			]
		} as unknown as MCPConnection);
		const disconnect = vi.spyOn(MCPService, 'disconnect').mockResolvedValue();
		const tools = await ToolsService.listPicoTools();

		expect(connect.mock.calls[0][1]).toMatchObject({
			transport: 'streamable_http',
			url: `${PICO_ORIGIN}mcp`
		});
		expect(disconnect).toHaveBeenCalledOnce();
		expect(tools).toEqual([
			{
				alwaysAsks: false,
				approvalRequired: false,
				icons: [icon],
				inputSchema: { type: 'object' },
				name: 'weather_current',
				readOnly: true,
				title: 'Current Weather'
			},
			{
				alwaysAsks: false,
				approvalRequired: true,
				inputSchema: { type: 'object' },
				name: 'reminders_create',
				title: 'Create Reminder'
			},
			{
				alwaysAsks: true,
				approvalRequired: true,
				inputSchema: { type: 'object' },
				name: 'mcp__filemaker__execute_filemaker_sql',
				title: 'Execute FileMaker SQL'
			},
			{
				alwaysAsks: false,
				approvalRequired: true,
				inputSchema: { type: 'object' },
				name: 'external_tool'
			}
		]);
	});
});

describe('Pico mcp items in history', () => {
	it('sends only a summary for a saved Pico map PNG while keeping the full chat result', () => {
		const imageData =
			'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
		const output = JSON.stringify({ imageData, mimeType: 'image/png' });
		const call: ResponsesMcpItem = { ...weatherCall, name: 'maps_generate', output };
		const scope = 'bound-pico-chat';
		const saved = { ...call, pico_app_scope: scope };
		const message = storedAssistant('', [saved]);
		const followup = { content: 'What is nearby?', role: 'user' as const };

		expect(OpenResponsesService.convertMessagesToInput([message, followup])).toEqual([
			{ ...call, output: '{"generated":true,"mimeType":"image/png"}' },
			followup
		]);
		expect(splitStoredToolCalls(message.toolCalls).mcpItems).toEqual([saved]);

		for (const change of [
			{ name: 'mcp__thirdparty__maps_generate' },
			{ server_label: 'other' },
			{ pico_app_scope: undefined },
			{ status: 'failed' as const },
			{ error: 'Denied' },
			{ output: 'not JSON' },
			{ output: JSON.stringify({ imageData, mimeType: 'image/jpeg' }) },
			{ output: JSON.stringify({ imageData: 'broken PNG', mimeType: 'image/png' }) },
			{ output: JSON.stringify({ caption: 'Map metadata', imageData, mimeType: 'image/png' }) }
		]) {
			const { pico_app_scope: _scope, ...wire } = { ...saved, ...change };

			expect(
				OpenResponsesService.convertMessagesToInput([
					storedAssistant('', [{ ...saved, ...change }]),
					followup
				])
			).toEqual([wire, followup]);
		}
	});

	it('keeps the files Pico named on a call out of later requests, and in the saved chat', () => {
		const files = [
			{ bytes: 68, id: `pfile-${'a1'.repeat(16)}`, mime_type: 'image/png', name: 'chart.png' }
		];
		const saved: ResponsesMcpItem = { ...weatherCall, metadata: { pico_files: files } };
		const message = storedAssistant('', [saved]);
		const followup = { content: 'Thanks', role: 'user' as const };

		expect(OpenResponsesService.convertMessagesToInput([message, followup])).toEqual([
			weatherCall,
			followup
		]);
		expect(splitStoredToolCalls(message.toolCalls).mcpItems).toEqual([saved]);
	});

	it('sends stored items in model order, marks a cut-off call and denies an unanswered approval', () => {
		const running: ResponsesMcpItem = {
			arguments: '{}',
			id: 'mcp_9',
			name: 'weather_current',
			server_label: 'pico',
			status: 'in_progress',
			type: 'mcp_call'
		};
		const message = storedAssistant('Let me check.It is cloudy. Adding it.', [
			{ ...listItem, content_offset: 0 },
			{ ...weatherCall, content_offset: 13, pico_app_scope: 'local-only' },
			{ ...running, content_offset: 13 },
			{ ...reminderRequest, content_offset: 37 }
		]);

		expect(OpenResponsesService.convertMessagesToInput([message])).toEqual([
			listItem,
			{
				content: 'Let me check.',
				role: 'assistant',
				status: 'completed',
				type: 'message'
			},
			weatherCall,
			{
				...running,
				error: 'The call was interrupted before Pico reported its result.',
				status: 'failed'
			},
			{
				content: 'It is cloudy. Adding it.',
				role: 'assistant',
				status: 'completed',
				type: 'message'
			},
			reminderRequest,
			{ approval_request_id: 'mcpr_1', approve: false, type: 'mcp_approval_response' }
		]);
	});

	it('closes an earlier approval that no call carried out, and keeps the last turn pending', () => {
		const approved: ResponsesMcpItem = {
			approval_request_id: 'mcpr_1',
			approve: true,
			type: 'mcp_approval_response'
		};
		const declined: ResponsesMcpItem = { ...approved, approve: false };
		const closingCall = (error: string) => ({
			approval_request_id: 'mcpr_1',
			arguments: '{"title":"Buy milk"}',
			error,
			id: 'mcp_mcpr_1',
			name: 'reminders_create',
			output: null,
			server_label: 'pico',
			status: 'failed',
			type: 'mcp_call'
		});
		const paused = (response?: ResponsesMcpItem) => ({
			content: '',
			mcp_items: response ? [reminderRequest, response] : [reminderRequest],
			role: 'assistant' as const
		});
		const user = { content: 'Next', role: 'user' as const };

		// a denial the user gave, or the one sent for a request left unanswered
		for (const turn of [paused(declined), paused()]) {
			expect(OpenResponsesService.convertMessagesToInput([turn, user])).toEqual([
				reminderRequest,
				{ approval_request_id: 'mcpr_1', approve: false, type: 'mcp_approval_response' },
				closingCall('The user declined this tool call.'),
				user
			]);
		}

		// an approved call that never reported back
		expect(OpenResponsesService.convertMessagesToInput([paused(approved), user])).toEqual([
			reminderRequest,
			{ approval_request_id: 'mcpr_1', approve: true, type: 'mcp_approval_response' },
			closingCall('The call was interrupted before Pico reported its result.'),
			user
		]);

		// carried out by a later turn's call
		const carriedOut = OpenResponsesService.convertMessagesToInput([
			paused(approved),
			{
				content: 'Added.',
				mcp_items: [{ ...weatherCall, approval_request_id: 'mcpr_1', name: 'reminders_create' }],
				role: 'assistant'
			},
			user
		]);

		expect(carriedOut.filter((item) => (item as { id?: string }).id === 'mcp_mcpr_1')).toEqual([]);

		// the last turn, with only its client tool results after it, stays pending
		expect(
			OpenResponsesService.convertMessagesToInput([
				user,
				paused(declined),
				{ content: '2026-11-27', role: 'tool', tool_call_id: 'call_1' }
			]).some((item) => (item as { type?: string }).type === 'mcp_call')
		).toBe(false);
	});

	it('ends a paused turn on the approval request and its response', () => {
		const input = OpenResponsesService.convertMessagesToInput([
			{ content: 'Remind me', role: 'user' },
			{
				// a tool-only agentic turn has no content
				content: undefined as unknown as string,
				mcp_items: [
					{ ...reminderRequest, content_offset: 0 },
					{
						approval_request_id: 'mcpr_1',
						approve: true,
						content_offset: 0,
						type: 'mcp_approval_response'
					}
				],
				reasoning_content: 'This needs a reminder.',
				role: 'assistant'
			}
		]);

		expect(input).toEqual([
			{ content: 'Remind me', role: 'user' },
			{
				content: [{ text: 'This needs a reminder.', type: 'reasoning_text' }],
				summary: [],
				type: 'reasoning'
			},
			reminderRequest,
			{ approval_request_id: 'mcpr_1', approve: true, type: 'mcp_approval_response' }
		]);
	});

	it('keeps function calls and mcp items apart in stored tool calls', () => {
		const functionCall = {
			function: { arguments: '{}', name: 'get_datetime' },
			id: 'call_1',
			type: 'function'
		};
		const stored = serializeStoredToolCalls([functionCall], [weatherCall]);

		expect(splitStoredToolCalls(stored)).toEqual({
			mcpItems: [weatherCall],
			toolCalls: [functionCall]
		});
		expect(serializeStoredToolCalls(undefined, [])).toBe('');
		expect(splitStoredToolCalls('not json')).toEqual({ mcpItems: [], toolCalls: [] });
	});
});

// Pico Server's real output: PS-2's golden fixtures (ronaldmannak/PicoServer `claude/tools-phase2`, PicoServerTests/Fixtures/ResponsesSDK/responses-mcp-*-stream.txt)
describe("Pico Server's MCP streams", () => {
	async function parse(name: string) {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamResponse(fixture(name))));

		let items: ResponsesMcpItem[] = [];

		const onComplete = vi.fn();

		await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			onComplete,
			onMcpItems: (next: ResponsesMcpItem[]) => (items = next),
			stream: true
		});

		const [content, , , toolCalls] = onComplete.mock.calls[0];

		return { content, items, toolCalls: toolCalls ? JSON.parse(toolCalls) : [] };
	}

	it('retains the connector identity locally after approval and omits it from follow-up input', async () => {
		usePicoServer();
		const name = 'mcp__my_mac__BuildProject';
		const connectorKey = 'xcode:aabbccdd-1234-4567-abcd-123456789012:BuildProject';

		vi.spyOn(ToolsService, 'listPicoTools').mockResolvedValue([
			{
				app: { callable: false, connectorKey, resourceUri: 'ui://pico/xcode', serverLabel: 'pico' },
				approvalRequired: true,
				name
			}
		]);
		await toolsStore.fetchPicoTools();
		const entry = toolsStore.getPicoMcpTool(new Set(), new Set())!;

		expect(entry.allowed_tools).toEqual([name]);
		expect(entry.require_approval).toBeUndefined();
		const stream = fixture('pico-mcp-resume.sse').replaceAll('write_file', name);

		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamResponse(stream)));
		let items: ResponsesMcpItem[] = [];

		await OpenResponsesService.sendMessage([{ content: 'Build the project', role: 'user' }], {
			onMcpItems: (next: ResponsesMcpItem[]) => (items = next),
			picoMcpTool: entry,
			stream: true
		});
		const call = items.find((item) => item.type === 'mcp_call' && item.name === name)!;

		expect(call).toMatchObject({
			approval_request_id: 'mcpr_fixture1',
			pico_connector_app: connectorKey,
			status: 'completed'
		});
		const stored = storedAssistant('', [call]);

		expect(splitStoredToolCalls(stored.toolCalls).mcpItems).toEqual([call]);
		const {
			content_offset: _offset,
			pico_app_scope: _scope,
			pico_connector_app: _key,
			...wire
		} = call;

		expect(OpenResponsesService.convertMessagesToInput([stored])).toEqual([wire]);
	});

	it('reads a call Pico ran without asking', async () => {
		const { content, items, toolCalls } = await parse('pico-mcp-call.sse');

		expect(items.map(({ type }) => type)).toEqual(['mcp_list_tools', 'mcp_call']);
		expect(items[1]).toMatchObject({
			arguments: '{"city":"Paris"}',
			content_offset: 0,
			name: 'weather_current',
			output: '{"city":"Paris","temp_c":21,"conditions":"sunny"}',
			status: 'completed'
		});
		expect(content).toBe("It's 21\u00b0C and sunny in Paris.");
		expect(toolCalls).toEqual([]);
	});

	it('reads a pause on an approval next to a client function call', async () => {
		const { items, toolCalls } = await parse('pico-mcp-approval.sse');

		expect(unansweredApprovalRequests(items)).toEqual([
			expect.objectContaining({ name: 'write_file', type: 'mcp_approval_request' })
		]);
		expect(toolCalls).toEqual([
			expect.objectContaining({
				function: { arguments: '{}', name: 'get_datetime' },
				id: 'call_d1'
			})
		]);
	});

	it('reads the approved call on resume', async () => {
		const { content, items } = await parse('pico-mcp-resume.sse');

		expect(items).toEqual([
			expect.objectContaining({
				approval_request_id: 'mcpr_fixture1',
				error: null,
				name: 'write_file',
				status: 'completed',
				type: 'mcp_call'
			})
		]);
		expect(content).toBe('Saved the weather to notes.txt.');
	});
});

describe('Pico mcp item helpers', () => {
	it('cuts message text where items appeared', () => {
		expect(
			mcpItemRuns('Let me check.It is cloudy.', [
				{ ...weatherCall, content_offset: 13 },
				{ ...listItem, content_offset: 0 }
			])
		).toEqual([
			{ items: [{ ...listItem, content_offset: 0 }], text: '' },
			{ items: [{ ...weatherCall, content_offset: 13 }], text: 'Let me check.' },
			{ items: [], text: 'It is cloudy.' }
		]);
		expect(mcpItemRuns('Answer.', [weatherCall])).toEqual([
			{ items: [weatherCall], text: 'Answer.' }
		]);
		expect(mcpItemRuns('Answer.', [])).toEqual([{ items: [], text: 'Answer.' }]);
	});

	it("recognizes a connection to Pico's own /mcp", () => {
		expect(isPicoMcpUrl(`${PICO_ORIGIN}mcp`)).toBe(true);
		expect(isPicoMcpUrl(`${PICO_ORIGIN}mcp/`)).toBe(true);
		expect(isPicoMcpUrl('./mcp')).toBe(true);
		expect(isPicoMcpUrl('http://other.local:8080/mcp')).toBe(false);
		expect(isPicoMcpUrl('https://mcp.example.com/mcp')).toBe(false);
	});

	it('reads OpenAI error objects and plain strings', () => {
		expect(
			mcpCallErrorText({ code: -32602, message: 'Unknown tool', type: 'mcp_protocol_error' })
		).toBe('Unknown tool');
		expect(
			mcpCallErrorText({ content: [{ text: 'disk full' }], type: 'mcp_tool_execution_error' })
		).toBe('[{"text":"disk full"}]');
		expect(mcpCallErrorText('timed out')).toBe('timed out');
		expect(mcpCallErrorText(null)).toBeNull();
	});
});

describe('Pico tool files', () => {
	const chart = {
		bytes: 68,
		id: `pfile-${'a1'.repeat(16)}`,
		mime_type: 'image/png',
		name: 'chart.png'
	};
	const naming = (pico_files: unknown, metadata?: Record<string, unknown> | null) =>
		({
			...weatherCall,
			metadata: metadata === undefined ? { pico_files } : metadata
		}) as ResponsesMcpCallItem;

	it('reads the files Pico named on a call and skips entries of another shape', () => {
		expect(
			picoToolFiles(
				naming([
					chart,
					{ ...chart, id: 'pfile-chart' },
					{ ...chart, id: `PFILE-${'A1'.repeat(16)}` },
					{ ...chart, bytes: '68' },
					{ ...chart, mime_type: undefined },
					null,
					'chart.png'
				])
			)
		).toEqual([chart]);
		expect(picoToolFiles(naming('chart.png'))).toEqual([]);
		expect(picoToolFiles(naming(undefined, null))).toEqual([]);
		expect(picoToolFiles(weatherCall as ResponsesMcpCallItem)).toEqual([]);
	});

	it("names the chat's route for a file's bytes", () => {
		expect(picoToolFilePath('6f1c2a7e-0d4b-4e8f-9a3c-1b2d3e4f5a6b', chart.id)).toBe(
			`/v1/conversations/6f1c2a7e-0d4b-4e8f-9a3c-1b2d3e4f5a6b/files/${chart.id}/content`
		);
	});
});

it('requests bounded Office and PDF previews on the file’s own conversation route', () => {
	const file = {
		bytes: 1024,
		id: 'pfile-1',
		mime_type: 'application/octet-stream',
		name: 'Plan.DOCX'
	};

	for (const name of ['Plan.DOCX', 'Budget.xlsx', 'Report.pdf', 'Deck.pptx']) {
		expect(picoDocumentPreviewPath('a/b', { ...file, name })).toBe(
			picoToolFilePath('a/b', file.id).replace(/\/content$/, '/preview')
		);
	}
	expect(picoDocumentPreviewPath('a', { ...file, name: 'Report.pdf.html' })).toBeUndefined();
	expect(picoDocumentPreviewPath('a', { ...file, bytes: 17 << 20 })).toBeUndefined();
	expect(picoDocumentPreviewPath('', file)).toBeUndefined();
});
