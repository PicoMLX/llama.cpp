import '../../src/app.css';
import { MockConversationsServer } from '../fixtures/mock-conversations-server';
import approvalStream from '../unit/fixtures/open-responses/openai-mcp-approval.sse?raw';
import approvedCallStream from '../unit/fixtures/open-responses/openai-mcp-approved-call.sse?raw';
import callStream from '../unit/fixtures/open-responses/openai-mcp-call.sse?raw';
import PicoChatScreenHarness from './components/PicoChatScreenHarness.svelte';
import { examplePrompts } from '$lib/components/app/chat/ChatScreen/explore-pico';
import { HEADERS, IS_PICO_BUILD } from '$lib/constants';
import { ServerRole, ToolSource } from '$lib/enums';
import { ChatService } from '$lib/services/chat.service';
import { DatabaseService } from '$lib/services/database.service';
import { localChatStore } from '$lib/services/local-chat-store';
import { ServerChatStore } from '$lib/services/server-chat-store';
import { ToolsService } from '$lib/services/tools.service';
import { draftMessagesStore } from '$lib/stores/chat/drafts.svelte';
import { chatStore } from '$lib/stores/chat/index.svelte';
import { conversationsStore } from '$lib/stores/conversations/index.svelte';
import { modelsStore } from '$lib/stores/models/index.svelte';
import { permissionsStore } from '$lib/stores/permissions.svelte';
import { serverStore } from '$lib/stores/server.svelte';
import { settingsStore } from '$lib/stores/settings/index.svelte';
import { toolsStore } from '$lib/stores/tools.svelte';
import type { ApiLlamaCppServerProps, PicoToolInfo } from '$lib/types';
import { toast } from 'svelte-sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	afterNavigate: () => {},
	beforeNavigate: () => {},
	disableScrollHandling: () => {},
	goto: vi.fn(async () => {}),
	onNavigate: () => {}
}));

// Streams are OpenAI's documented Responses MCP items and events, as Pico sends them
const MODEL = 'Qwen3-8B';
const PICO_TOOLS: PicoToolInfo[] = [
	{ approvalRequired: false, name: 'weather_current', readOnly: true, title: 'Current Weather' },
	{ approvalRequired: true, name: 'reminders_create', title: 'Create Reminder' }
];
const TEXT_STREAM = `event: response.output_text.delta
data: {"type":"response.output_text.delta","sequence_number":0,"output_index":0,"item_id":"msg_9","content_index":0,"delta":"OK, I will not add it."}

event: response.completed
data: {"type":"response.completed","sequence_number":1,"response":{"id":"resp_9","object":"response","status":"completed","model":"${MODEL}","output":[]}}

`;
// Pico resumes only the last turn, so a denial a message follows is closed with a failed call
const DENIED_THEN_NEVER_MIND = [
	{
		arguments: '{"title":"Buy milk"}',
		id: 'mcpr_1',
		name: 'reminders_create',
		server_label: 'pico',
		type: 'mcp_approval_request'
	},
	{ approval_request_id: 'mcpr_1', approve: false, type: 'mcp_approval_response' },
	{
		approval_request_id: 'mcpr_1',
		arguments: '{"title":"Buy milk"}',
		error: 'The user declined this tool call.',
		id: 'mcp_mcpr_1',
		name: 'reminders_create',
		output: null,
		server_label: 'pico',
		status: 'failed',
		type: 'mcp_call'
	},
	{ content: 'Never mind', role: 'user' }
];
const createdIds = new Set<string>();

let completionRequests: number;
/** Pico Server's conversations routes, while it keeps the chats. */
let conversations: MockConversationsServer | null;
let previousConfig: SettingsConfigType;
let responseBodies: Array<Record<string, unknown>>;
/** Headers of each Responses request, with the chat's current item on the server when it came. */
let responseRequests: Array<{ headers: Headers; storedItem: string | null | undefined }>;
let streams: Array<string | ReadableStream<Uint8Array>>;

