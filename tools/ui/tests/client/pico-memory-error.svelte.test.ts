import PicoChatScreenHarness from './components/PicoChatScreenHarness.svelte';
import { IS_PICO_BUILD } from '$lib/constants';
import { ServerRole } from '$lib/enums';
import { DatabaseService } from '$lib/services/database.service';
import {
	chatStore,
	conversationsStore,
	modelsStore,
	serverStore,
	settingsStore
} from '$lib/stores';
import { agenticStore } from '$lib/stores/agentic/index.svelte';
import type { ApiLlamaCppServerProps, DatabaseConversation } from '$lib/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	afterNavigate: () => {},
	beforeNavigate: () => {},
	disableScrollHandling: () => {},
	onNavigate: () => {}
}));

const model = 'memory-error-model';
// Pico Server's refusal for lack of memory, as PicoCore words it.
const memoryMessage =
	'This needs 61.35 GB of memory, but only 58.38 GB is available to Pico. Quit other apps or unload other models to free up at least 2.97 GB, then try again.';
const memoryTitle = "Pico doesn't have enough memory for this response.";
const createdIds = new Set<string>();

let conversation: DatabaseConversation;
let previousConfig: SettingsConfigType;

/** Answers the Responses request with `reply`, and anything else with a 404. */
function serve(reply: () => Response) {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL) =>
			String(input instanceof Request ? input.url : input).includes('v1/responses')
				? reply()
				: new Response('{}', { status: 404 })
		)
	);
}

/** A stream that fails as Pico Server's does: an `error` event, then `response.failed`. */
function streamedFailure(code: string, message: string): Response {
	const body =
		`event: error\ndata: ${JSON.stringify({ code, message, param: null, sequence_number: 2, type: 'error' })}\n\n` +
		`event: response.failed\ndata: ${JSON.stringify({ response: { error: { code, message } }, sequence_number: 3, type: 'response.failed' })}\n\n`;

	return new Response(body, { headers: { 'Content-Type': 'text/event-stream' }, status: 200 });
}

async function send(screen: ReturnType<typeof render>) {
	await screen.getByRole('textbox').fill('Write a poem');
	await screen.getByRole('button', { exact: true, name: 'Send' }).click();
	await expect.element(screen.getByRole('alert')).toBeVisible();
}

beforeEach(async () => {
	await page.viewport(1280, 900);
	conversation = await DatabaseService.createConversation('Memory error');
	createdIds.add(conversation.id);
	conversationsStore.conversations = [conversation];
	await conversationsStore.loadConversation(conversation.id);
	serverStore.role = ServerRole.MODEL;
	serverStore.loading = false;
	serverStore.error = null;
	serverStore.props = {
		default_generation_settings: { n_ctx: 4096 },
		modalities: { audio: false, vision: false }
	} as ApiLlamaCppServerProps;
	modelsStore.models = [{ capabilities: [], id: model, model, name: model }];
	modelsStore.selectedModelId = model;
	modelsStore.selectedModelName = model;
	modelsStore.loading = false;
	modelsStore.updating = false;
	previousConfig = { ...settingsStore.config };
	settingsStore.config = {
		...settingsStore.config,
		preEncodeConversation: false,
		systemMessage: '',
		titleGenerationUseLLM: false
	};
	vi.spyOn(modelsStore, 'fetch').mockResolvedValue();
	vi.spyOn(modelsStore.props, 'getModelProps').mockReturnValue(serverStore.props);
	vi.spyOn(agenticStore, 'runAgenticFlow').mockResolvedValue({ handled: false });
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	for (const id of createdIds) {
		chatStore.cleanupStreaming(id);
		chatStore.dismissResponseError(id);
		conversationsStore.consumeLastLoadedMessages(id);
	}
	chatStore.errorDialogState = null;
	chatStore.processing.setActiveConversation(null);
	conversationsStore.activeConversation = null;
	conversationsStore.activeMessages = [];
	conversationsStore.conversations = [];
	modelsStore.models = [];
	modelsStore.clearSelection();
	serverStore.clear();
	settingsStore.config = previousConfig;
	await DatabaseService.bulkDeleteConversations([...createdIds]);
	createdIds.clear();
});

describe.runIf(IS_PICO_BUILD)('Pico refusing a response for lack of memory', () => {
	it.each([
		{ name: 'mid-stream', reply: () => streamedFailure('insufficient_memory', memoryMessage) },
		{
			name: 'before streaming',
			reply: () =>
				new Response(
					JSON.stringify({
						error: { code: 'insufficient_memory', message: memoryMessage, type: 'api_error' }
					}),
					{ status: 503 }
				)
		}
	])('says so and shows the fix when it refuses $name', async ({ reply }) => {
		serve(reply);
		const screen = render(PicoChatScreenHarness);

		await send(screen);
		const alert = screen.getByRole('alert');

		await expect.element(alert.getByText(memoryTitle, { exact: true })).toBeVisible();
		// The server's message names the sizes and how to free memory.
		await expect.element(alert.getByText(memoryMessage, { exact: true }).first()).toBeVisible();
		await expect
			.element(alert.getByText('Pico ran into a problem. Try again, or open Technical details.'))
			.not.toBeInTheDocument();
		await expect
			.element(alert.getByRole('button', { exact: true, name: 'Try again' }))
			.toBeVisible();
		await expect.element(alert.getByText('Technical details', { exact: true })).toBeVisible();
	});

	it('keeps the general wording for other server errors', async () => {
		serve(() => streamedFailure('server_error', 'Something else broke'));
		const screen = render(PicoChatScreenHarness);

		await send(screen);
		const alert = screen.getByRole('alert');

		await expect
			.element(alert.getByText('Pico could not finish this response.', { exact: true }))
			.toBeVisible();
		await expect
			.element(
				alert.getByText('Pico ran into a problem. Try again, or open Technical details.', {
					exact: true
				})
			)
			.toBeVisible();
		await expect.element(alert.getByText(memoryTitle)).not.toBeInTheDocument();
	});
});
