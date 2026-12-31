// Scheduled tasks while Pico Server keeps the chats: a message a task posts shows with its clock
// badge as soon as the server says the chat changed, the Scheduled panel lists and cancels the
// chat's tasks, and the approval card says what a scheduling call will do, every time.

import '../../src/app.css';
import SearchPage from '../../src/routes/search/+page.svelte';
import { MockConversationsServer } from '../fixtures/mock-conversations-server';
import approvalStream from '../unit/fixtures/open-responses/openai-mcp-approval.sse?raw';
import approvedStream from '../unit/fixtures/open-responses/openai-mcp-approved-call.sse?raw';
import PicoChatScreenHarness from './components/PicoChatScreenHarness.svelte';
import SettingsChatToolsTab from '$lib/components/app/settings/SettingsChat/SettingsChatToolsTab.svelte';
import { API_SCHEDULED_TASKS, CHAT_STORAGE_LOCALSTORAGE_KEY, IS_PICO_BUILD } from '$lib/constants';
import {
	ChatStorageLocation,
	MessageRole,
	MessageType,
	ScheduledTaskKind,
	ServerRole,
	ToolSource
} from '$lib/enums';
import { DatabaseService } from '$lib/services/database.service';
import { ToolsService } from '$lib/services/tools.service';
import { chatStore } from '$lib/stores/chat/index.svelte';
import { chatStorageStore } from '$lib/stores/chat-storage.svelte';
import { conversationsStore } from '$lib/stores/conversations/index.svelte';
import { modelsStore } from '$lib/stores/models/index.svelte';
import { permissionsStore } from '$lib/stores/permissions.svelte';
import { scheduledTasksStore } from '$lib/stores/scheduled-tasks.svelte';
import { serverStore } from '$lib/stores/server.svelte';
import { settingsStore } from '$lib/stores/settings/index.svelte';
import { toolsStore } from '$lib/stores/tools.svelte';
import type {
	ApiLlamaCppServerProps,
	ApiScheduledTask,
	PicoToolInfo,
	ResponsesMcpTool
} from '$lib/types';
import { describeRepeat, formatTaskTime } from '$lib/utils';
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

const MODEL = 'Qwen3-8B';
const SCHEDULING_TOOLS: PicoToolInfo[] = [
	{ approvalRequired: false, name: 'cancel_scheduled_task', title: 'Cancel Scheduled Task' },
	{
		approvalRequired: false,
		name: 'list_scheduled_tasks',
		readOnly: true,
		title: 'Scheduled Tasks'
	},
	{ alwaysAsks: true, approvalRequired: true, name: 'schedule_task', title: 'Schedule Task' },
	{
		alwaysAsks: true,
		approvalRequired: true,
		name: 'edit_scheduled_task',
		title: 'Edit Scheduled Task'
	}
];
const APPROVAL_FREE_TOOLS = ['weather_current', 'cancel_scheduled_task', 'list_scheduled_tasks'];
const POSTED_ID = '00000000-0000-4000-8000-0000000000a1';
const LATE_ID = '00000000-0000-4000-8000-0000000000a2';
const FAILED_ID = '00000000-0000-4000-8000-0000000000a3';
const TEXT_STREAM = `event: response.output_text.delta
data: {"type":"response.output_text.delta","sequence_number":0,"output_index":0,"item_id":"msg_9","content_index":0,"delta":"Done."}

event: response.completed
data: {"type":"response.completed","sequence_number":1,"response":{"id":"resp_9","object":"response","status":"completed","model":"${MODEL}","output":[]}}

`;

let server: MockConversationsServer;
/** Times of the seeded messages; the server posts after them. */
let clock = 0;
let previousConfig: SettingsConfigType;
let responseBodies: Array<Record<string, unknown>>;
let streams: string[];

/** The approval stream of `reminders_create`, made a call of `name` with `args`. */
function approvalFor(name: string, args: Record<string, unknown>, stream = approvalStream): string {
	const escaped = (text: string) => JSON.stringify(text).slice(1, -1);

	return stream
		.replaceAll('reminders_create', name)
		.replaceAll(escaped('{"title":"Buy milk"}'), escaped(JSON.stringify(args)));
}

function task(fields: Partial<ApiScheduledTask>): ApiScheduledTask {
	return {
		conversation_id: conversationsStore.activeConversation?.id ?? '',
		created_at_ms: Date.now(),
		ends_at_ms: null,
		id: 'task_pizza',
		kind: ScheduledTaskKind.MESSAGE,
		last_run_at_ms: null,
		message: 'Take the pizza out',
		next_due_ms: Date.now() + 600_000,
		object: 'scheduled_task',
		repeat: null,
		run_count: 0,
		time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
		title: 'Pizza timer',
		...fields
	};
}