function sse(body: string | ReadableStream<Uint8Array>): Response {
	return new Response(typeof body === 'string' ? new Blob([body]).stream() : body, {
		headers: { 'Content-Type': 'text/event-stream' }
	});
}

/** A stream that sends `first`, then the rest once the test calls `release`. */
function heldStream(body: string, splitBefore: string) {
	const at = body.indexOf(splitBefore);
	const encoder = new TextEncoder();

	let release = () => {};

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(encoder.encode(body.slice(0, at)));
			release = () => {
				controller.enqueue(encoder.encode(body.slice(at)));
				controller.close();
			};
		}
	});

	return { release: () => release(), stream };
}

async function send(screen: ReturnType<typeof render>, text: string) {
	await screen.getByRole('textbox').fill(text);
	await screen.getByRole('button', { exact: true, name: 'Send' }).click();
}

beforeEach(async () => {
	await page.viewport(1280, 900);
	await DatabaseService.useStore(localChatStore);
	previousConfig = { ...settingsStore.config };
	settingsStore.config = {
		...settingsStore.config,
		apiEndpoint: 'responses',
		customJson: '',
		jsSandboxEnabled: false,
		preEncodeConversation: false,
		systemMessage: '',
		titleGenerationUseLLM: false
	};
	serverStore.role = ServerRole.MODEL;
	serverStore.props = {
		bos_token: '',
		build_info: 'Pico tools test',
		chat_template: '',
		default_generation_settings: { n_ctx: 8192 },
		eos_token: '',
		modalities: { audio: false, vision: false },
		model_alias: MODEL,
		model_path: MODEL,
		role: ServerRole.MODEL,
		server_name: 'Pico AI Server',
		total_slots: 1
	} as unknown as ApiLlamaCppServerProps;
	serverStore.error = null;
	serverStore.loading = false;
	conversationsStore.clearActiveConversation();
	conversationsStore.conversations = [];
	modelsStore.models = [{ capabilities: [], id: MODEL, model: MODEL, name: MODEL }];
	modelsStore.routerModels = [];
	modelsStore.clearSelection();
	modelsStore.loading = false;
	modelsStore.updating = false;
	vi.spyOn(modelsStore, 'fetch').mockResolvedValue();
	vi.spyOn(modelsStore.status, 'ensureLoaded').mockResolvedValue();
	vi.spyOn(modelsStore.status, 'load').mockResolvedValue();
	vi.spyOn(ToolsService, 'listPicoTools').mockResolvedValue(PICO_TOOLS);
	completionRequests = 0;
	conversations = null;
	responseBodies = [];
	responseRequests = [];
	streams = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		const url = new URL(raw, window.location.origin);

		if (conversations && url.pathname.startsWith('/v1/conversation')) {
			return conversations.fetch(input, init);
		}

		if (url.pathname.endsWith('/v1/responses')) {
			const headers = new Headers(init?.headers);
			const convId = headers.get(HEADERS.X_PICO_CONVERSATION_ID_HEADER);

			responseBodies.push(JSON.parse(init?.body as string));
			responseRequests.push({
				headers,
				storedItem: convId ? conversations?.conversations.get(convId)?.current_item_id : undefined
			});

			return sse(streams.shift() ?? TEXT_STREAM);
		}

		if (url.pathname.endsWith('/v1/chat/completions')) {
			completionRequests++;

			return new Response('Not found', { status: 404 });
		}

		if (url.pathname.endsWith('/props')) return Response.json(serverStore.props);

		if (url.pathname.endsWith('/tools')) return new Response('Not found', { status: 404 });

		return Response.json([]);
	});
});

afterEach(async () => {
	const activeId = conversationsStore.activeConversation?.id;

	if (activeId) createdIds.add(activeId);

	for (const id of createdIds) {
		chatStore.cleanupStreaming(id);
		chatStore.dismissResponseError(id);
		ChatService.clearStreamState(id);
		draftMessagesStore.clearDraftMessage(id);
	}
	await DatabaseService.bulkDeleteConversations([...createdIds]);
	createdIds.clear();
	draftMessagesStore.clearDraftMessage(undefined);
	chatStore.errorDialogState = null;
	chatStore.processing.setActiveConversation(null);
	conversationsStore.clearActiveConversation();
	conversationsStore.conversations = [];
	modelsStore.models = [];
	modelsStore.clearSelection();
	serverStore.clear();
	settingsStore.config = previousConfig;
	vi.restoreAllMocks();
});

