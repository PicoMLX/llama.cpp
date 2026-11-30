import '../../src/app.css';
import PicoChatScreenHarness from './components/PicoChatScreenHarness.svelte';
import { IS_PICO_BUILD } from '$lib/constants';
import { ServerRole } from '$lib/enums';
import { ChatService } from '$lib/services/chat.service';
import { DatabaseService } from '$lib/services/database.service';
import { localChatStore } from '$lib/services/local-chat-store';
import { ToolsService } from '$lib/services/tools.service';
import { draftMessagesStore } from '$lib/stores/chat/drafts.svelte';
import { chatStore } from '$lib/stores/chat/index.svelte';
import { conversationsStore } from '$lib/stores/conversations/index.svelte';
import { modelsStore } from '$lib/stores/models/index.svelte';
import { serverStore } from '$lib/stores/server.svelte';
import { settingsStore } from '$lib/stores/settings/index.svelte';
import type { ApiLlamaCppServerProps } from '$lib/types';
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
const TEXT_STREAM = `event: response.output_text.delta
data: {"type":"response.output_text.delta","sequence_number":0,"output_index":0,"item_id":"msg_1","content_index":0,"delta":"Hello."}

event: response.completed
data: {"type":"response.completed","sequence_number":1,"response":{"id":"resp_1","object":"response","status":"completed","model":"${MODEL}","output":[]}}

`;

let previousConfig: SettingsConfigType;
let responseBodies: Array<Record<string, unknown>>;
// What /props says now; the props loaded at startup can be older
let currentDefault: string;

function props(defaultSystemPrompt: string): ApiLlamaCppServerProps {
	return {
		bos_token: '',
		build_info: 'Pico default instructions test',
		chat_template: '',
		default_generation_settings: { n_ctx: 8192 },
		default_system_prompt: defaultSystemPrompt,
		eos_token: '',
		modalities: { audio: false, vision: false },
		model_alias: MODEL,
		model_path: MODEL,
		role: ServerRole.MODEL,
		server_name: 'Pico AI Server',
		total_slots: 1
	} as unknown as ApiLlamaCppServerProps;
}

function developerContent(body: Record<string, unknown>): unknown[] {
	return (body.input as Array<{ content?: unknown; role?: string }>)
		.filter((item) => item.role === 'developer')
		.map((item) => item.content);
}

async function send(screen: ReturnType<typeof render>, text: string) {
	await screen.getByRole('textbox').fill(text);
	await screen.getByRole('button', { exact: true, name: 'Send' }).click();
	await vi.waitFor(() =>
		expect(chatStore.isChatLoadingInternal(conversationsStore.activeConversation!.id)).toBe(false)
	);
}

beforeEach(async () => {
	await page.viewport(1280, 900);
	await DatabaseService.useStore(localChatStore);
	previousConfig = { ...settingsStore.config };
	settingsStore.config = {
		...settingsStore.config,
		apiEndpoint: 'responses',
		customJson: '',
		preEncodeConversation: false,
		systemMessage: undefined,
		titleGenerationUseLLM: false
	};
	currentDefault = 'Current server default.';
	serverStore.role = ServerRole.MODEL;
	serverStore.props = props('Server default at startup.');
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
	vi.spyOn(ToolsService, 'listPicoTools').mockResolvedValue([]);
	responseBodies = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		const url = new URL(raw, window.location.origin);

		if (url.pathname.endsWith('/v1/responses')) {
			responseBodies.push(JSON.parse(init?.body as string));

			return new Response(new Blob([TEXT_STREAM]).stream(), {
				headers: { 'Content-Type': 'text/event-stream' }
			});
		}

		if (url.pathname.endsWith('/props')) return Response.json(props(currentDefault));

		return Response.json([]);
	});
});

afterEach(async () => {
	const id = conversationsStore.activeConversation?.id;

	if (id) {
		chatStore.cleanupStreaming(id);
		ChatService.clearStreamState(id);
		draftMessagesStore.clearDraftMessage(id);
		await DatabaseService.bulkDeleteConversations([id]);
	}

	draftMessagesStore.clearDraftMessage(undefined);
	conversationsStore.clearActiveConversation();
	conversationsStore.conversations = [];
	modelsStore.models = [];
	modelsStore.clearSelection();
	serverStore.clear();
	settingsStore.config = previousConfig;
	vi.restoreAllMocks();
});

describe.runIf(IS_PICO_BUILD)('Pico default instructions', () => {
	it('copies the current server default into a new chat when the setting is not set', async () => {
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Hi');

		expect(developerContent(responseBodies[0])).toEqual(['Current server default.']);
		expect(responseBodies[0]).not.toHaveProperty('instructions');
	});

	it('uses the setting text instead of the server default', async () => {
		settingsStore.config.systemMessage = 'Use short paragraphs.';
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Hi');

		expect(developerContent(responseBodies[0])).toEqual(['Use short paragraphs.']);
	});

	it('starts a blank chat without instructions, so the server adds none', async () => {
		settingsStore.config.systemMessage = '';
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Hi');

		expect(developerContent(responseBodies[0])).toEqual([]);
		expect(responseBodies[0].instructions).toBe('');
	});

	it('keeps the copied prompt after the server default changes', async () => {
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Hi');
		currentDefault = 'Edited server default.';
		await send(screen, 'Again');

		expect(developerContent(responseBodies[1])).toEqual(['Current server default.']);
	});

	it('keeps a chat without instructions free of the server default', async () => {
		settingsStore.config.systemMessage = '';
		const screen = render(PicoChatScreenHarness);

		await send(screen, 'Hi');
		settingsStore.config.systemMessage = undefined;
		await send(screen, 'Again');

		expect(developerContent(responseBodies[1])).toEqual([]);
		expect(responseBodies[1].instructions).toBe('');
	});
});