/** Opens a stored chat with a few exchanges, the first reply a tool turn. */
async function openChat() {
	const chat = await DatabaseService.createConversation('Pizza night');
	const message = (role: MessageRole, content: string, fields: Partial<DatabaseMessage> = {}) => ({
		children: [],
		content,
		convId: chat.id,
		parent: null,
		role,
		timestamp: (clock += 1000),
		toolCalls: '',
		type: MessageType.TEXT,
		...fields
	});

	let parent = await DatabaseService.createRootMessage(chat.id);

	for (let turn = 0; turn < 4; turn++) {
		const user = await DatabaseService.createMessageBranch(
			message(MessageRole.USER, `Question ${turn} ${'about pizza '.repeat(40)}`),
			parent
		);
		const reply = await DatabaseService.createMessageBranch(
			message(
				MessageRole.ASSISTANT,
				turn === 0 ? '' : `Answer ${turn} ${'with toppings '.repeat(60)}`,
				turn === 0
					? {
							toolCalls: JSON.stringify([
								{
									function: { arguments: '{}', name: 'get_datetime' },
									id: 'call_1',
									type: 'function'
								}
							])
						}
					: {}
			),
			user.id
		);

		parent = reply.id;

		if (turn === 0) {
			const tool = await DatabaseService.createMessageBranch(
				message(MessageRole.TOOL, '2026-12-01 15:00', { toolCallId: 'call_1' }),
				parent
			);
			const answer = await DatabaseService.createMessageBranch(
				message(MessageRole.ASSISTANT, 'It is 3 PM. I set the pizza timer.'),
				tool.id
			);

			parent = answer.id;
		}
	}

	await DatabaseService.updateCurrentNode(chat.id, parent);
	server.now = clock + 60_000;
	await conversationsStore.loadConversations();
	await conversationsStore.loadConversation(chat.id);

	return chat;
}

async function send(screen: ReturnType<typeof render>, text: string) {
	await screen.getByRole('textbox').fill(text);
	await screen.getByRole('button', { exact: true, name: 'Send' }).click();
}

const isIdle = () =>
	expect(chatStore.isChatLoadingInternal(conversationsStore.activeConversation!.id)).toBe(false);

/** Answers the card with Deny and waits for the turn to end. */
async function deny(screen: ReturnType<typeof render>) {
	await screen.getByRole('button', { exact: true, name: 'Deny' }).click();
	await vi.waitFor(isIdle);
}

const atBottom = () =>
	document.documentElement.scrollHeight -
		document.documentElement.clientHeight -
		document.documentElement.scrollTop <
	40;

beforeEach(async () => {
	await page.viewport(1280, 700);
	server = new MockConversationsServer();
	server.storedChatTools = SCHEDULING_TOOLS;
	clock = Date.now() - 3_600_000;
	responseBodies = [];
	streams = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		const path = new URL(raw, window.location.origin).pathname;

		if (path.startsWith('/v1/conversation') || path.startsWith(API_SCHEDULED_TASKS)) {
			return server.fetch(input, init);
		}

		if (path.endsWith('/v1/responses')) {
			responseBodies.push(JSON.parse(init?.body as string));

			return new Response(new Blob([streams.shift() ?? TEXT_STREAM]).stream(), {
				headers: { 'Content-Type': 'text/event-stream' }
			});
		}

		if (path.endsWith('/props')) return Response.json(serverStore.props);

		if (path.endsWith('/tools')) return new Response('Not found', { status: 404 });

		return Response.json([]);
	});
	previousConfig = { ...settingsStore.config };
	settingsStore.config = {
		...settingsStore.config,
		apiEndpoint: 'responses',
		apiKey: 'pico-scheduled-tasks-key',
		customJson: '',
		jsSandboxEnabled: false,
		preEncodeConversation: false,
		systemMessage: '',
		titleGenerationUseLLM: false
	};
	serverStore.role = ServerRole.MODEL;
	serverStore.loading = false;
	serverStore.error = null;
	serverStore.props = {
		build_info: 'Pico scheduled tasks test',
		conversation_storage: true,
		default_generation_settings: { n_ctx: 8192 },
		modalities: { audio: false, vision: false },
		model_alias: MODEL,
		model_path: MODEL,
		role: ServerRole.MODEL,
		server_name: 'Pico AI Server',
		total_slots: 1
	} as unknown as ApiLlamaCppServerProps;
	modelsStore.models = [{ capabilities: [], id: MODEL, model: MODEL, name: MODEL }];
	modelsStore.selectedModelId = MODEL;
	modelsStore.selectedModelName = MODEL;
	modelsStore.loading = false;
	modelsStore.updating = false;
	vi.spyOn(modelsStore, 'fetch').mockResolvedValue();
	vi.spyOn(modelsStore.status, 'ensureLoaded').mockResolvedValue();
	vi.spyOn(modelsStore.status, 'load').mockResolvedValue();
	vi.spyOn(ToolsService, 'listPicoTools').mockResolvedValue([
		{ approvalRequired: false, name: 'weather_current', title: 'Current Weather' }
	]);
	localStorage.removeItem(CHAT_STORAGE_LOCALSTORAGE_KEY);
	conversationsStore.clearActiveConversation();
	conversationsStore.conversations = [];
	await chatStorageStore.select(ChatStorageLocation.SERVER);
	await vi.waitFor(() => expect(server.eventStreams.size).toBe(1));
});

afterEach(async () => {
	const activeId = conversationsStore.activeConversation?.id;

	if (activeId) {
		chatStore.cleanupStreaming(activeId);
		chatStore.dismissResponseError(activeId);
	}

	for (const name of [...SCHEDULING_TOOLS.map((tool) => tool.name), 'send_to_chat']) {
		permissionsStore.revokeTool(toolsStore.getPicoToolKey(name));
	}

	scheduledTasksStore.close();
	await chatStorageStore.select(ChatStorageLocation.BROWSER);
	server.dropEvents();
	chatStore.errorDialogState = null;
	chatStore.processing.setActiveConversation(null);
	conversationsStore.clearActiveConversation();
	conversationsStore.conversations = [];
	modelsStore.models = [];
	modelsStore.clearSelection();
	settingsStore.config = previousConfig;
	serverStore.clear();
	localStorage.removeItem(CHAT_STORAGE_LOCALSTORAGE_KEY);
	vi.restoreAllMocks();
});