const isIdle = () =>
	expect(chatStore.isChatLoadingInternal(conversationsStore.activeConversation!.id)).toBe(false);

describe.runIf(IS_PICO_BUILD)('Explore Pico on new chats', () => {
	const directions: PicoToolInfo = {
		app: { callable: true, resourceUri: 'ui://pico/maps', serverLabel: 'pico' },
		approvalRequired: false,
		name: 'maps_directions',
		readOnly: true
	};

	it('drafts each example without sending and returns on the next new chat', async () => {
		vi.mocked(ToolsService.listPicoTools).mockResolvedValue([directions]);
		await toolsStore.fetchPicoTools();
		const screen = render(PicoChatScreenHarness);
		const heading = screen.getByRole('heading', { name: 'Explore Pico' });
		const input = screen.getByRole('textbox');
		const insert = screen.getByRole('button', { name: 'Try in Chat' });
		const next = screen.getByRole('button', { name: 'Next example' });

		await expect.element(heading).toBeVisible();
		await insert.click();
		await expect.element(input).toHaveValue(examplePrompts.maps);
		await next.click();
		await insert.click();
		await expect.element(input).toHaveValue(examplePrompts.steps);
		await next.click();
		await insert.click();
		await expect.element(input).toHaveValue(examplePrompts.notes);
		expect(responseBodies).toHaveLength(0);
		expect(conversationsStore.activeConversation).toBeNull();

		await screen.getByRole('button', { exact: true, name: 'Send' }).click();
		await vi.waitFor(isIdle);
		await expect.element(heading).not.toBeInTheDocument();
		expect(responseBodies).toHaveLength(1);
		createdIds.add(conversationsStore.activeConversation!.id);
		await conversationsStore.openNewChat();
		await expect.element(heading).toBeVisible();
		await expect.element(input).toHaveValue('');
		await expect.element(screen.getByText(examplePrompts.maps)).toBeVisible();

		// New chat is also available while browsing Help in an unsaved chat.
		await screen.getByRole('button', { name: 'Pico Help' }).click();
		await expect.element(screen.getByRole('searchbox')).toBeVisible();
		await conversationsStore.openNewChat();
		await expect.element(heading).toBeVisible();
		await expect.element(screen.getByRole('searchbox')).not.toBeInTheDocument();
	});

	it('still offers examples in a chat with saved instructions and no user message', async () => {
		const chat = await DatabaseService.createConversation('Instructions only');
		const root = await DatabaseService.createRootMessage(chat.id);
		const instructions = await DatabaseService.createSystemMessage(
			chat.id,
			'Keep answers short.',
			root
		);

		await DatabaseService.updateCurrentNode(chat.id, instructions.id);
		await conversationsStore.loadConversations();
		expect(await conversationsStore.loadConversation(chat.id)).toBe(true);
		expect(conversationsStore.activeMessages.at(-1)?.id).toBe(instructions.id);
		const screen = render(PicoChatScreenHarness);

		await expect.element(screen.getByRole('heading', { name: 'Explore Pico' })).toBeVisible();
		await screen.getByRole('button', { name: 'Try in Chat' }).click();
		expect(responseBodies).toHaveLength(0);
		expect(conversationsStore.activeMessages.at(-1)?.content).toBe('Keep answers short.');
	});

	it('keeps the last help answer above the composer on a short screen', async () => {
		await page.viewport(320, 568);
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('button', { name: 'Where are my chats saved?' }).click();
		const guide = screen.getByRole('button', { name: 'View guide' });
		const input = screen.getByRole('textbox');

		await expect.element(guide).toBeVisible();
		await expect
			.poll(() => guide.element().getBoundingClientRect().bottom)
			.toBeLessThan(input.element().getBoundingClientRect().top);
	});

	it('only features Maps while the app is available to this chat and model', async () => {
		await toolsStore.fetchPicoTools();
		const screen = render(PicoChatScreenHarness);
		const maps = screen.getByText(examplePrompts.maps);
		const key = toolsStore.getPicoToolKey(directions.name);

		await expect.element(screen.getByText(examplePrompts.steps)).toBeVisible();
		vi.mocked(ToolsService.listPicoTools).mockResolvedValue([directions]);
		await toolsStore.fetchPicoTools();
		await expect.element(maps).toBeVisible();
		try {
			toolsStore.setToolEnabled(key, false);
			await expect.element(maps).not.toBeInTheDocument();
			toolsStore.setToolEnabled(key, true);
			await expect.element(maps).toBeVisible();
			toolsStore.setCategoryEnabled(ToolSource.PICO, false);
			await expect.element(maps).not.toBeInTheDocument();
		} finally {
			toolsStore.setToolEnabled(key, true);
			toolsStore.setCategoryEnabled(ToolSource.PICO, true);
		}
		vi.mocked(ToolsService.listPicoTools).mockResolvedValue([
			{ ...directions, modelVisible: false }
		]);
		await toolsStore.fetchPicoTools();
		await expect.element(maps).not.toBeInTheDocument();
		await expect.element(screen.getByText(examplePrompts.steps)).toBeVisible();
	});

	it('preserves a personal draft when trying or swapping suggestions', async () => {
		await toolsStore.fetchPicoTools();
		const screen = render(PicoChatScreenHarness);
		const input = screen.getByRole('textbox');
		const insert = screen.getByRole('button', { name: 'Try in Chat' });
		const draft = 'Keep it short.';

		await input.fill(draft);
		await insert.click();
		await expect.element(input).toHaveValue(`${draft}\n\n${examplePrompts.steps}`);
		await screen.getByRole('button', { name: 'Previous example' }).click();
		await insert.click();
		await expect.element(input).toHaveValue(`${draft}\n\n${examplePrompts.notes}`);
		expect(responseBodies).toHaveLength(0);
	});
});

