import '../../src/app.css';
import PicoComposerHarness from './components/PicoComposerHarness.svelte';
import { IS_PICO_BUILD } from '$lib/constants';
import {
	MessageRole,
	MessageType,
	ReasoningEffort,
	ServerModelStatus,
	ServerRole
} from '$lib/enums';
import { PropsService } from '$lib/services/props.service';
import {
	chatStore,
	conversationsStore,
	modelsStore,
	serverStore,
	settingsStore
} from '$lib/stores';
import type {
	ApiLlamaCppServerProps,
	ApiModelDataEntry,
	DatabaseMessage,
	ModelOption
} from '$lib/types';
import { tick } from 'svelte';
import { toast } from 'svelte-sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const MODEL = 'example/alpha-8b:Q4_K_M';
const OTHER_MODEL = 'example/beta-8b:Q4_K_M';
const CONVERSATION = 'pico-composer-conversation';

function option(model: string): ModelOption {
	return { capabilities: [], id: model, model, name: model };
}

function listing(id: string, status = ServerModelStatus.LOADED): ApiModelDataEntry {
	return {
		created: 0,
		id,
		in_cache: true,
		object: 'model',
		owned_by: 'llamacpp',
		path: `/models/${id}`,
		status: { value: status }
	};
}

function assistant(promptTokens: number): DatabaseMessage {
	return {
		children: [],
		content: 'A response',
		convId: CONVERSATION,
		id: 'composer-assistant',
		model: MODEL,
		parent: null,
		role: MessageRole.ASSISTANT,
		timestamp: 1,
		timings: { predicted_ms: 200, predicted_n: 20, prompt_ms: 200, prompt_n: promptTokens },
		type: MessageType.TEXT
	};
}

beforeEach(async () => {
	await page.viewport(1280, 900);
	serverStore.role = ServerRole.ROUTER;
	serverStore.error = null;
	conversationsStore.activeConversation = null;
	conversationsStore.activeMessages = [];
	modelsStore.models = [option(MODEL), option(OTHER_MODEL)];
	modelsStore.hiddenModelIds = new Set();
	modelsStore.favoriteModelIds = new Set();
	modelsStore.routerModels = [listing(MODEL), listing(OTHER_MODEL)];
	modelsStore.selectedModelId = MODEL;
	modelsStore.selectedModelName = MODEL;
	modelsStore.loading = false;
	modelsStore.updating = false;
	vi.spyOn(modelsStore, 'fetch').mockResolvedValue();
	vi.spyOn(modelsStore.props, 'fetchModalitiesForLoadedModels').mockResolvedValue();
	vi.spyOn(modelsStore.props, 'getModelProps').mockReturnValue({
		default_generation_settings: { n_ctx: 1000 }
	} as ApiLlamaCppServerProps);
	vi.spyOn(modelsStore.props, 'getModelContextSize').mockReturnValue(1000);
	vi.spyOn(modelsStore.props, 'checkModelSupportsThinking').mockReturnValue(false);
	vi.spyOn(modelsStore, 'isGroupOpen').mockImplementation((_id, fallback) => fallback);
	vi.spyOn(modelsStore, 'collapsedGroupsUnder').mockReturnValue([]);
});

afterEach(() => {
	conversationsStore.preferences.pendingSearchDepth = 'auto';
	chatStore.clearPendingEditMessageId();
	chatStore.processing.setState(CONVERSATION, null);
	chatStore.processing.setActiveConversation(null);
	conversationsStore.activeConversation = null;
	conversationsStore.activeMessages = [];
	modelsStore.models = [];
	modelsStore.routerModels = [];
	modelsStore.clearSelection();
	serverStore.role = null;
	vi.restoreAllMocks();
});