function picoTool(turn: number): ResponsesMcpTool {
	return (responseBodies[turn].tools as ResponsesMcpTool[]).find(
		(tool) => tool.type === 'mcp' && tool.server_label === 'pico'
	)!;
}

describe.runIf(IS_PICO_BUILD)('saved chat navigation', () => {
	it('opens the branch containing a citation without changing the saved selection', async () => {
		const chat = await openChat();
		const original = conversationsStore.activeConversation!.currNode;
		const question = conversationsStore.activeMessages.find((m) => m.role === MessageRole.USER)!;
		const answer = conversationsStore.activeMessages.find(
			(m) => m.content === 'It is 3 PM. I set the pizza timer.'
		)!;
		const sibling = await DatabaseService.createMessageBranch(
			{
				children: [],
				content: 'Alternate answer',
				convId: chat.id,
				parent: question.id,
				role: MessageRole.ASSISTANT,
				timestamp: clock + 1000,
				toolCalls: '',
				type: MessageType.TEXT
			},
			question.id
		);

		await DatabaseService.updateCurrentNode(chat.id, sibling.id);
		await conversationsStore.loadConversation(chat.id, answer.id);
		expect(conversationsStore.activeConversation?.currNode).toBe(original);
		expect(conversationsStore.activeMessages.some((m) => m.id === answer.id)).toBe(true);
		expect(conversationsStore.activeMessages.some((m) => m.id === sibling.id)).toBe(false);
		expect((await DatabaseService.getConversation(chat.id))?.currNode).toBe(sibling.id);

		await DatabaseService.updateCurrentNode(chat.id, original);
		for (const target of [question.id, 'missing']) {
			await conversationsStore.loadConversation(chat.id, target);
			expect(conversationsStore.activeConversation?.currNode).toBe(original);
		}
		expect(await conversationsStore.loadConversation(chat.id, sibling.id, () => false)).toBe(false);
		expect(conversationsStore.activeConversation?.currNode).toBe(original);
	});

	it('excludes archived chats from the mobile search route until restored', async () => {
		await DatabaseService.createConversation('Research notes');
		const old = await DatabaseService.createConversation('Research archive');

		await conversationsStore.loadConversations();
		await conversationsStore.setArchived(old.id, true);
		const screen = render(SearchPage);

		await screen.getByRole('searchbox').fill('research');
		await expect.element(screen.getByText('Research notes')).toBeVisible();
		expect(screen.container.textContent).not.toContain('Research archive');
		await conversationsStore.setArchived(old.id, false);
		await expect.element(screen.getByText('Research archive')).toBeVisible();
	});
});