describe('Pico tools in the chat', () => {
	it('sends one pico mcp entry, shows the call live, then a collapsed summary', async () => {
		const held = heldStream(callStream, 'event: response.mcp_call.completed');

		streams.push(held.stream);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Weather in Amsterdam?');

		await expect.element(screen.getByText('Using Current Weather...')).toBeVisible();
		expect(responseBodies[0].tools).toContainEqual({
			allowed_tools: ['weather_current', 'reminders_create'],
			require_approval: { never: { tool_names: ['weather_current'] } },
			server_label: 'pico',
			server_url: new URL('./mcp', window.location.href).href,
			type: 'mcp'
		});
		expect(
			(responseBodies[0].tools as Array<{ name?: string }>).map((tool) => tool.name)
		).not.toContain('weather_current');

		held.release();

		const summary = screen.getByText('Used Current Weather');

		await expect.element(summary).toBeVisible();
		await expect.element(screen.getByText('It is 12 C and cloudy.')).toBeVisible();
		await expect.element(screen.getByText(/"temperature_c":12/)).not.toBeInTheDocument();

		await summary.click();
		await expect.element(screen.getByText(/"temperature_c":12/)).toBeVisible();
		await vi.waitFor(isIdle);
	});

	it('sends to Responses with the pico entry when Chat Completions is the stored endpoint', async () => {
		settingsStore.config.apiEndpoint = 'chat_completions';
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Weather in Amsterdam?');

		await vi.waitFor(() => expect(responseBodies).toHaveLength(1));
		expect(completionRequests).toBe(0);
		expect(responseBodies[0].tools).toContainEqual(
			expect.objectContaining({
				allowed_tools: ['weather_current', 'reminders_create'],
				type: 'mcp'
			})
		);
		await expect.element(screen.getByText('OK, I will not add it.')).toBeVisible();
		await vi.waitFor(isIdle);
	});

	it('refreshes newly enabled and disabled Pico tools on the next send', async () => {
		const list = vi.mocked(ToolsService.listPicoTools);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'First');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(1));
		await vi.waitFor(isIdle);
		const listings = list.mock.calls.length;

		list.mockResolvedValue([
			{ approvalRequired: false, name: 'calendar_query', title: 'Search Events' }
		]);
		await send(screen, 'What does my week look like?');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		expect(list).toHaveBeenCalledTimes(listings + 1);
		expect(responseBodies[1].tools).toContainEqual(
			expect.objectContaining({
				allowed_tools: ['calendar_query'],
				require_approval: { never: { tool_names: ['calendar_query'] } },
				type: 'mcp'
			})
		);
		await vi.waitFor(isIdle);
	});

	it('warns and sends no Pico tools when the current listing fails', async () => {
		await toolsStore.fetchPicoTools();
		vi.mocked(ToolsService.listPicoTools).mockRejectedValueOnce(new Error('offline'));
		const warning = vi.spyOn(toast, 'warning');
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'What does my week look like?');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(1));
		expect(warning).toHaveBeenCalledWith(expect.stringContaining('without'));
		expect(responseBodies[0].tools).toContainEqual(
			expect.objectContaining({ allowed_tools: [], type: 'mcp' })
		);
		await vi.waitFor(isIdle);
	});

	it('asks before a call that needs approval, then sends the approval with the next request', async () => {
		streams.push(approvalStream, approvedCallStream);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Remind me to buy milk');

		await expect.element(screen.getByText(/Allow use of/)).toHaveTextContent('Create Reminder');
		await expect.element(screen.getByText(/"title": "Buy milk"/)).toBeVisible();
		expect(responseBodies).toHaveLength(1);

		await screen.getByRole('button', { exact: true, name: 'Allow once' }).click();

		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		expect((responseBodies[1].input as unknown[]).slice(-3)).toEqual([
			{
				content: 'I will add that reminder.',
				role: 'assistant',
				status: 'completed',
				type: 'message'
			},
			{
				arguments: '{"title":"Buy milk"}',
				id: 'mcpr_1',
				name: 'reminders_create',
				server_label: 'pico',
				type: 'mcp_approval_request'
			},
			{ approval_request_id: 'mcpr_1', approve: true, type: 'mcp_approval_response' }
		]);

		await expect.element(screen.getByText('Used Create Reminder')).toBeVisible();
		await expect.element(screen.getByText('Added: Buy milk.')).toBeVisible();
		await vi.waitFor(isIdle);
	});

	it('keeps a required approval when a later listing changes the tool policy', async () => {
		const key = toolsStore.getPicoToolKey('reminders_create');
		const listing = vi
			.mocked(ToolsService.listPicoTools)
			.mockResolvedValue([PICO_TOOLS[0], { ...PICO_TOOLS[1], alwaysAsks: true }]);

		await toolsStore.fetchPicoTools();
		permissionsStore.allowTool(key);
		const held = heldStream(approvalStream, 'event: response.completed');

		streams.push(held.stream, approvedCallStream);

		try {
			const screen = render(PicoChatScreenHarness);

			await send(screen, 'Remind me to buy milk');
			await vi.waitFor(() => expect(responseBodies).toHaveLength(1));
			listing.mockResolvedValue(PICO_TOOLS);
			await toolsStore.fetchPicoTools();
			held.release();

			await expect.element(screen.getByText(/Allow use of/)).toHaveTextContent('Create Reminder');
			await expect
				.element(screen.getByRole('button', { name: 'More allow options' }))
				.not.toBeInTheDocument();
			expect(responseBodies[0].tools).toContainEqual(
				expect.objectContaining({
					require_approval: { never: { tool_names: ['weather_current'] } }
				})
			);

			await screen.getByRole('button', { exact: true, name: 'Allow' }).click();

			await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
			expect((responseBodies[1].input as unknown[]).at(-1)).toEqual({
				approval_request_id: 'mcpr_1',
				approve: true,
				type: 'mcp_approval_response'
			});
			await vi.waitFor(isIdle);
		} finally {
			permissionsStore.revokeTool(key);
			listing.mockResolvedValue(PICO_TOOLS);
			await toolsStore.fetchPicoTools();
		}
	});

	it('keeps the paused call after a stop and denies it with the next request', async () => {
		streams.push(approvalStream, TEXT_STREAM);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Remind me to buy milk');
		await expect.element(screen.getByText(/Allow use of/)).toBeVisible();

		await screen.getByRole('button', { name: /^Stop/ }).click();
		await vi.waitFor(isIdle);
		await expect.element(screen.getByText(/Allow use of/)).not.toBeInTheDocument();
		await expect.element(screen.getByText('Declined Create Reminder')).toBeVisible();

		await send(screen, 'Never mind');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		expect((responseBodies[1].input as unknown[]).slice(-4)).toEqual(DENIED_THEN_NEVER_MIND);
		await vi.waitFor(isIdle);
	});

	it('denies the pending call explicitly when the user sends a new message instead', async () => {
		streams.push(approvalStream, TEXT_STREAM);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Remind me to buy milk');
		await expect.element(screen.getByText(/Allow use of/)).toBeVisible();

		await chatStore.sendMessage('Never mind');

		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		expect((responseBodies[1].input as unknown[]).slice(-4)).toEqual(DENIED_THEN_NEVER_MIND);
		await expect.element(screen.getByText(/Allow use of/)).not.toBeInTheDocument();
		await expect.element(screen.getByText('Declined Create Reminder')).toBeVisible();
		await vi.waitFor(isIdle);
	});
});

