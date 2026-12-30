import '../../src/app.css';
import { MockConversationsServer } from '../fixtures/mock-conversations-server';
import { northstarResponse } from '../fixtures/northstar';
import approvalStream from '../unit/fixtures/open-responses/openai-mcp-approval.sse?raw';
import approvedCallStream from '../unit/fixtures/open-responses/openai-mcp-approved-call.sse?raw';
import callStream from '../unit/fixtures/open-responses/openai-mcp-call.sse?raw';
import PicoChatScreenHarness from './components/PicoChatScreenHarness.svelte';
import { goto } from '$app/navigation';
import { ChatMessageActionCardPermissionRequest } from '$lib/components/app';
import {
	deadlineQuestion,
	examplePrompts,
	visibilityKey
} from '$lib/components/app/chat/ChatScreen/explore-pico';
import { quietMode, setQuietMode } from '$lib/components/app/chat/ChatScreen/quiet-mode';
import {
	finishWelcome,
	hideWelcome,
	progressKey,
	readWelcome
} from '$lib/components/app/chat/ChatScreen/welcome';
import { HEADERS, IS_PICO_BUILD } from '$lib/constants';
import { ServerRole, ToolSource } from '$lib/enums';
import { ChatService } from '$lib/services/chat.service';
import { DatabaseService } from '$lib/services/database.service';
import { localChatStore } from '$lib/services/local-chat-store';
import { RouterService } from '$lib/services/router.service';
import { ServerChatStore } from '$lib/services/server-chat-store';
import { ToolsService } from '$lib/services/tools.service';
import { draftMessagesStore } from '$lib/stores/chat/drafts.svelte';
import { chatStore } from '$lib/stores/chat/index.svelte';
import { chatStorageStore } from '$lib/stores/chat-storage.svelte';
import { conversationsStore } from '$lib/stores/conversations/index.svelte';
import { modelsStore } from '$lib/stores/models/index.svelte';
import { permissionsStore } from '$lib/stores/permissions.svelte';
import { serverStore } from '$lib/stores/server.svelte';
import { settingsStore } from '$lib/stores/settings/index.svelte';
import { toolsStore } from '$lib/stores/tools.svelte';
import type { ApiLlamaCppServerProps, DatabaseMessageExtra, PicoToolInfo } from '$lib/types';
import JSZip from 'jszip';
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
const CLOCK_CALL = JSON.stringify({
	arguments: '{}',
	call_id: 'call_clock',
	id: 'fc_clock',
	name: 'get_datetime',
	type: 'function_call'
});
const CLOCK_STREAM = `event: response.output_item.added
data: {"type":"response.output_item.added","output_index":0,"item":${CLOCK_CALL}}

event: response.output_item.done
data: {"type":"response.output_item.done","output_index":0,"item":${CLOCK_CALL}}

event: response.completed
data: {"type":"response.completed","response":{"model":"${MODEL}","status":"completed","output":[${CLOCK_CALL}]}}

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
	for (const store of [localStorage, sessionStorage]) {
		for (const key of Object.keys(store))
			if (key.startsWith('pico:welcome:') || key.startsWith('pico:examples:hidden:'))
				store.removeItem(key);
	}
	conversationsStore.newChatRevision = 0;
	conversationsStore.isInitialized = true;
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

		if (url.pathname.includes('/v1/pico/examples/quotes/')) return northstarResponse(url.pathname);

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

		await expect.element(heading).toBeVisible();
		await insert.click();
		await expect.element(input).toHaveValue(examplePrompts.maps);
		await screen.getByRole('button', { name: 'Did our promotion work?' }).click();
		await insert.click();
		await expect.element(input).toHaveValue(examplePrompts.sales);
		await screen.getByRole('button', { name: 'What’s left for the next shift?' }).click();
		await insert.click();
		await expect.element(input).toHaveValue(examplePrompts.notes);
		streams.push(TEXT_STREAM.replace('OK, I will not add it.', 'Check the fridge.'));
		expect(responseBodies).toHaveLength(0);
		expect(conversationsStore.activeConversation).toBeNull();

		await screen.getByRole('button', { exact: true, name: 'Send' }).click();
		await vi.waitFor(isIdle);
		await expect.element(heading).not.toBeInTheDocument();
		const next = screen.getByRole('button', { name: 'Lee checked the fridge. What’s left?' });

		await expect.element(next).toBeVisible();
		await next.click();
		await expect.element(input).toHaveValue('Lee checked the fridge. What’s left?');
		await input.fill('');
		expect(responseBodies).toHaveLength(1);
		createdIds.add(conversationsStore.activeConversation!.id);
		await conversationsStore.openNewChat();
		await expect.element(heading).not.toBeInTheDocument();
		await screen.getByRole('button', { name: 'Explore examples' }).click();
		await expect.element(heading).toBeVisible();
		await expect.element(input).toHaveValue('');
		await expect.element(screen.getByText(examplePrompts.maps)).toBeVisible();
		await expect.element(next).not.toBeInTheDocument();

		// New chat is also available while browsing Help in an unsaved chat.
		await screen.getByRole('button', { name: 'Pico Help' }).click();
		await expect.element(screen.getByRole('searchbox')).toBeVisible();
		await conversationsStore.openNewChat();
		await expect.element(heading).not.toBeInTheDocument();
		await expect.element(screen.getByRole('button', { name: 'Explore examples' })).toBeVisible();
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

		await screen.getByRole('button', { name: 'Explore examples' }).click();
		await expect.element(screen.getByRole('heading', { name: 'Explore Pico' })).toBeVisible();
		await screen.getByRole('button', { name: 'Try in Chat' }).click();
		expect(responseBodies).toHaveLength(0);
		expect(conversationsStore.activeMessages.at(-1)?.content).toBe('Keep answers short.');
	});

	it('keeps the last help answer above the composer on a short screen', async () => {
		await page.viewport(320, 568);
		serverStore.props = { ...serverStore.props!, example_library: 'quotes-v1' };
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('button', { name: 'How do I ask about a PDF?' }).click();
		const guide = screen.getByRole('button', { name: 'Open scan settings' });
		const input = screen.getByRole('textbox');

		await expect.element(guide).toBeVisible();
		await expect
			.poll(() => guide.element().getBoundingClientRect().bottom)
			.toBeLessThan(input.element().getBoundingClientRect().top);
	});

	it('keeps a real draft and the search intact across the settings shortcut', async () => {
		const screen = render(PicoChatScreenHarness);
		const draft = screen.getByRole('textbox');

		await draft.fill('Do not overwrite');
		await screen.getByRole('button', { name: 'Pico Help' }).click();
		const search = screen.getByRole('searchbox');

		await search.fill('chats');
		await screen.getByRole('button', { name: 'Where are my chats saved?' }).click();
		const link = screen.getByRole('button', { name: 'Open Data settings' });

		await link.click();
		await expect.element(page.getByRole('dialog')).toBeVisible();
		await page
			.getByRole('dialog')
			.getByRole('button', { exact: true, name: 'Close' })
			.first()
			.click();
		await expect.element(link).toHaveFocus();
		await expect.element(search).toHaveValue('chats');
		await search.fill('pdf');
		await screen.getByRole('button', { name: 'How do I ask about a PDF?' }).click();
		await screen.getByRole('button', { name: 'Draft a PDF question' }).click();
		await expect.element(screen.getByText(/Your draft is safe/)).toBeVisible();
		await expect.element(draft).toHaveValue('Do not overwrite');
		expect(responseBodies).toHaveLength(0);
	});
	it('only features Maps while the app is available to this chat and model', async () => {
		await toolsStore.fetchPicoTools();
		const screen = render(PicoChatScreenHarness);
		const maps = screen.getByRole('button', { name: 'Can I walk to my meeting?' });
		const key = toolsStore.getPicoToolKey(directions.name);

		await expect.element(screen.getByText(examplePrompts.notes)).toBeVisible();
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
		await expect.element(screen.getByText(examplePrompts.notes)).toBeVisible();
	});

	it('keeps an existing draft separate from sample inputs', async () => {
		await toolsStore.fetchPicoTools();
		const screen = render(PicoChatScreenHarness);
		const input = screen.getByRole('textbox');

		await input.fill('Keep it short.');
		await expect
			.element(screen.getByRole('button', { name: 'Try in Chat' }))
			.not.toBeInTheDocument();
		await screen.getByRole('button', { name: 'Explore examples' }).click();
		await screen.getByRole('button', { name: 'Try in Chat' }).click();
		await expect.element(input).toHaveValue('Keep it short.');
		await expect.element(screen.getByText(/Your draft is safe/)).toBeVisible();
		expect(responseBodies).toHaveLength(0);
	});
	it('ignores old example links and attaches quotes only after a welcome click', async () => {
		serverStore.props = { ...serverStore.props!, example_library: 'quotes-v1' };
		const original = window.location.href;
		const url = new URL(original);

		url.searchParams.set('example', 'northstar');
		window.history.replaceState(window.history.state, '', url);
		try {
			const screen = render(PicoChatScreenHarness, { mountPage: true });
			const draft = screen.getByRole('textbox');
			const compare = screen.getByRole('button', { name: 'Compare quotes' });

			await expect.element(compare).toBeVisible();
			await expect.element(screen.getByText('Example', { exact: true })).toBeVisible();
			await expect.element(draft).toHaveValue('');
			expect(
				vi
					.mocked(globalThis.fetch)
					.mock.calls.some(([url]) => String(url).includes('/examples/quotes/'))
			).toBe(false);
			await compare.click();
			await expect.element(draft).toHaveValue(examplePrompts.quotes);
			await expect
				.element(screen.getByRole('button', { name: 'Preview Northstar-Arbor.pdf' }))
				.toBeVisible();
			await expect.element(screen.getByText(/Example Arbor/)).not.toBeInTheDocument();
			expect(responseBodies).toHaveLength(0);
			await screen.getByRole('button', { exact: true, name: 'Send' }).click();
			await expect.element(screen.getByText('OK, I will not add it.')).toBeVisible();

			await expect
				.element(screen.getByRole('button', { name: 'Within two weeks' }))
				.not.toBeInTheDocument();
			expect(conversationsStore.activeConversation).not.toBeNull();
			expect(responseBodies[0].tools).toContainEqual(
				expect.objectContaining({ allowed_tools: expect.arrayContaining(['weather_current']) })
			);
			expect(JSON.stringify(responseBodies[0].input)).toContain('Example Arbor');
			expect(JSON.stringify(responseBodies[0].input)).toContain('Coverage $500');
			const first = conversationsStore.activeMessages.find((m) => m.role === 'user');

			expect(first?.extra?.map((x: DatabaseMessageExtra) => ('name' in x ? x.name : ''))).toEqual([
				'Northstar-Arbor.pdf',
				'Northstar-Cielo.pdf',
				'Northstar-Marlow.pdf'
			]);
		} finally {
			window.history.replaceState(window.history.state, '', original);
		}
	});

	it('cancels pending quotes on a new chat without clearing the replacement request', async () => {
		serverStore.props = { ...serverStore.props!, example_library: 'quotes-v1' };
		const fetchMock = vi.mocked(globalThis.fetch);
		const fetcher = fetchMock.getMockImplementation()!;
		const pending: { signal: AbortSignal; release: () => void }[] = [];

		fetchMock.mockImplementation(async (input, init) => {
			if (String(input).endsWith('/Marlow.pdf')) {
				await new Promise<void>((release) => pending.push({ release, signal: init!.signal! }));
				init!.signal!.throwIfAborted();
			}

			return fetcher(input, init);
		});
		try {
			const screen = render(PicoChatScreenHarness);
			const compare = screen.getByRole('button', { name: 'Compare quotes' });

			await compare.click();
			await expect.poll(() => pending.length).toBe(1);
			conversationsStore.newChatRevision++;
			conversationsStore.clearActiveConversation();
			await screen.getByRole('button', { name: 'Explore examples' }).click();
			await expect.element(compare).toBeVisible();
			expect(pending[0].signal.aborted).toBe(true);
			await compare.click();
			await expect.poll(() => pending.length).toBe(2);
			// The first fetch ignored its abort signal and settles after the second starts.
			pending[0].release();
			await vi.waitFor(() =>
				expect(
					fetchMock.mock.settledResults.filter((result) => result.type === 'incomplete')
				).toHaveLength(1)
			);
			await expect.element(screen.getByRole('textbox')).toHaveValue('');
			await expect.element(screen.getByText('Loading three sample quotes…')).toBeVisible();
			expect(pending[1].signal.aborted).toBe(false);
			pending[1].release();
			await expect.element(screen.getByRole('textbox')).toHaveValue(examplePrompts.quotes);
		} finally {
			for (const request of pending) request.release();
			fetchMock.mockImplementation(fetcher);
		}
	});

	it('replaces an intact example with all three quotes without sending', async () => {
		vi.mocked(ToolsService.listPicoTools).mockResolvedValue([directions]);
		await toolsStore.fetchPicoTools();
		serverStore.props = { ...serverStore.props!, example_library: 'quotes-v1' };
		const screen = render(PicoChatScreenHarness);
		const input = screen.getByRole('textbox');

		await screen.getByRole('button', { name: 'Can I walk to my meeting?' }).click();
		await screen.getByRole('button', { name: 'Try in Chat' }).click();
		await expect.element(input).toHaveValue(examplePrompts.maps);
		await screen.getByRole('button', { name: 'Which quote should I choose?' }).click();
		await screen.getByRole('button', { name: 'Compare quotes' }).click();
		await expect.element(input).toHaveValue(examplePrompts.quotes);
		expect(responseBodies).toHaveLength(0);
	});

	it('never exports a stopped deck with two parseable slides', async () => {
		serverStore.props = { ...serverStore.props!, example_library: 'quotes-v1' };
		const deck = '# Delivery dates\n- Two weeks\n# Next steps\n- Select a suppl';
		const held = heldStream(
			TEXT_STREAM.replace('OK, I will not add it.', JSON.stringify(deck).slice(1, -1)),
			'event: response.completed'
		);

		streams.push(
			TEXT_STREAM.replace('OK, I will not add it.', 'When do you need delivery?'),
			held.stream
		);
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('button', { name: 'Compare quotes' }).click();
		await expect.element(screen.getByRole('textbox')).toHaveValue(examplePrompts.quotes);
		await screen.getByRole('button', { exact: true, name: 'Send' }).click();
		await screen.getByRole('button', { name: 'Create presentation' }).click();
		try {
			await expect.element(screen.getByText(/Select a suppl/)).toBeVisible();
			await chatStore.stopGeneration();
			await expect
				.element(screen.getByRole('button', { name: 'View presentation' }))
				.not.toBeInTheDocument();
			await expect.element(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
		} finally {
			held.release();
		}
	});

	it('keeps delivery and presentation actions after browser and server tool calls', async () => {
		serverStore.props = { ...serverStore.props!, example_library: 'quotes-v1' };
		streams.push(
			CLOCK_STREAM,
			TEXT_STREAM.replace('OK, I will not add it.', 'When do you need delivery?'),
			callStream.replaceAll('It is 12 C and cloudy.', 'Cielo offers delivery in two weeks.'),
			CLOCK_STREAM,
			TEXT_STREAM.replace(
				'OK, I will not add it.',
				JSON.stringify('# Delivery dates\n- Two weeks\n# Next steps\n- Select a supplier').slice(
					1,
					-1
				)
			)
		);
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('button', { name: 'Compare quotes' }).click();
		await expect.element(screen.getByRole('textbox')).toHaveValue(examplePrompts.quotes);
		await screen.getByRole('button', { exact: true, name: 'Send' }).click();
		await screen.getByRole('button', { name: 'Within three weeks' }).click();
		await screen.getByRole('button', { name: 'Create presentation' }).click();
		await screen.getByRole('button', { name: 'View presentation' }).click();
		await expect.element(screen.getByRole('dialog', { name: 'Delivery dates' })).toBeVisible();
	});

	it('leaves the regular composer untouched if a quote fails to load', async () => {
		serverStore.props = { ...serverStore.props!, example_library: 'quotes-v1' };
		const prior = globalThis.fetch;
		const failure = vi.spyOn(toast, 'error').mockImplementation(() => 0);
		const fetcher = vi.mocked(prior).getMockImplementation()!;

		vi.mocked(prior).mockImplementation(async (input, init) =>
			String(input).endsWith('/Marlow.pdf')
				? new Response(null, { status: 503 })
				: fetcher(input, init)
		);
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('button', { name: 'Compare quotes' }).click();
		await expect.poll(() => failure.mock.calls.length).toBeGreaterThan(0);
		await expect.element(screen.getByRole('textbox')).toHaveValue('');
		expect(responseBodies).toHaveLength(0);
		vi.mocked(prior).mockImplementation(fetcher);
		await send(screen, 'Can we talk about something else?');
		await expect.element(screen.getByText('OK, I will not add it.')).toBeVisible();
		expect(JSON.stringify(responseBodies[0].input)).not.toContain('Example Arbor');
	});

	it('never replaces a personal draft with the sample PDFs', async () => {
		serverStore.props = { ...serverStore.props!, example_library: 'quotes-v1' };
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('textbox').fill('Private message');
		await screen.getByRole('button', { name: 'Explore examples' }).click();
		await screen.getByRole('button', { name: 'Compare quotes' }).click();
		await expect.element(screen.getByText(/Your draft is safe/)).toBeVisible();
		await expect.element(screen.getByRole('textbox')).toHaveValue('Private message');
		expect(responseBodies).toHaveLength(0);
	});
	it('uses normal chat for a delivery choice and exports the actual generated slides', async () => {
		serverStore.props = { ...serverStore.props!, example_library: 'quotes-v1' };
		streams.push(
			...[
				'Arbor costs $8,450. Cielo costs $8,920. Marlow costs $9,200.',
				'Cielo offers delivery in two weeks.',
				JSON.stringify(
					'# A generated title\n- Generated introduction\n# A unique conclusion\n- Generated recommendation'
				).slice(1, -1)
			].map((s) => TEXT_STREAM.replace('OK, I will not add it.', s))
		);
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('button', { name: 'Compare quotes' }).click();
		await expect.element(screen.getByRole('textbox')).toHaveValue(examplePrompts.quotes);
		await screen.getByRole('button', { exact: true, name: 'Send' }).click();
		await screen.getByRole('button', { name: 'Within three weeks' }).click();
		await expect
			.element(screen.getByText('Cielo offers delivery in two weeks.', { exact: true }))
			.toBeVisible();
		expect(JSON.stringify(responseBodies[1].input)).toContain(deadlineQuestion);
		await screen.getByRole('button', { name: 'Create presentation' }).click();
		await screen.getByRole('button', { name: 'View presentation' }).click();
		const dialog = screen.getByRole('dialog', { name: 'A generated title' });

		await expect.element(dialog).toBeVisible();
		expect(responseBodies).toHaveLength(3);
		expect(responseBodies[2].model).toBe(MODEL);
		expect(responseBodies[2].tools).toContainEqual(
			expect.objectContaining({ allowed_tools: expect.arrayContaining(['weather_current']) })
		);
		expect(JSON.stringify(responseBodies[2].input)).toContain('Example Arbor');
		expect(JSON.stringify(responseBodies[2].input)).toContain(
			'Cielo offers delivery in two weeks.'
		);
		await screen.getByRole('button', { name: 'Next slide' }).click();
		await expect.element(dialog.getByText('Generated recommendation')).toBeVisible();
		await expect.element(dialog.getByText('2 / 2')).toBeVisible();
		await expect.element(screen.getByRole('button', { name: 'Next slide' })).toBeDisabled();
		// Real browser-side export without another request or a server-side app.
		const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
		const blob = vi.spyOn(URL, 'createObjectURL');

		await dialog.getByRole('button', { name: 'Download PowerPoint' }).click();
		await vi.waitFor(() => expect(download).toHaveBeenCalledOnce(), { timeout: 10000 });
		expect((download.mock.contexts[0] as HTMLAnchorElement).download).toMatch(/\.pptx$/);
		const file = blob.mock.calls.at(-1)?.[0] as Blob;

		expect(file.type).toBe(
			'application/vnd.openxmlformats-officedocument.presentationml.presentation'
		);
		const deck = await JSZip.loadAsync(file);
		const xml = await deck.file('[Content_Types].xml')!.async('string');
		const manifest = new DOMParser().parseFromString(xml, 'application/xml');

		expect(manifest.querySelectorAll('Override').length).toBeGreaterThan(0);

		for (const part of manifest.querySelectorAll('Override')) {
			expect(deck.file(part.getAttribute('PartName')!.slice(1))).not.toBeNull();
		}
		expect(await deck.file('ppt/slides/slide1.xml')!.async('string')).toContain(
			'<a:t>A generated title</a:t>'
		);
		expect(await deck.file('ppt/slides/slide2.xml')!.async('string')).toContain(
			'<a:t>Generated recommendation</a:t>'
		);
		expect(deck.file('ppt/slides/slide3.xml')).toBeNull();
		expect(responseBodies).toHaveLength(3);
		download.mockRestore();
		blob.mockRestore();
		await screen.getByRole('button', { name: 'Close presentation' }).click();
	});
	it('leaves the example behind for a free-form question and keeps normal MCP tools', async () => {
		serverStore.props = { ...serverStore.props!, example_library: 'quotes-v1' };
		streams.push(
			TEXT_STREAM.replace('OK, I will not add it.', 'When do you need delivery?'),
			TEXT_STREAM
		);
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('button', { name: 'Compare quotes' }).click();
		await expect.element(screen.getByRole('textbox')).toHaveValue(examplePrompts.quotes);
		await screen.getByRole('button', { exact: true, name: 'Send' }).click();
		await screen.getByRole('button', { name: 'Other…' }).click();
		await send(screen, 'What is the weather today?');
		await expect.element(screen.getByText('OK, I will not add it.')).toBeVisible();
		expect(responseBodies[1].tools).toContainEqual(
			expect.objectContaining({ allowed_tools: expect.arrayContaining(['weather_current']) })
		);
		await expect
			.element(screen.getByRole('button', { name: 'Within two weeks' }))
			.not.toBeInTheDocument();
	});
	it('does not invent slides on a malformed reply', async () => {
		streams.push(TEXT_STREAM.replace('OK, I will not add it.', 'When do you need delivery?'));
		serverStore.props = { ...serverStore.props!, example_library: 'quotes-v1' };
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('button', { name: 'Compare quotes' }).click();
		await expect.element(screen.getByRole('textbox')).toHaveValue(examplePrompts.quotes);
		await screen.getByRole('button', { exact: true, name: 'Send' }).click();
		await screen.getByRole('button', { name: 'Create presentation' }).click();
		await expect.element(screen.getByText(/couldn’t be formatted/)).toBeVisible();
		await expect
			.element(screen.getByRole('button', { name: 'View presentation' }))
			.not.toBeInTheDocument();
	});
	it('offers a private resume only for the current server account and withdraws a deleted target', async () => {
		settingsStore.config.apiKey = 'resume-test';
		const key = visibilityKey('resume-test');

		finishWelcome(key);
		vi.spyOn(chatStorageStore, 'currentServerAccount', 'get').mockReturnValue(true);
		const row = {
			currNode: 'latest',
			id: 'private-id',
			lastModified: Date.now() - 50,
			name: 'A private project'
		};
		const older = { ...row, id: 'older', lastModified: Date.now() - 1000 };

		conversationsStore.conversations = [older, row];
		const screen = render(PicoChatScreenHarness);
		const pick = screen.getByRole('button', { name: 'Pick up where you left off?' });

		await expect.element(pick).toBeVisible();
		await expect.element(screen.getByText('A private project')).not.toBeInTheDocument();
		expect(localStorage.getItem(progressKey(key))).not.toContain('private-id');
		conversationsStore.conversations = [older];
		await expect.element(pick).not.toBeInTheDocument();
		settingsStore.config.apiKey = 'signed-out';
		await expect.element(pick).not.toBeInTheDocument();
	});
	it('reopens the same accessible chat through its usual route on click', async () => {
		settingsStore.config.apiKey = 'resume-other';
		const key = visibilityKey('resume-other');

		finishWelcome(key);
		vi.spyOn(chatStorageStore, 'currentServerAccount', 'get').mockReturnValue(true);
		conversationsStore.conversations = [
			{ currNode: 'last', id: 'allowed', lastModified: Date.now() - 100, name: 'old' }
		];
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('button', { name: 'Pick up where you left off?' }).click();
		expect(goto).toHaveBeenCalledWith(RouterService.chat('allowed'));
		expect(readWelcome(key).tips.resume?.retired).toBe(true);
	});
	it('withdraws an automatic card hidden in another tab without consuming a manual replay', async () => {
		const screen = render(PicoChatScreenHarness);
		const key = visibilityKey(String(settingsStore.config.apiKey ?? ''));

		await expect.element(screen.getByRole('button', { name: 'Try in Chat' })).toBeVisible();
		hideWelcome(key, true);
		const before = readWelcome(key);

		window.dispatchEvent(new StorageEvent('storage', { key: progressKey(key) }));
		await screen.getByRole('button', { name: 'Explore examples' }).click();
		await expect.element(screen.getByRole('button', { name: 'Try in Chat' })).toBeVisible();
		expect(readWelcome(key)).toEqual(before);
	});
	it('counts a successful continuation in a later visit without starting another example', async () => {
		const key = visibilityKey(String(settingsStore.config.apiKey ?? ''));
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'List the supplies we need.');
		await vi.waitFor(isIdle);
		const id = conversationsStore.activeConversation!.id;

		createdIds.add(id);
		expect(readWelcome(key).sessions).toBe(1);
		sessionStorage.removeItem(progressKey(key) + ':worked');
		await send(screen, 'Which do we need first?');
		await vi.waitFor(isIdle);
		expect(conversationsStore.activeConversation?.id).toBe(id);
		expect(readWelcome(key).sessions).toBe(2);
	});
	it('keeps useful actions after onboarding and only fills a draft on request', async () => {
		const key = visibilityKey(String(settingsStore.config.apiKey ?? ''));

		finishWelcome(key);
		sessionStorage.clear();
		finishWelcome(key);

		const screen = render(PicoChatScreenHarness);

		await expect.element(screen.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
		await screen.getByRole('button', { name: 'Organize notes' }).click();
		await expect
			.element(screen.getByRole('textbox'))
			.toHaveValue(
				'Turn these notes into a short action list with owners and deadlines. Flag anything missing.\n\n'
			);
		expect(responseBodies).toHaveLength(0);
		await expect
			.element(screen.getByRole('button', { name: 'Draft a reply' }))
			.not.toBeInTheDocument();
	});

	it('shows examples when the only conversations are empty or archived', async () => {
		const row = { currNode: 'msg', id: 'old', lastModified: Date.now(), name: 'Private' };

		conversationsStore.conversations = [
			{ ...row, archived: true },
			{ ...row, currNode: '', id: 'empty' }
		];
		const screen = render(PicoChatScreenHarness);

		await expect.element(screen.getByRole('heading', { name: 'Explore Pico' })).toBeVisible();
	});

	it('keeps Help settings open when enabling Quiet mode and remembers it on the next visit', async () => {
		const key = visibilityKey(String(settingsStore.config.apiKey ?? ''));
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('button', { name: 'Pico Help' }).click();
		await screen.getByRole('button', { name: 'Where are my chats saved?' }).click();
		await screen.getByRole('button', { name: 'Open Data settings' }).click();
		const dialog = page.getByRole('dialog');

		await dialog.getByRole('button', { exact: true, name: 'My chat' }).click();
		const quiet = dialog.getByRole('checkbox', { name: /Quiet mode/ });

		await quiet.click();
		await expect.element(dialog).toBeVisible();
		await expect.element(quiet).toBeChecked();
		await dialog.getByRole('button', { exact: true, name: 'Close' }).first().click();
		await expect.element(dialog).not.toBeInTheDocument();
		await expect
			.element(screen.getByRole('region', { name: 'Explore Pico' }))
			.not.toBeInTheDocument();
		expect(localStorage.getItem(progressKey(key) + ':quiet')).toBe('1');

		await screen.unmount();
		const next = render(PicoChatScreenHarness);

		await expect.element(next.getByRole('textbox')).toBeVisible();
		await expect
			.element(next.getByRole('region', { name: 'Explore Pico' }))
			.not.toBeInTheDocument();
	});

	it('removes the entire welcome panel in quiet mode and keeps the composer and draft', async () => {
		const key = visibilityKey(String(settingsStore.config.apiKey ?? ''));
		const screen = render(PicoChatScreenHarness);
		const input = screen.getByRole('textbox');
		const panel = screen.getByRole('region', { name: 'Explore Pico' });

		await expect.element(panel).toBeVisible();
		await input.fill('Keep this private draft.');
		setQuietMode(key, true);
		await expect.element(panel).not.toBeInTheDocument();
		await expect.element(input).toHaveValue('Keep this private draft.');
		expect(quietMode(visibilityKey('other'))).toBe(false);
		setQuietMode(key, false);
		await expect.element(panel).toBeVisible();
		await expect.element(input).toHaveValue('Keep this private draft.');
	});

	it('keeps examples discoverable when hidden', async () => {
		const screen = render(PicoChatScreenHarness);

		await screen.getByRole('button', { name: 'Hide examples' }).click();
		await expect
			.element(screen.getByRole('button', { name: 'Try in Chat' }))
			.not.toBeInTheDocument();
		await screen.getByRole('button', { name: 'Explore examples' }).click();
		await expect.element(screen.getByRole('button', { name: 'Try in Chat' })).toBeVisible();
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

	it('sends the browser clock result back without a permission decision', async () => {
		streams.push(CLOCK_STREAM);
		const screen = render(PicoChatScreenHarness);

		expect(permissionsStore.hasTool('browser:get_datetime')).toBe(false);

		await send(screen, 'What time is it?');

		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		expect(responseBodies[0].tools).toContainEqual(
			expect.objectContaining({ name: 'get_datetime', type: 'function' })
		);
		const output = (responseBodies[1].input as Array<{ output: string }>).at(-1)!;

		expect(output).toMatchObject({ call_id: 'call_clock', type: 'function_call_output' });
		expect(JSON.parse(output.output)).toEqual({
			result: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
			timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
		});
		expect(permissionsStore.hasTool('browser:get_datetime')).toBe(false);
		await vi.waitFor(isIdle);
	});

	it('rejects an unsolicited clock call when the browser clock is disabled', async () => {
		toolsStore.setToolEnabled('browser:get_datetime', false);
		try {
			streams.push(CLOCK_STREAM);
			const screen = render(PicoChatScreenHarness);

			await send(screen, 'What time is it?');

			await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
			expect(responseBodies[0].tools).not.toContainEqual(
				expect.objectContaining({ name: 'get_datetime', type: 'function' })
			);
			expect((responseBodies[1].input as unknown[]).at(-1)).toEqual({
				call_id: 'call_clock',
				output: 'This tool is not available for this request.',
				type: 'function_call_output'
			});
			await expect
				.element(screen.getByRole('button', { exact: true, name: 'Allow once' }))
				.not.toBeInTheDocument();
			await vi.waitFor(isIdle);
		} finally {
			toolsStore.setToolEnabled('browser:get_datetime', true);
		}
	});

	it('asks before a call that needs approval, then sends the approval with the next request', async () => {
		streams.push(approvalStream, approvedCallStream);
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Remind me to buy milk');

		await expect.element(screen.getByText('Add “Buy milk” to Apple Reminders?')).toBeVisible();
		await expect.element(screen.getByText('From Pico')).toBeVisible();
		await expect.element(screen.getByText(/"title": "Buy milk"/)).not.toBeInTheDocument();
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

	it('offers persistent approval separately from allowing a single call', async () => {
		const key = toolsStore.getPicoToolKey('reminders_create');

		streams.push(approvalStream, approvedCallStream);
		const screen = render(PicoChatScreenHarness);

		try {
			await send(screen, 'Remind me to buy milk');
			await screen.getByRole('button', { exact: true, name: 'More options' }).click();
			await expect
				.element(page.getByRole('menuitem', { name: 'Always allow all tools from Pico' }))
				.toBeVisible();
			expect(responseBodies).toHaveLength(1);
			expect(permissionsStore.hasTool(key)).toBe(false);

			await page.getByRole('menuitem', { name: 'Always allow this tool' }).click();
			await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
			expect(permissionsStore.hasTool(key)).toBe(true);
			expect(permissionsStore.hasTool(toolsStore.getPicoToolKey('weather_current'))).toBe(false);
			await vi.waitFor(isIdle);
		} finally {
			permissionsStore.revokeTool(key);
		}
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

			await expect.element(screen.getByText('Add “Buy milk” to Apple Reminders?')).toBeVisible();
			await expect
				.element(screen.getByRole('button', { name: 'More options' }))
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
		await expect.element(screen.getByText('Add “Buy milk” to Apple Reminders?')).toBeVisible();

		await screen.getByRole('button', { name: /^Stop/ }).click();
		await vi.waitFor(isIdle);
		await expect
			.element(screen.getByText('Add “Buy milk” to Apple Reminders?'))
			.not.toBeInTheDocument();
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
		await expect.element(screen.getByText('Add “Buy milk” to Apple Reminders?')).toBeVisible();

		await chatStore.sendMessage('Never mind');

		await vi.waitFor(() => expect(responseBodies).toHaveLength(2));
		expect((responseBodies[1].input as unknown[]).slice(-4)).toEqual(DENIED_THEN_NEVER_MIND);
		await expect
			.element(screen.getByText('Add “Buy milk” to Apple Reminders?'))
			.not.toBeInTheDocument();
		await expect.element(screen.getByText('Declined Create Reminder')).toBeVisible();
		await vi.waitFor(isIdle);
	});
});

describe('approval questions', () => {
	it.each([
		{
			details: '{"title":"Team lunch","calendarName":"Work"}',
			expectedDetails: '{"calendarName":"Work"}',
			question: 'Add “Team lunch” to Calendar?',
			source: ToolSource.PICO,
			toolName: 'calendar_create'
		},
		{
			details: '{"title":',
			question: 'Add a reminder to Apple Reminders?',
			source: ToolSource.PICO,
			toolName: 'reminders_create'
		},
		{
			details: '{"title":42}',
			question: 'Add an event to Calendar?',
			source: ToolSource.PICO,
			toolName: 'calendar_create'
		},
		{
			details: '{"title":"Team lunch"}',
			question: 'Run “calendar create”?',
			source: ToolSource.MCP,
			toolName: 'calendar_create'
		}
	])(
		'asks “$question” for $source with $details',
		async ({ details, expectedDetails, question, source, toolName }) => {
			const screen = render(ChatMessageActionCardPermissionRequest, {
				details,
				onDecision: vi.fn(),
				serverLabel: 'Pico',
				source,
				toolName
			});

			await expect.element(screen.getByText(question, { exact: true })).toBeVisible();
			expect(screen.container.querySelector('pre')?.textContent?.replace(/\s/g, '')).toBe(
				(expectedDetails ?? details).replace(/\s/g, '')
			);
		}
	);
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