describe.runIf(IS_PICO_BUILD)('cross-chat delivery', () => {
	function propose(id: string, message: string, run: boolean | string = false) {
		server.storedChatTools = [
			{ alwaysAsks: true, approvalRequired: true, name: 'send_to_chat', title: 'Send to Chat' }
		];
		const args = { chat_id: id, message, run };

		streams.push(approvalFor('send_to_chat', args));

		return args;
	}

	it.each([
		[{ query: 'benchmarks' }, 'Search your active chats?', 'Titles and messages'],
		[{ include_messages: false, query: 'benchmarks' }, 'Search your active chats?', 'Chat titles'],
		[
			{ include_archived: true, query: 'benchmarks', role: 'user' },
			'Search your chats, including archived chats?',
			'Your messages'
		]
	] as const)('shows search scope and respects denial for %j', async (args, question, scope) => {
		await openChat();
		server.storedChatTools = [
			{ alwaysAsks: true, approvalRequired: true, name: 'search_chats', title: 'Search Chats' }
		];
		streams.push(approvalFor('search_chats', args), TEXT_STREAM);
		const screen = render(PicoChatScreenHarness);
		const turn = chatStore.sendMessage('Where did I ask about benchmarks?');

		await expect.element(screen.getByText(question)).toBeVisible();
		await expect.element(screen.getByText(scope + ' matching “benchmarks”')).toBeVisible();
		await screen.getByRole('button', { exact: true, name: 'Deny' }).click();
		await turn;
		expect((responseBodies[1].input as unknown[]).at(-1)).toMatchObject({ approve: false });
	});

	it('accepts one exact composer send and links the confirmed delivery', async () => {
		const target = await DatabaseService.createConversation('Infographics');

		await openChat();
		const args = propose(target.id, 'Use the new timings', 'True');

		streams.push(
			approvalFor('send_to_chat', args, approvedStream).replaceAll(
				String.raw`{\"id\":\"rem_9\",\"title\":\"Buy milk\"}`,
				String.raw`{\"status\":\"replyRequested\"}`
			)
		);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Send “Use the new timings” to Infographics and request a reply.');
		await vi.waitFor(isIdle);
		expect((responseBodies[1].input as unknown[]).at(-1)).toMatchObject({
			approval_request_id: 'mcpr_1',
			approve: true
		});
		const link = screen.getByRole('link', { name: 'Infographics' });

		await expect.element(link).toBeVisible();
		expect(link.element().getAttribute('href')).toContain(target.id);
	});

	it('allows only the previous answer once when forwarding results', async () => {
		const target = await DatabaseService.createConversation('Mistral 5');

		await openChat();
		const body = conversationsStore.activeMessages.at(-1)!.content.trim();
		const args = propose(target.id, body);

		streams.push(approvalFor('send_to_chat', args).replaceAll('mcpr_1', 'mcpr_2'));
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Send these results to the Mistral 5 chat.');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		expect((responseBodies[1].input as unknown[]).at(-1)).toMatchObject({ approve: true });
		await screen.getByRole('button', { exact: true, name: 'Cancel' }).click();
		await vi.waitFor(isIdle);
		expect((responseBodies[2].input as unknown[]).at(-1)).toMatchObject({
			approval_request_id: 'mcpr_2',
			approve: false
		});
	});

	it('refreshes a renamed destination and asks before sending', async () => {
		const target = await DatabaseService.createConversation('Results');

		await openChat();
		server.conversations.get(target.id)!.name = 'Different project';
		propose(target.id, 'Updated');
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Send to Results: Updated');
		await expect.element(screen.getByText('Send to “Different project”?')).toBeVisible();
		expect(responseBodies).toHaveLength(1);
		await screen.getByRole('button', { exact: true, name: 'Cancel' }).click();
		await vi.waitFor(isIdle);
	});

	it('keeps the draft and sends nothing when the destination picker is canceled', async () => {
		await DatabaseService.createConversation('Results A');
		await DatabaseService.createConversation('Results B');
		await openChat();
		const screen = render(PicoChatScreenHarness);
		const command = 'Send to Results: Updated';

		await send(screen, command);
		await page.getByRole('button', { exact: true, name: 'Cancel' }).click();
		await expect.element(screen.getByRole('textbox')).toHaveValue(command);
		expect(responseBodies).toHaveLength(0);
	});

	it('disambiguates identical titles before requesting a send', async () => {
		const other = await DatabaseService.createConversation('Results');
		const target = await DatabaseService.createConversation('Results');

		await openChat();
		propose(target.id, 'Updated');
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Send to Results: Updated');
		await expect.element(page.getByText(other.id)).toBeVisible();
		expect(responseBodies).toHaveLength(0);
		await page.getByText(target.id).click();
		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		expect((responseBodies[1].input as unknown[]).at(-1)).toMatchObject({ approve: true });
		await vi.waitFor(isIdle);
	});

	it('asks again for a changed message and does not report busy as sent', async () => {
		const target = await DatabaseService.createConversation('Results');

		await openChat();
		const args = propose(target.id, 'Another message');

		streams.push(
			approvalFor('send_to_chat', args, approvedStream).replaceAll(
				String.raw`{\"id\":\"rem_9\",\"title\":\"Buy milk\"}`,
				String.raw`{\"status\":\"busy\"}`
			)
		);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Send to Results: Updated');
		await expect.element(screen.getByText('Another message', { exact: true })).toBeVisible();
		expect(responseBodies).toHaveLength(1);
		await screen.getByRole('button', { exact: true, name: 'Send' }).click();
		await vi.waitFor(isIdle);
		expect((responseBodies[1].input as unknown[]).at(-1)).toMatchObject({ approve: true });
		await expect.element(screen.getByRole('link', { name: 'Results' })).not.toBeInTheDocument();
	});

	it('does not infer permission from a forwarded message or a synthetic submit', async () => {
		const target = await DatabaseService.createConversation('Results');
		const chat = await openChat();
		const screen = render(PicoChatScreenHarness);
		const text = 'Send to Results: Updated';

		server.postToChat(chat.id, POSTED_ID, text, { source_id: target.id, source_title: 'Results' });
		await expect.element(screen.getByText(text)).toBeVisible();
		propose(target.id, 'Updated');
		const turn = chatStore.sendMessage(text);

		await expect.element(screen.getByText('Message to send')).toBeVisible();
		await screen.getByRole('button', { exact: true, name: 'Cancel' }).click();
		await turn;
		expect((responseBodies[1].input as unknown[]).at(-1)).toMatchObject({ approve: false });
	});

	it('shows the source and expands a forwarded message after a tool turn', async () => {
		const source = await DatabaseService.createConversation('Mistral 5');
		const chat = await openChat();
		const screen = render(PicoChatScreenHarness);

		server.postToChat(chat.id, POSTED_ID, 'Results '.repeat(48), {
			source_id: source.id,
			source_title: 'Previous name'
		});
		const link = screen.getByRole('link', { name: 'Mistral 5' });

		await expect.element(link).toBeVisible();
		expect(link.element().getAttribute('href')).toContain(source.id);
		const button = screen.getByRole('button', { exact: true, name: 'Show more' });

		await button.click();
		await expect
			.element(screen.getByRole('button', { exact: true, name: 'Show less' }))
			.toBeVisible();
	});

	it.each([
		[true, 'Send to “Mistral 5” and request a reply?'],
		['True', 'Send to “Mistral 5” and request a reply?'],
		['  fAlSe ', 'Send to “Mistral 5”?'],
		[undefined, 'Send to “Mistral 5”?'],
		[false, 'Send to “Mistral 5”?'],
		[1, 'Send to “Mistral 5” and request a reply?'],
		[0, 'Send to “Mistral 5”?'],
		['maybe', null]
	] as const)('previews run=%j even if preapproved', async (run, question) => {
		const target = await DatabaseService.createConversation('Mistral 5');

		await openChat();
		server.storedChatTools = [
			{ alwaysAsks: true, approvalRequired: true, name: 'send_to_chat', title: 'Send to Chat' }
		];
		permissionsStore.allowTools(['pico:send_to_chat']);
		const args = { chat_id: target.id, message: 'Use the new timings', run };

		streams.push(approvalFor('send_to_chat', args));
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Forward the results');

		if (question === null) {
			await expect
				.element(screen.getByText('Pico couldn’t verify this send request. Cancel and try again.'))
				.toBeVisible();
			await expect
				.element(screen.getByRole('button', { exact: true, name: 'Send' }))
				.toBeDisabled();
			await expect.element(screen.getByText(target.id)).not.toBeInTheDocument();
		} else {
			await expect.element(screen.getByText(question, { exact: true })).toBeVisible();
			await expect.element(screen.getByText('Use the new timings', { exact: true })).toBeVisible();
			await expect.element(screen.getByText(target.id, { exact: true })).not.toBeInTheDocument();
			await expect.element(screen.getByText('Message to send')).toBeVisible();
		}

		expect(picoTool(0).allowed_tools).toContain('send_to_chat');
		expect(picoTool(0).require_approval?.never.tool_names).not.toContain('send_to_chat');
		await screen.getByRole('button', { exact: true, name: 'Cancel' }).click();
		await vi.waitFor(isIdle);
		expect((responseBodies[1].input as unknown[]).at(-2)).toMatchObject({
			arguments: JSON.stringify(args),
			type: 'mcp_approval_request'
		});
	});
});