describe('Pico tools in a chat Pico Server keeps', () => {
	const named = (header: string) => responseRequests.map((r) => r.headers.get(header));

	it('names the chat, its current item when the turn started and the time zone, also after an approval', async () => {
		conversations = new MockConversationsServer();
		await DatabaseService.useStore(new ServerChatStore('pico-tools-key'));
		streams.push(approvalStream, approvedCallStream);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Remind me to buy milk');
		await screen.getByRole('button', { exact: true, name: 'Allow once' }).click();
		await expect.element(screen.getByText('Added: Buy milk.')).toBeVisible();
		await vi.waitFor(isIdle);

		await send(screen, 'Thanks');
		await vi.waitFor(() => expect(responseRequests).toHaveLength(3));
		await vi.waitFor(isIdle);

		const convId = conversationsStore.activeConversation!.id;
		const [first, approved, next] = named(HEADERS.X_PICO_ITEM_ID_HEADER);

		expect(named(HEADERS.X_PICO_CONVERSATION_ID_HEADER)).toEqual([convId, convId, convId]);
		expect(named(HEADERS.X_PICO_TIME_ZONE_HEADER)).toEqual(
			Array(3).fill(Intl.DateTimeFormat().resolvedOptions().timeZone)
		);
		// the item saved as the chat's cursor when the turn's first request went out
		expect(first).toBe(responseRequests[0].storedItem);
		expect(first).toBeTruthy();
		// the turn moved the cursor before the approval went out, the item stays
		expect(responseRequests[1].storedItem).not.toBe(first);
		expect(approved).toBe(first);
		// the next turn names its own item
		expect(next).toBe(responseRequests[2].storedItem);
		expect(next).not.toBe(first);
	});

	it('leaves the chat out while the chats are kept in this browser', async () => {
		streams.push(approvalStream, approvedCallStream);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Remind me to buy milk');
		await screen.getByRole('button', { exact: true, name: 'Allow once' }).click();
		await expect.element(screen.getByText('Added: Buy milk.')).toBeVisible();
		await vi.waitFor(isIdle);

		expect(responseRequests).toHaveLength(2);
		for (const header of [
			HEADERS.X_PICO_CONVERSATION_ID_HEADER,
			HEADERS.X_PICO_ITEM_ID_HEADER,
			HEADERS.X_PICO_TIME_ZONE_HEADER
		]) {
			expect(named(header)).toEqual([null, null]);
		}
	});
});