describe.runIf(IS_PICO_BUILD)('Pico composing controls', () => {
	it('keeps one compact model picker in the composer and hides unsupported Thinking', async () => {
		const screen = render(PicoComposerHarness);

		await expect
			.element(screen.getByRole('button', { name: 'Model for the next response' }))
			.toBeVisible();
		expect(
			screen.container.querySelector('form [aria-label="Model for the next response"]')
		).not.toBeNull();
		expect(
			screen.container.querySelector('header [aria-label="Model for the next response"]')
		).toBeNull();
		expect(screen.container.querySelector('[aria-label="Thinking"]')).toBeNull();
		expect(screen.container.querySelector('[data-context-gauge-trigger]')).toBeNull();
		await screen.getByRole('button', { name: 'Model for the next response' }).click();
		await expect.element(page.getByPlaceholder('Search models...')).toBeVisible();
		await expect.element(page.getByLabelText('Thinking')).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('group', { name: 'Document search' }))
			.not.toBeInTheDocument();
	});

	it('offers Thinking inside the model menu and lets Tab reach it from model search', async () => {
		vi.mocked(modelsStore.props.checkModelSupportsThinking).mockReturnValue(true);
		const save = vi.spyOn(conversationsStore.preferences, 'setReasoningEffort').mockResolvedValue();
		const screen = render(PicoComposerHarness);
		const picker = screen.getByRole('button', { name: 'Model for the next response' });

		await expect.element(picker).toHaveTextContent('Thinking');
		await picker.click();
		await expect.element(page.getByPlaceholder('Search models...')).toHaveFocus();
		await userEvent.keyboard('{Tab}');
		const thinking = page.getByRole('combobox', { name: 'Thinking' });

		await expect.element(thinking).toHaveFocus();
		await thinking.selectOptions('high');
		expect(save).toHaveBeenCalledWith(ReasoningEffort.HIGH);
	});

	it.each([1280, 360])(
		'keeps document depth and Thinking independent at width %s',
		async (width) => {
			await page.viewport(width, 900);
			vi.spyOn(serverStore, 'supportsSearchSource').mockImplementation(
				(source) => source === 'documents'
			);
			vi.spyOn(conversationsStore.preferences, 'canSearch').mockReturnValue(true);
			vi.mocked(modelsStore.props.checkModelSupportsThinking).mockReturnValue(true);
			const screen = render(PicoComposerHarness);
			const picker = screen.getByRole('button', { name: 'Model for the next response' });
			const before = conversationsStore.preferences.getReasoningEffort();

			await expect.element(picker).toHaveTextContent('Auto');
			await picker.click();
			await expect.element(page.getByRole('combobox', { name: 'Thinking' })).toBeVisible();
			const modes = page.getByRole('group', { name: 'Document search' });

			await expect
				.element(modes.getByRole('button', { name: 'Auto' }))
				.toHaveAttribute('aria-pressed', 'true');
			await modes.getByRole('button', { name: 'Thorough' }).click();
			await expect.element(picker).toHaveTextContent('Thorough search');
			for (const element of [picker.element(), modes.element()]) {
				const bounds = element.getBoundingClientRect();

				expect(bounds.left).toBeGreaterThanOrEqual(0);
				expect(bounds.right).toBeLessThanOrEqual(width);
				expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
			}
			expect(conversationsStore.preferences.getSearchDepth()).toBe('thorough');
			expect(conversationsStore.preferences.getReasoningEffort()).toBe(before);
			expect(modelsStore.selectedModelName).toBe(MODEL);
			await modes.getByRole('button', { name: 'Quick' }).click();
			await expect.element(picker).toHaveTextContent('Quick');
		}
	);

	it.each([
		{ documents: true, label: 'Search', web: true },
		{ documents: false, label: 'Web search', web: true },
		{ documents: true, label: 'Document search', web: false }
	])('shows one $label selector for permitted sources', async ({ documents, label, web }) => {
		vi.spyOn(serverStore, 'supportsSearchSource').mockReturnValue(true);
		vi.spyOn(conversationsStore.preferences, 'canSearch').mockImplementation((source) =>
			source === 'documents' ? documents : web
		);
		const screen = render(PicoComposerHarness);

		await screen.getByRole('button', { name: 'Model for the next response' }).click();
		const group = page.getByRole('group', { exact: true, name: label });

		await expect.element(group).toBeVisible();
		expect(
			Array.from(group.element().querySelectorAll('button'), (button) => button.textContent?.trim())
		).toEqual(['Auto', 'Quick', 'Thorough']);
		await group.getByRole('button', { name: 'Quick' }).click();
		expect(conversationsStore.preferences.getSearchDepth()).toBe('quick');
	});

	it('keeps search available without model selection and reports save failures', async () => {
		serverStore.role = ServerRole.MODEL;
		vi.spyOn(serverStore, 'supportsSearchSource').mockImplementation(
			(source) => source === 'documents'
		);
		vi.spyOn(conversationsStore.preferences, 'canSearch').mockReturnValue(true);
		vi.spyOn(conversationsStore.preferences, 'setSearchDepth').mockRejectedValue(
			new Error('Storage unavailable')
		);
		const warning = vi.spyOn(toast, 'error').mockReturnValue('warning');
		const screen = render(PicoComposerHarness);

		await screen.getByRole('button', { name: 'Response settings' }).click();
		await page.getByRole('button', { name: 'Quick' }).click();
		await expect.poll(() => warning.mock.calls.length).toBe(1);
		await expect
			.element(page.getByRole('button', { name: 'Auto' }))
			.toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByPlaceholder('Search models...')).not.toBeInTheDocument();
	});

	it('keeps Thinking available for a fixed model with document search disabled', async () => {
		serverStore.role = ServerRole.MODEL;
		vi.spyOn(modelsStore.props, 'supportsThinking', 'get').mockReturnValue(true);
		vi.spyOn(serverStore, 'supportsSearchSource').mockImplementation(
			(source) => source === 'documents'
		);
		vi.spyOn(conversationsStore.preferences, 'canSearch').mockReturnValue(false);
		const screen = render(PicoComposerHarness);

		await screen.getByRole('button', { name: 'Response settings' }).click();
		await expect.element(page.getByRole('combobox', { name: 'Thinking' })).toBeVisible();
		await expect
			.element(page.getByRole('group', { name: 'Document search' }))
			.not.toBeInTheDocument();
	});

	it('fetches reasoning metadata in effects and refreshes it when the selected model changes', async () => {
		vi.mocked(modelsStore.props.checkModelSupportsThinking).mockRestore();
		vi.mocked(modelsStore.props.getModelProps).mockRestore();
		const first = 'effect/first:Q4_K_M';
		const second = 'effect/second:Q4_K_M';

		modelsStore.models = [option(first), option(second)];
		modelsStore.routerModels = [listing(first), listing(second)];
		modelsStore.selectedModelId = first;
		modelsStore.selectedModelName = first;
		const fetchProps = vi.spyOn(PropsService, 'fetchForModel').mockImplementation(
			async (id) =>
				({
					chat_template: id === first ? '{% if enable_thinking %}Think{% endif %}' : '',
					chat_template_caps: { reasoning_effort_levels: id === first ? ['low', 'high'] : [] },
					default_generation_settings: { n_ctx: 1000 }
				}) as ApiLlamaCppServerProps
		);
		const screen = render(PicoComposerHarness);

		await screen.getByRole('button', { name: 'Model for the next response' }).click();
		await expect.element(page.getByRole('combobox', { name: 'Thinking' })).toBeVisible();
		expect(fetchProps.mock.calls.filter(([id]) => id === first)).toHaveLength(1);

		modelsStore.selectedModelId = second;
		modelsStore.selectedModelName = second;
		await expect.poll(() => fetchProps.mock.calls.filter(([id]) => id === second).length).toBe(1);
		await expect.element(page.getByRole('combobox', { name: 'Thinking' })).not.toBeInTheDocument();
	});

	it('shows the unique raw identifier only when friendly model names collide', async () => {
		const otherQuant = 'example/alpha-8b:Q8_0';

		modelsStore.models = [option(MODEL), option(otherQuant)];
		modelsStore.routerModels = [listing(MODEL), listing(otherQuant)];
		const screen = render(PicoComposerHarness);

		await screen.getByRole('button', { name: 'Model for the next response' }).click();
		await expect
			.element(
				page
					.getByRole('option', { name: /example\/alpha-8b:Q4_K_M/ })
					.getByText(MODEL, { exact: true })
			)
			.toBeVisible();
		await expect
			.element(
				page
					.getByRole('option', { name: /example\/alpha-8b:Q8_0/ })
					.getByText(otherQuant, { exact: true })
			)
			.toBeVisible();
	});

	it('distinguishes cleaned MLX precision names and selects each raw identifier', async () => {
		const first = 'mlx-community/Model-4bit';
		const second = 'mlx-community/Model-8bit';

		modelsStore.models = [option(first), option(second)];
		modelsStore.routerModels = [listing(first), listing(second)];
		modelsStore.selectedModelId = first;
		modelsStore.selectedModelName = first;
		const screen = render(PicoComposerHarness);
		const picker = screen.getByRole('button', { name: 'Model for the next response' });

		await picker.click();
		const secondRow = page.getByRole('option', { name: /mlx-community\/Model-8bit/ });

		await expect.element(secondRow.getByText(second, { exact: true })).toBeVisible();
		await secondRow.click();
		expect(modelsStore.selectedModelName).toBe(second);
		await expect.element(picker).not.toHaveTextContent(/mlx-community|8bit|4bit/);
		await picker.click();
		const firstRow = page.getByRole('option', { name: /mlx-community\/Model-4bit/ });

		await expect.element(firstRow.getByText(first, { exact: true })).toBeVisible();
		await firstRow.click();
		expect(modelsStore.selectedModelName).toBe(first);
	});

	it('keeps distinct meaningful model variants free of raw collision details', async () => {
		const instruct = 'Qwen/Qwen3-30B-A3B-Instruct-2507:Q4_K_M';
		const thinking = 'Qwen/Qwen3-30B-A3B-Thinking-2507:Q8_0';

		modelsStore.models = [option(instruct), option(thinking)];
		modelsStore.routerModels = [listing(instruct), listing(thinking)];
		const screen = render(PicoComposerHarness);

		await screen.getByRole('button', { name: 'Model for the next response' }).click();
		for (const variant of ['Instruct', 'Thinking']) {
			const row = page.getByRole('option', { name: new RegExp(`Qwen3 ${variant} 2507`) });

			await expect.element(row).toBeVisible();
			await expect.element(row).not.toHaveTextContent(/Qwen\/|Q4_K_M|Q8_0/);
		}
	});

	it.each([
		{ label: 'Inkling 3.1', model: 'mlx-community/Inkling-3.1-24B-8bit' },
		{ label: 'Gemma 4 it', model: '/models/Gemma-4-12B-it-Q4_K_M.gguf' },
		{ label: 'Qwen3 Instruct 2507', model: 'Qwen/Qwen3-30B-A3B-Instruct-2507:Q4_K_M' },
		{ label: 'Inkling v2', model: 'example/Inkling-v2-MLX-4bit' },
		{ label: 'Model 3.2.1', model: 'example/Model-3.2.1-8B-F16' },
		{ aliases: ['Inkling Pro 2'], label: 'Inkling Pro 2', model: 'example/noisy-alias-model:Q8_0' }
	])(
		'uses the readable label $label while selecting the raw model ID',
		async ({ aliases, label, model }) => {
			const previousShowRaw = settingsStore.config.showRawModelNames;

			settingsStore.config.showRawModelNames = true;
			modelsStore.models = [option(MODEL), { ...option(model), aliases }];
			modelsStore.routerModels = [listing(MODEL), listing(model)];
			try {
				const screen = render(PicoComposerHarness);
				const picker = screen.getByRole('button', { name: 'Model for the next response' });

				await picker.click();
				const row = page.getByRole('option', { name: new RegExp(label.replaceAll('.', '\\.')) });

				await expect.element(row).toBeVisible();
				await expect
					.element(row)
					.not.toHaveTextContent(/mlx-community|Q4_K_M|Q8_0|F16|8bit|4bit|GGUF/i);
				await row.click();

				expect(modelsStore.selectedModelName).toBe(model);
				await expect.element(picker).toHaveTextContent(label);
				await expect.element(picker).not.toHaveTextContent(/Q4_K_M|Q8_0|F16|8bit|4bit|GGUF/i);
			} finally {
				settingsStore.config.showRawModelNames = previousShowRaw;
			}
		}
	);

	it('uses the displayed loaded-first model order for keyboard selection', async () => {
		modelsStore.models = [option(OTHER_MODEL), option(MODEL)];
		modelsStore.routerModels = [listing(OTHER_MODEL, ServerModelStatus.UNLOADED), listing(MODEL)];
		modelsStore.selectedModelId = OTHER_MODEL;
		modelsStore.selectedModelName = OTHER_MODEL;
		const screen = render(PicoComposerHarness);

		await screen.getByRole('button', { name: 'Model for the next response' }).click();
		await expect.element(page.getByText('Loaded models', { exact: true })).toBeVisible();
		await expect
			.poll(() => document.activeElement?.getAttribute('placeholder'))
			.toBe('Search models...');
		await userEvent.keyboard('{ArrowDown}{Enter}');

		await expect.poll(() => modelsStore.selectedModelName).toBe(MODEL);
	});

	it('skips a collapsed loaded section when selecting from the search keyboard', async () => {
		modelsStore.models = [option(MODEL), option(OTHER_MODEL)];
		modelsStore.routerModels = [listing(MODEL), listing(OTHER_MODEL, ServerModelStatus.UNLOADED)];
		vi.mocked(modelsStore.isGroupOpen).mockImplementation(
			(id, fallback) => id !== 'loaded' && fallback
		);
		vi.spyOn(modelsStore.status, 'load').mockResolvedValue();
		const screen = render(PicoComposerHarness);

		await screen.getByRole('button', { name: 'Model for the next response' }).click();
		await expect.element(page.getByRole('option', { name: /alpha/i })).not.toBeInTheDocument();
		await page.getByPlaceholder('Search models...').click();
		await userEvent.keyboard('{ArrowDown}{Enter}');

		await expect.poll(() => modelsStore.selectedModelName).toBe(OTHER_MODEL);
	});

	it('follows the rendered family order rather than the original model array', async () => {
		const first = 'example/Alpha-1-8B:Q4_K_M';
		const secondFamily = 'example/Beta-1-8B:Q4_K_M';
		const nextInFamily = 'example/Alpha-2-8B:Q4_K_M';
		const previousGrouping = settingsStore.config.groupModelsByFamily;

		settingsStore.config.groupModelsByFamily = true;
		modelsStore.models = [option(first), option(secondFamily), option(nextInFamily)];
		modelsStore.routerModels = [first, secondFamily, nextInFamily].map((id) =>
			listing(id, ServerModelStatus.UNLOADED)
		);
		modelsStore.selectedModelId = first;
		modelsStore.selectedModelName = first;
		vi.spyOn(modelsStore.status, 'load').mockResolvedValue();
		try {
			const screen = render(PicoComposerHarness);

			await screen.getByRole('button', { name: 'Model for the next response' }).click();
			await expect.element(page.getByRole('option', { name: /Alpha 2/ })).toBeVisible();
			await page.getByPlaceholder('Search models...').click();
			await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');

			await expect.poll(() => modelsStore.selectedModelName).toBe(nextInFamily);
		} finally {
			settingsStore.config.groupModelsByFamily = previousGrouping;
		}
	});

	it('opens the composer picker when validation finds no selected model', async () => {
		modelsStore.clearSelection();
		const screen = render(PicoComposerHarness);

		await tick();

		expect(screen.component.validateModel()).toBe(false);
		await expect.element(page.getByPlaceholder('Search models...')).toBeVisible();
		expect(
			screen.container.querySelectorAll('[aria-label="Model for the next response"]')
		).toHaveLength(1);
	});

	it('preserves /model dispatch through the sole composer picker', async () => {
		const screen = render(PicoComposerHarness);
		const textarea = screen.container.querySelector('textarea');

		if (!textarea) throw new Error('Composer textarea is missing');

		await userEvent.click(textarea);
		await userEvent.keyboard('/model');
		await userEvent.keyboard('{Enter}');

		await expect.element(page.getByPlaceholder('Search models...')).toBeVisible();
	});

	it('selects an already loading model without starting a second load or exposing admin row controls', async () => {
		modelsStore.routerModels = [listing(MODEL), listing(OTHER_MODEL, ServerModelStatus.LOADING)];
		const load = vi.spyOn(modelsStore.status, 'load').mockResolvedValue();
		const screen = render(PicoComposerHarness);

		await screen.getByRole('button', { name: 'Model for the next response' }).click();
		await expect.element(page.getByRole('menuitem', { name: 'Manage models' })).toBeVisible();
		const optionRows = [...document.querySelectorAll('[role="option"]')];

		expect(optionRows).toHaveLength(2);
		expect(optionRows.every((optionRow) => !optionRow.querySelector('button'))).toBe(true);
		const row = page.getByRole('option', { name: /beta/i });

		await row.click();

		expect(modelsStore.selectedModelName).toBe(OTHER_MODEL);
		expect(load).not.toHaveBeenCalled();
	});

	it('can continue an old chat with a replacement model while preserving previous response provenance', async () => {
		const oldModel = 'removed/old-model';

		conversationsStore.activeConversation = {
			currNode: 'composer-assistant',
			id: CONVERSATION,
			lastModified: 1,
			name: 'Old conversation'
		};
		conversationsStore.activeMessages = [{ ...assistant(200), model: oldModel }];
		const screen = render(PicoComposerHarness);

		await tick();
		screen.component.setValue('Continue');
		await tick();

		await expect.element(screen.getByRole('button', { exact: true, name: 'Send' })).toBeDisabled();
		await screen.getByRole('button', { name: 'Model for the next response' }).click();
		await page.getByRole('option', { name: /beta/i }).click();

		await expect.poll(() => modelsStore.selectedModelName).toBe(OTHER_MODEL);
		expect(modelsStore.activeModelId).toBe(OTHER_MODEL);
		await expect.element(screen.getByRole('button', { exact: true, name: 'Send' })).toBeEnabled();
		expect(screen.component.validateModel()).toBe(true);
		expect(conversationsStore.activeMessages[0].model).toBe(oldModel);
	});

	it('retains the future model when an edited branch exposes an older response model', async () => {
		const futureModel = 'example/gamma-8b:Q4_K_M';
		const first = assistant(100);
		const second = { ...assistant(200), id: 'second-assistant', model: OTHER_MODEL };

		modelsStore.models = [option(MODEL), option(OTHER_MODEL), option(futureModel)];
		modelsStore.routerModels = [listing(MODEL), listing(OTHER_MODEL), listing(futureModel)];
		conversationsStore.activeConversation = {
			currNode: second.id,
			id: CONVERSATION,
			lastModified: 1,
			name: 'Mixed models'
		};
		conversationsStore.activeMessages = [first, second];
		const screen = render(PicoComposerHarness);

		await expect.poll(() => modelsStore.selectedModelName).toBe(OTHER_MODEL);
		await screen.getByRole('button', { name: 'Model for the next response' }).click();
		await page.getByRole('option', { name: /gamma/i }).click();
		await expect.poll(() => modelsStore.selectedModelName).toBe(futureModel);

		conversationsStore.activeMessages = [
			first,
			{
				...first,
				content: 'Edited prompt',
				id: 'edited-user',
				model: undefined,
				role: MessageRole.USER,
				timings: undefined
			}
		];
		await tick();

		expect(modelsStore.activeModelId).toBe(futureModel);
		expect(modelsStore.selectedModelName).toBe(futureModel);
		expect(first.model).toBe(MODEL);
		expect(second.model).toBe(OTHER_MODEL);

		conversationsStore.activeConversation = {
			currNode: first.id,
			id: 'another-conversation',
			lastModified: 2,
			name: 'Another chat'
		};
		conversationsStore.activeMessages = [first];
		await expect.poll(() => modelsStore.selectedModelName).toBe(MODEL);
	});

	it('exposes every saved instruction in Advanced and edits the chosen existing node', async () => {
		const first = {
			...assistant(0),
			content: 'First saved instruction',
			id: 'instruction-first',
			model: undefined,
			role: MessageRole.SYSTEM
		};
		const later = { ...first, content: 'Later imported instruction', id: 'instruction-later' };
		const response = assistant(100);
		const original = [first, response, later];

		conversationsStore.activeConversation = {
			currNode: later.id,
			id: CONVERSATION,
			lastModified: 1,
			name: 'Imported chat'
		};
		conversationsStore.activeMessages = original;
		const screen = render(PicoComposerHarness);

		await screen.getByRole('button', { name: 'Chat options' }).click();
		await page.getByRole('menuitem', { name: 'Conversation details' }).click();
		await page.getByText('Advanced', { exact: true }).click();
		await expect.element(page.getByText(first.content, { exact: true })).toBeVisible();
		await expect.element(page.getByText(later.content, { exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Edit instruction 2' }).click();

		await expect.poll(() => chatStore.pendingEditMessageId).toBe(later.id);
		expect(conversationsStore.activeMessages.map(({ id }) => id)).toEqual(
			original.map(({ id }) => id)
		);
		expect(conversationsStore.activeMessages.map(({ content }) => content)).toEqual(
			original.map(({ content }) => content)
		);
	});

	it('keeps context details on demand and reveals a warning near the context limit', async () => {
		conversationsStore.activeConversation = {
			currNode: 'composer-assistant',
			id: CONVERSATION,
			lastModified: 1,
			name: 'Context test'
		};
		conversationsStore.activeMessages = [assistant(200)];
		const screen = render(PicoComposerHarness);

		expect(screen.container.textContent).not.toContain('This chat is getting long.');
		expect(screen.container.textContent).not.toContain('Context usage');

		conversationsStore.activeMessages = [assistant(800)];
		await expect.element(screen.getByText('This chat is getting long.')).toBeVisible();
		await screen.getByRole('button', { name: 'View details' }).click();
		await expect.element(page.getByRole('dialog')).toBeVisible();
		await expect.element(page.getByText('820 of 1,000 tokens (82%)')).toBeVisible();
	});

	it('opens the existing Instructions flow from chat options', async () => {
		const onInstructions = vi.fn();
		const screen = render(PicoComposerHarness, { onInstructions });

		await screen.getByRole('button', { name: 'Chat options' }).click();
		await page.getByRole('menuitem', { name: 'Instructions' }).click();

		expect(onInstructions).toHaveBeenCalledOnce();
	});
});