describe('discovering scheduling tools for a saved chat', () => {
	it('waits for a notification-triggered refresh before sending the saved chat tool list', async () => {
		await openChat();
		const screen = render(PicoChatScreenHarness);
		const first = Promise.withResolvers<PicoToolInfo[]>();
		const latest = Promise.withResolvers<PicoToolInfo[]>();
		const list = vi
			.spyOn(DatabaseService.serverStore!, 'listStoredChatTools')
			.mockReturnValueOnce(first.promise)
			.mockReturnValueOnce(latest.promise);
		const close = toolsStore.watchPicoTools();
		const watch = vi.mocked(ToolsService.listPicoTools).mock.calls[0][0]!;

		try {
			await send(screen, 'Schedule a reminder');
			await vi.waitFor(() => expect(list).toHaveBeenCalledOnce());
			watch.onChanged();
			first.resolve([]);
			await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
			await new Promise(requestAnimationFrame);
			expect(responseBodies).toHaveLength(0);

			latest.resolve(SCHEDULING_TOOLS);
			await vi.waitFor(() => expect(responseBodies).toHaveLength(1));
			expect(picoTool(0).allowed_tools).toContain('schedule_task');
			expect(picoTool(0).require_approval?.never.tool_names).not.toContain('schedule_task');
			await vi.waitFor(isIdle);
		} finally {
			latest.resolve([]);
			close();
		}
	});

	it('offers scheduling on the first send and respects the chat’s tool choices', async () => {
		permissionsStore.allowTools(['pico:schedule_task', 'pico:edit_scheduled_task']);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Remind me about the pizza');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(1));
		await vi.waitFor(isIdle);

		const chatId = conversationsStore.activeConversation!.id;
		const catalog = server.requests.find(
			(request) =>
				request.method === 'GET' && request.path === `/v1/conversations/${chatId}/chat_tools`
		);

		expect(catalog?.headers.get('Authorization')).toBe('Bearer pico-scheduled-tasks-key');
		expect(new Set(picoTool(0).allowed_tools)).toEqual(
			new Set([...APPROVAL_FREE_TOOLS, 'schedule_task', 'edit_scheduled_task'])
		);

		expect(new Set(picoTool(0).require_approval?.never.tool_names)).toEqual(
			new Set(APPROVAL_FREE_TOOLS)
		);
		const settings = render(SettingsChatToolsTab);

		await settings.getByRole('button', { name: /Pico/ }).click();
		const scheduleRow = settings
			.getByText('Schedule Task', { exact: true })
			.element()
			.closest('.rounded');
		const enabled = scheduleRow?.querySelector<HTMLElement>('[role="checkbox"]');
		const alwaysAsks = scheduleRow?.querySelector<HTMLButtonElement>('[aria-label="Always asks"]');

		expect(alwaysAsks?.disabled).toBe(true);
		expect(alwaysAsks?.getAttribute('aria-checked')).toBe('false');

		if (!enabled) throw new Error('Missing schedule tool checkbox');

		enabled.click();
		await vi.waitFor(() =>
			expect(conversationsStore.preferences.isToolEnabled('pico:schedule_task')).toBe(false)
		);
		await settings.unmount();
		await send(screen, 'Check the pizza');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		expect(new Set(picoTool(1).allowed_tools)).toEqual(
			new Set([...APPROVAL_FREE_TOOLS, 'edit_scheduled_task'])
		);
		await vi.waitFor(isIdle);
	});

	it.each(['Allow', 'Deny'])(
		'requires a decision on the outline and handles disconnects (%s)',
		async (decision) => {
			await openChat();
			server.storedChatTools = [
				{
					alwaysAsks: true,
					approvalRequired: true,
					name: 'draft_document',
					title: 'Send outline to document Mac'
				}
			];
			const args = {
				format: 'docx',
				lines: ['Costs', 'Annual budget'],
				route: '012345678abc',
				title: 'Purchase'
			};

			streams.push(approvalFor('draft_document', args), TEXT_STREAM, TEXT_STREAM);
			const screen = render(PicoChatScreenHarness);
			const turn = chatStore.sendMessage('Prepare the report');

			await expect.element(screen.getByRole('button', { exact: true, name: 'Deny' })).toBeVisible();
			expect(picoTool(0).allowed_tools).toContain('draft_document');
			expect(picoTool(0).require_approval?.never.tool_names).not.toContain('draft_document');
			expect(responseBodies).toHaveLength(1);
			await screen.getByRole('button', { exact: true, name: decision }).click();
			await turn;
			expect((responseBodies[1].input as unknown[]).at(-1)).toMatchObject({
				approve: decision === 'Allow'
			});
			server.storedChatTools = [];
			await send(screen, 'Prepare it here');
			await vi.waitFor(() => expect(responseBodies).toHaveLength(3));
			await vi.waitFor(isIdle);
			expect(picoTool(2).allowed_tools).not.toContain('draft_document');
		}
	);

	it('offers image generation only while the saved chat advertises it', async () => {
		const image = { approvalRequired: false, name: 'generate_image', title: 'Generate Image' };

		vi.mocked(ToolsService.listPicoTools).mockResolvedValue([
			{ approvalRequired: false, name: 'weather_current' },
			image
		]);
		server.storedChatTools = [image];
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Draw a red teapot');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(1));
		await vi.waitFor(isIdle);
		expect(picoTool(0).allowed_tools).toContain('generate_image');
		expect(toolsStore.picoTools.map((tool) => tool.name)).not.toContain('generate_image');

		server.storedChatTools = [];
		await send(screen, 'Try again');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		await vi.waitFor(isIdle);
		expect(picoTool(1).allowed_tools).not.toContain('generate_image');
	});

	it('keeps the two catalogs separate and withdraws scheduling on a failed refresh', async () => {
		vi.mocked(ToolsService.listPicoTools).mockResolvedValue([
			{ approvalRequired: false, name: 'weather_current' },
			{ approvalRequired: false, name: 'schedule_task' }
		]);
		server.storedChatTools = [
			...SCHEDULING_TOOLS,
			{ approvalRequired: false, name: 'files_write' }
		];
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'First message');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(1));
		await vi.waitFor(isIdle);
		expect(picoTool(0).allowed_tools).toContain('schedule_task');
		expect(picoTool(0).allowed_tools).not.toContain('files_write');
		expect(picoTool(0).require_approval?.never.tool_names).not.toContain('schedule_task');

		server.scheduledTasksError = { code: 'not_found', status: 404 };
		await send(screen, 'Next message');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		await vi.waitFor(isIdle);
		expect(picoTool(1).allowed_tools).toEqual(['weather_current']);
	});

	it('skips scheduler discovery when the saved chat has Pico tools turned off', async () => {
		await openChat();
		await conversationsStore.preferences.toggleCategory(ToolSource.PICO);

		await chatStore.sendMessage('Hello');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(1));
		expect(picoTool(0).allowed_tools).toEqual([]);
		expect(server.requests.some((request) => request.path.endsWith('/chat_tools'))).toBe(false);
		await vi.waitFor(isIdle);
	});

	it('keeps the public tools when a different saved chat cannot discover scheduling', async () => {
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'First chat');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(1));
		await vi.waitFor(isIdle);
		expect(picoTool(0).allowed_tools).toContain('schedule_task');
		const firstId = conversationsStore.activeConversation!.id;

		server.scheduledTasksError = { code: 'scheduled_tasks_unavailable', status: 503 };
		await conversationsStore.openNewChat();
		await send(screen, 'Second chat');
		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		await vi.waitFor(isIdle);

		const secondId = conversationsStore.activeConversation!.id;

		expect(secondId).not.toBe(firstId);
		expect(server.log()).toContain(`GET /v1/conversations/${secondId}/chat_tools`);
		expect(picoTool(1).allowed_tools).toEqual(['weather_current']);
	});

	it('offers only public Pico tools when the chat is stored in the browser', async () => {
		await chatStorageStore.select(ChatStorageLocation.BROWSER);
		const screen = render(PicoChatScreenHarness);

		try {
			await send(screen, 'Local chat');
			await vi.waitFor(() => expect(responseBodies).toHaveLength(1));
			await vi.waitFor(isIdle);
			expect(picoTool(0).allowed_tools).toEqual(['weather_current']);
			expect(server.requests.some((request) => request.path.endsWith('/chat_tools'))).toBe(false);
		} finally {
			const id = conversationsStore.activeConversation?.id;

			if (id) await DatabaseService.bulkDeleteConversations([id]);
		}
	});
});

describe('a message a scheduled task posts', () => {
	it('shows in the open chat with its clock badge, on its own, and scrolls into view', async () => {
		const chat = await openChat();
		const screen = render(PicoChatScreenHarness);

		await expect.element(screen.getByText('Answer 3', { exact: false })).toBeVisible();
		window.scrollTo({ top: 0 });
		await vi.waitFor(() => expect(atBottom()).toBe(false));

		server.postToChat(chat.id, POSTED_ID, 'Take the pizza out', {
			due_at_ms: Date.now(),
			is_failure: false,
			is_late: false,
			kind: ScheduledTaskKind.MESSAGE,
			task_id: 'task_pizza',
			title: 'Pizza timer'
		});

		const posted = screen.getByText('Take the pizza out', { exact: true });

		await expect.element(posted).toBeVisible();
		await expect.element(screen.getByText('Pizza timer', { exact: true })).toBeVisible();
		await expect.element(screen.getByText('Scheduled message', { exact: true })).toBeVisible();
		await vi.waitFor(() => expect(atBottom()).toBe(true));
		expect(conversationsStore.activeConversation?.currNode).toBe(POSTED_ID);

		// a reply after a tool turn, then the task's message as an entry of its own
		const replies = [...screen.container.querySelectorAll('.chat-message-assistant')];
		const postedReply = replies.find((reply) => reply.textContent?.includes('Take the pizza out'));

		expect(postedReply?.textContent).not.toContain('Answer 3');
		expect(replies.at(-1)).toBe(postedReply);
	});

	it('says when a late one was due, and marks a failed run', async () => {
		const chat = await openChat();
		const due = Date.now() - 3_600_000;
		const screen = render(PicoChatScreenHarness);

		server.postToChat(chat.id, LATE_ID, 'Take the pizza out', {
			due_at_ms: due,
			is_failure: false,
			is_late: true,
			kind: ScheduledTaskKind.MESSAGE,
			task_id: 'task_pizza',
			title: 'Pizza timer'
		});
		await expect
			.element(screen.getByText(`Due ${formatTaskTime(due)}, posted late`, { exact: true }))
			.toBeVisible();

		server.now += 1000;
		server.postToChat(chat.id, FAILED_ID, 'The run stopped after 10 minutes.', {
			due_at_ms: Date.now(),
			is_failure: true,
			is_late: false,
			kind: ScheduledTaskKind.RUN,
			task_id: 'task_weather',
			title: 'Umbrella check'
		});

		const failed = screen.getByText('The run stopped after 10 minutes.', { exact: true });

		await expect.element(failed).toBeVisible();
		await expect.element(screen.getByText('Run failed', { exact: true })).toBeVisible();
		expect(failed.element().closest('.chat-message-assistant')?.classList).toContain('failed-run');
	});
});

describe.runIf(IS_PICO_BUILD)('the Scheduled panel', () => {
	async function openPanel(screen: ReturnType<typeof render>) {
		await screen.getByRole('button', { exact: true, name: 'Chat options' }).click();
		await page.getByRole('menuitem', { name: 'Scheduled tasks' }).click();

		return page.getByRole('dialog', { name: 'Scheduled tasks' });
	}

	it("lists the chat's tasks, cancels one, and drops a one-off once it posts", async () => {
		const chat = await openChat();
		const run = task({
			id: 'task_weather',
			instructions: 'Check the weather and tell me if I need an umbrella.',
			kind: ScheduledTaskKind.RUN,
			last_answer: 'No umbrella today.',
			message: undefined,
			next_due_ms: Date.now() + 86_400_000,
			repeat: { daily_at: '08:00', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'] },
			title: 'Umbrella check'
		});
		const tea = task({
			id: 'task_tea',
			message: 'Tea is ready',
			next_due_ms: Date.now() + 1_200_000,
			title: 'Tea timer'
		});

		server.scheduledTasks = [
			task({}),
			tea,
			run,
			task({ conversation_id: 'another-chat', id: 'task_other', title: 'Elsewhere' })
		];
		const screen = render(PicoChatScreenHarness);
		const panel = await openPanel(screen);

		await expect.element(panel.getByText('Pizza timer', { exact: true })).toBeVisible();
		await expect.element(panel.getByText('Take the pizza out', { exact: true })).toBeVisible();
		await expect
			.element(panel.getByText(`Next: ${formatTaskTime(server.scheduledTasks[0].next_due_ms!)}`))
			.toBeVisible();
		await expect
			.element(panel.getByText(`Repeats ${describeRepeat(run.repeat!)}`, { exact: false }))
			.toBeVisible();
		await expect.element(panel.getByText('No umbrella today.', { exact: true })).toBeVisible();
		await expect.element(panel.getByText('Elsewhere')).not.toBeInTheDocument();

		await panel.getByRole('button', { name: 'Cancel Tea timer' }).click();
		await expect.element(panel.getByText('Tea timer', { exact: true })).not.toBeInTheDocument();
		expect(server.log((r) => r.method === 'DELETE')).toEqual([
			`DELETE ${API_SCHEDULED_TASKS}/task_tea`
		]);

		server.postToChat(chat.id, POSTED_ID, 'Take the pizza out', {
			due_at_ms: Date.now(),
			is_failure: false,
			is_late: false,
			kind: ScheduledTaskKind.MESSAGE,
			task_id: 'task_pizza',
			title: 'Pizza timer'
		});
		await expect.element(panel.getByText('Pizza timer', { exact: true })).not.toBeInTheDocument();
		await expect.element(panel.getByText('Umbrella check', { exact: true })).toBeVisible();
	});

	it.each([
		[501, 'not_implemented', 'Scheduled tasks need accounts on this server.'],
		[401, 'invalid_api_key', 'Sign in to see scheduled tasks.'],
		[503, 'scheduled_tasks_unavailable', 'Scheduled tasks are off on this server.']
	])('says so quietly when the route answers %i', async (status, code, note) => {
		await openChat();
		server.scheduledTasksError = { code, status };
		const screen = render(PicoChatScreenHarness);
		const panel = await openPanel(screen);

		await expect.element(panel.getByText(note, { exact: true })).toBeVisible();
		await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument();
		expect(chatStore.errorDialogState).toBeNull();
	});

	it('shows an empty list for a chat that is gone', async () => {
		await openChat();
		server.conversations.clear();
		const screen = render(PicoChatScreenHarness);
		const panel = await openPanel(screen);

		await expect.element(panel.getByText('Nothing is scheduled in this chat.')).toBeVisible();
	});

	it('reads the list again after the notices stream reconnects', async () => {
		const chat = await openChat();

		server.scheduledTasks = [
			task({}),
			task({ id: 'task_tea', next_due_ms: Date.now() + 1_200_000, title: 'Tea timer' })
		];
		const screen = render(PicoChatScreenHarness);
		const panel = await openPanel(screen);

		await expect.element(panel.getByText('Pizza timer', { exact: true })).toBeVisible();

		server.dropEvents();
		// nobody hears this notice: the stream is down
		server.postToChat(chat.id, POSTED_ID, 'Take the pizza out', {
			due_at_ms: Date.now(),
			is_failure: false,
			is_late: false,
			kind: ScheduledTaskKind.MESSAGE,
			task_id: 'task_pizza',
			title: 'Pizza timer'
		});
		await vi.waitFor(() => expect(server.eventStreams.size).toBe(1), { timeout: 3000 });

		await expect.element(panel.getByText('Pizza timer', { exact: true })).not.toBeInTheDocument();
		await expect.element(panel.getByText('Tea timer', { exact: true })).toBeVisible();
	});
});

describe('the approval card of a scheduling call', () => {
	it('shows a new task word for word and asks even when the tool is always allowed', async () => {
		permissionsStore.allowTool(toolsStore.getPicoToolKey('schedule_task'));
		await openChat();
		streams.push(
			approvalFor('schedule_task', {
				every: 2,
				message: '**Take** the pizza out\n<b>now</b>',
				title: 'Pizza timer',
				unit: 'hours'
			})
		);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Remind me about the pizza every 2 hours');

		await expect.element(screen.getByText('Message: posted as written')).toBeVisible();
		await expect.element(screen.getByText('Every 2 hours', { exact: true })).toBeVisible();
		await expect
			.element(screen.getByText('After 30 days, unless you cancel it first', { exact: true }))
			.toBeVisible();
		// as written: no Markdown or HTML is rendered
		expect(
			[...screen.container.querySelectorAll('pre')].some(
				(pre) => pre.textContent === '**Take** the pizza out\n<b>now</b>'
			)
		).toBe(true);
		await expect
			.element(screen.getByRole('button', { name: 'More options' }))
			.not.toBeInTheDocument();
		expect(picoTool(0).allowed_tools).toContain('schedule_task');
		expect(new Set(picoTool(0).require_approval?.never.tool_names)).toEqual(
			new Set(APPROVAL_FREE_TOOLS)
		);

		await screen.getByRole('button', { exact: true, name: 'Allow' }).click();
		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		expect((responseBodies[1].input as unknown[]).at(-1)).toEqual({
			approval_request_id: 'mcpr_1',
			approve: true,
			type: 'mcp_approval_response'
		});
		await vi.waitFor(isIdle);
	});

	it('says a run is followed later with nobody watching', async () => {
		await openChat();
		streams.push(
			approvalFor('schedule_task', {
				after_seconds: 1200,
				instructions: 'Check the oven temperature.',
				title: 'Oven check'
			})
		);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Check the oven in 20 minutes');

		await expect
			.element(screen.getByText(/Run: when it is due, a model follows the instructions/))
			.toBeVisible();
		await expect.element(screen.getByText(/^Once, in 20 minutes/)).toBeVisible();
		await expect
			.element(screen.getByText('Check the oven temperature.', { exact: true }))
			.toBeVisible();
		await expect.element(screen.getByText('Ends', { exact: true })).not.toBeInTheDocument();
		await deny(screen);
	});

	it('shows each field an edit changes, old and new, also for a task in another chat', async () => {
		await openChat();
		server.scheduledTasks = [
			task({ conversation_id: 'another-chat', repeat: { every: 2, unit: 'hours' } })
		];
		streams.push(
			approvalFor('edit_scheduled_task', {
				every: 3,
				id: 'task_pizza',
				message: 'Pizza is ready',
				title: 'Pizza done'
			})
		);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Make the pizza timer every 3 hours');

		const card = screen.getByText(/Change Pizza timer\s+in another chat\?/);

		await expect.element(card).toBeVisible();
		for (const text of [
			'Pizza timer',
			'Pizza done',
			'Take the pizza out',
			'Pizza is ready',
			'Every 2 hours',
			'Every 3 hours'
		]) {
			expect(card.element().textContent).toContain(text);
		}
		expect(
			server.requests.some(
				(r) => r.path === API_SCHEDULED_TASKS && !r.search.has('conversation_id')
			)
		).toBe(true);
		await deny(screen);
	});

	it('shows the raw arguments when a field has the wrong type', async () => {
		await openChat();
		streams.push(approvalFor('schedule_task', { every: 1, title: 'Pizza timer', unit: 2 }));
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Remind me about the pizza');

		await expect.element(screen.getByText('Run “Schedule Task”?')).toBeVisible();
		expect(
			[...screen.container.querySelectorAll('pre')].some((pre) =>
				pre.textContent?.includes('"unit": 2')
			)
		).toBe(true);
		await expect.element(screen.getByText('Message: posted as written')).not.toBeInTheDocument();
		await deny(screen);
	});
});
