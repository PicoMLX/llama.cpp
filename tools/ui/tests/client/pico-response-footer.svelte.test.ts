import '../../src/app.css';
import {
	fileCitation,
	picoExtensions,
	searchResult,
	urlCitation,
	webResult
} from '../fixtures/pico-search';
import PicoMessageFooterHarness from './components/PicoMessageFooterHarness.svelte';
import PicoResponseDetails from '$lib/components/app/chat/ChatMessages/PicoResponseDetails.svelte';
import { IS_PICO_BUILD } from '$lib/constants/app.constants';
import { MessageRole, MessageType, ServerModelStatus, ServerRole } from '$lib/enums';
import type { UseProcessingStateReturn } from '$lib/hooks/use-processing-state.svelte';
import { ModelsService } from '$lib/services/models.service';
import {
	agenticStore,
	chatStore,
	conversationsStore,
	modelsStore,
	serverStore,
	settingsStore
} from '$lib/stores';
import type { ApiLlamaCppServerProps, ChatMessageActions, DatabaseMessage } from '$lib/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const timings = { predicted_ms: 2000, predicted_n: 80, prompt_ms: 500, prompt_n: 600 };
const processingState: UseProcessingStateReturn = {
	getLiveGenerationStats: () => null,
	getLiveProcessingStats: () => null,
	getProcessingDetails: () => [],
	getProcessingMessage: () => '',
	getPromptProgressText: () => null,
	getTechnicalDetails: () => [],
	processingState: null,
	shouldShowDetails: () => false,
	startMonitoring: () => {},
	stopMonitoring: () => {}
};

function message(role = MessageRole.ASSISTANT): DatabaseMessage {
	return {
		children: [],
		content: 'A short message.',
		convId: 'footer-conversation',
		id: role,
		model: role === MessageRole.ASSISTANT ? 'example/model-q4' : undefined,
		parent: null,
		role,
		timestamp: 123,
		timings: role === MessageRole.ASSISTANT ? timings : undefined,
		type: MessageType.TEXT
	};
}

function actions(): ChatMessageActions {
	return {
		continueAssistantMessage: vi.fn(),
		copy: vi.fn(),
		delete: vi.fn(),
		editUserMessagePreserveResponses: vi.fn(),
		editWithBranching: vi.fn(),
		editWithReplacement: vi.fn(),
		forkConversation: vi.fn(),
		navigateToSibling: vi.fn(),
		regenerateCompaction: vi.fn(),
		regenerateWithBranching: vi.fn()
	};
}

beforeEach(() => {
	settingsStore.updateMultipleConfig({ showMessageStats: true, showRawOutputSwitch: false });
});

afterEach(async () => {
	chatStore.cleanupStreaming('footer-conversation');
	chatStore.activity.applyRemoteSnapshot([]);
	chatStore.activity.endCompacting('footer-conversation');
	chatStore.processing.setActiveConversation(null);
	conversationsStore.activeConversation = null;
	conversationsStore.activeMessages = [];
	modelsStore.models = [];
	modelsStore.routerModels = [];
	modelsStore.clearSelection();
	serverStore.role = null;
	serverStore.props = null;
	vi.restoreAllMocks();
	await page.viewport(1280, 900);
});

describe.runIf(IS_PICO_BUILD)('Pico response footer', () => {
	it('opens the style editor from the assistant menu without copying the message', async () => {
		const assistant = message();

		activate(assistant);
		const screen = render(PicoMessageFooterHarness, { chatActions: actions(), message: assistant });

		await screen.getByRole('button', { name: 'More message actions' }).click();
		await page.getByRole('menuitem', { name: 'Keep an answer style…' }).click();
		const dialog = page.getByRole('dialog', { name: 'Keep an answer style' });

		await expect.element(dialog).toBeVisible();
		const pattern = (dialog.getByRole('textbox').element() as HTMLTextAreaElement).value;

		expect(pattern).toContain('Lead with a recommendation');
		expect(pattern).not.toContain(assistant.content);
		await expect.element(dialog).not.toHaveTextContent(assistant.content);
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		await expect.element(dialog).not.toBeInTheDocument();
	});

	function activate(assistant: DatabaseMessage) {
		conversationsStore.activeConversation = {
			currNode: assistant.id,
			id: assistant.convId,
			lastModified: 123,
			name: 'Footer test'
		};
		conversationsStore.activeMessages = [assistant];
		chatStore.processing.setActiveConversation(assistant.convId);
	}

	it('shows Processing only before decoding and restores response actions after completion', async () => {
		const assistant = { ...message(), content: '', timings: undefined };

		activate(assistant);
		chatStore.setChatLoading(assistant.convId, true);
		const screen = render(PicoMessageFooterHarness, {
			chatActions: actions(),
			isLastAssistantMessage: true,
			message: assistant
		});

		await expect.element(screen.getByText('Processing...', { exact: true })).toBeVisible();
		expect(screen.container.querySelector('.pico-message-actions')).toBeNull();
		expect(screen.container.querySelector('[aria-label="Response details"]')).toBeNull();
		chatStore.setChatStreaming(assistant.convId, '', assistant.id);
		await screen.rerender({
			message: { ...assistant, reasoningContent: 'Consider the question.' }
		});
		await expect.element(screen.getByText('Thinking', { exact: true })).toBeVisible();
		expect(screen.container.textContent).not.toContain('Processing');
		expect(screen.container.querySelector('.pico-message-actions')).toBeNull();
		await screen.rerender({
			message: {
				...assistant,
				content: 'The answer is streaming.',
				reasoningContent: 'Consider it.'
			}
		});
		await expect
			.element(screen.getByText('The answer is streaming.', { exact: true }))
			.toBeVisible();
		expect(screen.container.textContent).not.toContain('Processing');
		expect(screen.container.querySelector('.pico-message-actions')).toBeNull();
		chatStore.cleanupStreaming(assistant.convId);
		await expect.element(screen.getByRole('button', { exact: true, name: 'Copy' })).toBeVisible();
		await expect.element(screen.getByRole('button', { exact: true, name: 'Retry' })).toBeVisible();
		await expect
			.element(screen.getByRole('button', { name: 'More message actions' }))
			.toBeVisible();
	});

	it.each(['content', 'reasoningContent'] as const)(
		'hides Processing at the first whitespace %s token despite retained prompt progress',
		async (field) => {
			const assistant = { ...message(), content: '', timings: undefined };

			activate(assistant);
			chatStore.processing.restoreFromMessages([message()], assistant.convId);
			chatStore.setChatLoading(assistant.convId, true);
			const screen = render(PicoMessageFooterHarness, {
				chatActions: actions(),
				isLastAssistantMessage: true,
				message: assistant
			});

			await expect.element(screen.getByText('Processing...', { exact: true })).toBeVisible();
			chatStore.processing.applyStreamTimings(
				undefined,
				{ cache: 0, processed: 50, time_ms: 100, total: 100 },
				assistant.convId
			);
			await expect.element(screen.getByText('Processing 50%', { exact: true })).toBeVisible();
			await screen.rerender({ message: { ...assistant, [field]: ' ' } });
			await expect.poll(() => screen.container.textContent).not.toContain('Processing');
			expect(screen.container.querySelector('.pico-message-actions')).toBeNull();
		}
	);

	it('keeps a completed response actionable while a new question prepares its placeholder', async () => {
		const assistant = message();

		activate(assistant);
		conversationsStore.activeMessages = [assistant, message(MessageRole.USER)];
		chatStore.setChatLoading(assistant.convId, true);
		const screen = render(PicoMessageFooterHarness, {
			chatActions: actions(),
			isLastAssistantMessage: true,
			message: assistant
		});

		await expect.element(screen.getByRole('button', { exact: true, name: 'Copy' })).toBeVisible();
	});

	it('hides the grouped root actions while a later tool turn streams', async () => {
		const assistant = message();
		const nextTurn = { ...assistant, content: 'Finishing the answer.', id: 'next-turn' };

		activate(assistant);
		conversationsStore.activeMessages = [assistant, nextTurn];
		chatStore.setChatStreaming(assistant.convId, nextTurn.content, nextTurn.id);
		const screen = render(PicoMessageFooterHarness, {
			chatActions: actions(),
			isLastAssistantMessage: true,
			message: assistant,
			toolMessages: [nextTurn]
		});

		await expect.element(screen.getByText(nextTurn.content, { exact: true })).toBeVisible();
		expect(screen.container.querySelector('.pico-message-actions')).toBeNull();
		expect(screen.container.textContent).not.toContain('Processing');
		chatStore.cleanupStreaming(assistant.convId);
		await expect.element(screen.getByRole('button', { exact: true, name: 'Copy' })).toBeVisible();
	});

	it('waits for a remote response to finish and leaves older response actions available', async () => {
		const assistant = message();

		activate(assistant);
		chatStore.activity.applyRemoteSnapshot([assistant.convId]);
		const screen = render(PicoMessageFooterHarness, {
			chatActions: actions(),
			isLastAssistantMessage: true,
			message: assistant
		});

		await expect.poll(() => screen.container.querySelector('.pico-message-actions')).toBeNull();
		await screen.rerender({ isLastAssistantMessage: false });
		await expect.element(screen.getByRole('button', { exact: true, name: 'Copy' })).toBeVisible();
		await screen.rerender({ isLastAssistantMessage: true });
		await expect.poll(() => screen.container.querySelector('.pico-message-actions')).toBeNull();
		chatStore.activity.applyRemoteSnapshot([]);
		await expect.element(screen.getByRole('button', { exact: true, name: 'Copy' })).toBeVisible();
	});

	it('hides actions on an older response when Continue targets that response', async () => {
		const assistant = message();

		activate(assistant);
		conversationsStore.activeMessages = [assistant, { ...assistant, id: 'newer-response' }];
		chatStore.setChatStreaming(assistant.convId, assistant.content, assistant.id);
		const screen = render(PicoMessageFooterHarness, {
			chatActions: actions(),
			isLastAssistantMessage: false,
			message: assistant
		});

		expect(screen.container.querySelector('.pico-message-actions')).toBeNull();
		chatStore.cleanupStreaming(assistant.convId);
		await expect.element(screen.getByRole('button', { exact: true, name: 'Copy' })).toBeVisible();
	});

	it('hides response details while an untimestamped response streams', async () => {
		const assistant = { ...message(), timestamp: 0 };

		activate(assistant);
		chatStore.setChatLoading(assistant.convId, true);
		const screen = render(PicoMessageFooterHarness, {
			chatActions: actions(),
			isLastAssistantMessage: true,
			message: assistant
		});

		expect(screen.container.querySelector('[aria-label="Response details"]')).toBeNull();
		chatStore.cleanupStreaming(assistant.convId);
		await expect.element(screen.getByRole('button', { name: 'Response details' })).toBeVisible();
	});

	it('keeps prefill off user messages and exposes only the primary user actions', async () => {
		const screen = render(PicoMessageFooterHarness, {
			chatActions: actions(),
			message: message(MessageRole.USER),
			nextAssistantMessage: message()
		});

		await expect.element(screen.getByRole('button', { exact: true, name: 'Edit' })).toBeVisible();
		await expect.element(screen.getByRole('button', { exact: true, name: 'Copy' })).toBeVisible();
		await expect
			.element(screen.getByRole('button', { name: 'More message actions' }))
			.toBeVisible();
		expect(screen.container.textContent).not.toContain('tokens/s');
		expect(screen.container.querySelector('[aria-label="Response details"]')).toBeNull();
		expect(screen.container.querySelector('[aria-label="Delete"]')).toBeNull();
	});

	it('groups both speeds with the response and keeps provenance inert', async () => {
		const chatActions = actions();
		const screen = render(PicoMessageFooterHarness, { chatActions, message: message() });

		await expect.element(screen.getByRole('button', { exact: true, name: 'Copy' })).toBeVisible();
		await expect.element(screen.getByRole('button', { exact: true, name: 'Retry' })).toBeVisible();
		expect(screen.container.textContent).toContain('Prefill 1,200 tok/s');
		expect(screen.container.textContent).toContain('Decode 40 tok/s');
		await screen.getByRole('button', { name: 'Response details' }).click();
		await expect.element(page.getByText('example/model-q4', { exact: true })).toBeVisible();
		expect(chatActions.regenerateWithBranching).not.toHaveBeenCalled();
	});

	it.each(['provider_limit', 'request_budget'])(
		'reports a limited thorough web search without exposing %s or offering another retry',
		async (limit) => {
			const picoSearch = webResult();

			picoSearch.requested_depth = 'thorough';
			picoSearch.results.web!.limited_by = limit;
			const assistant = { ...message(), picoSearch };

			activate(assistant);
			const screen = render(PicoMessageFooterHarness, {
				chatActions: actions(),
				message: assistant
			});

			await expect.element(screen.getByText('Thorough web search was limited.')).toBeVisible();
			expect(screen.container.textContent).not.toContain(limit);
			await expect
				.element(screen.getByRole('button', { name: 'Search deeper' }))
				.not.toBeInTheDocument();
		}
	);

	it.each(['quick', 'auto'] as const)(
		'offers %s web retry only without private context',
		async (requested_depth) => {
			const user = message(MessageRole.USER);
			const assistant = {
				...message(),
				annotations: [urlCitation],
				parent: user.id,
				picoSearch: { ...webResult(), requested_depth }
			};

			activate(assistant);
			conversationsStore.activeMessages = [user, assistant];
			serverStore.props = {
				pico_extensions: { search: { ...picoExtensions.search, sources: ['web'] } },
				server_name: 'Pico'
			} as ApiLlamaCppServerProps;
			vi.spyOn(conversationsStore.preferences, 'canSearch').mockImplementation(
				(source) => source === 'web'
			);
			const screen = render(PicoMessageFooterHarness, {
				chatActions: actions(),
				message: assistant
			});
			const deeper = screen.getByRole('button', { name: 'Search deeper' });

			await expect.element(deeper).toBeVisible();
			conversationsStore.activeMessages.unshift({
				...message(),
				id: 'earlier',
				picoSearch: searchResult()
			});
			await expect.element(deeper).not.toBeInTheDocument();
		}
	);

	it('shows an editable public query only for live metadata and waits for an explicit choice', async () => {
		const assistant = { ...message(), content: 'Search the web for this?' };
		const confirmation = {
			depth: 'auto' as const,
			expires_at: Math.floor(Date.now() / 1000) + 600,
			id: crypto.randomUUID(),
			suggested_query: 'Eurostar bicycle policy'
		};

		activate(assistant);
		serverStore.props = {
			pico_extensions: { search: { ...picoExtensions.search, sources: ['documents', 'web'] } },
			server_name: 'Pico'
		} as ApiLlamaCppServerProps;
		vi.spyOn(conversationsStore.preferences, 'canSearch').mockReturnValue(true);
		const choose = vi.fn();
		const screen = render(PicoMessageFooterHarness, {
			chatActions: { ...actions(), confirmSearch: choose },
			isLastAssistantMessage: true,
			message: assistant
		});
		const submit = screen.getByRole('button', { name: 'Search and continue' });

		await expect.element(submit).not.toBeInTheDocument();

		vi.spyOn(chatStore, 'getSearchConfirmation').mockReturnValue({
			answer: assistant.content,
			confirmation,
			messageId: assistant.id,
			question: 'My question'
		});
		await screen.rerender({ message: { ...assistant } });

		const field = screen.getByRole('textbox', { name: 'Search the web for this?' });

		await expect.element(field).toHaveValue(confirmation.suggested_query);
		await field.fill('a\u200Bb');
		await expect.element(submit).toBeDisabled();
		await field.fill('   ');
		await expect.element(submit).toBeDisabled();
		await field.fill('  Eurostar luggage rules  ');
		expect(choose).not.toHaveBeenCalled();
		await submit.click();
		expect(choose).toHaveBeenCalledExactlyOnceWith(assistant, {
			action: 'search',
			id: confirmation.id,
			query: 'Eurostar luggage rules'
		});
		await field.fill('Private label');
		await screen.getByRole('button', { name: 'Documents only' }).click();
		expect(choose).toHaveBeenLastCalledWith(assistant, {
			action: 'documents_only',
			id: confirmation.id
		});
		await screen.rerender({ isLastAssistantMessage: false });
		await expect.element(submit).not.toBeInTheDocument();
	});

	it('shows only cited documents and retries a completed quick answer once with thorough search', async () => {
		const chatActions = actions();
		const user = message(MessageRole.USER);
		const assistant = message();

		assistant.parent = user.id;
		assistant.annotations = [
			fileCitation,
			{ ...fileCitation, index: 8 },
			{ ...fileCitation, file_id: 'team', filename: 'Team agreement' }
		];
		assistant.picoSearch = searchResult();
		const details = assistant.picoSearch.results.documents!.citation_details;

		details.push({ ...details[0], annotation_index: 1 });
		activate(assistant);
		conversationsStore.activeMessages = [user, assistant];
		serverStore.props = {
			pico_extensions: picoExtensions,
			server_name: 'Pico'
		} as ApiLlamaCppServerProps;
		vi.spyOn(conversationsStore.preferences, 'canSearch').mockReturnValue(true);
		const screen = render(PicoMessageFooterHarness, { chatActions, message: assistant });
		const references = screen.getByRole('list', { name: 'Documents cited' });

		await expect.element(references).toHaveTextContent('Staff handbook.pdf · p. 3 · Hours');
		await expect.element(references).toHaveTextContent('(2 citations)');
		await expect.element(references).toHaveTextContent('Team agreement');
		expect(references.element().querySelectorAll('li')).toHaveLength(2);
		await screen.getByRole('button', { name: 'Search deeper' }).click();
		expect(chatActions.regenerateWithBranching).toHaveBeenCalledExactlyOnceWith(
			assistant,
			undefined,
			true
		);

		await screen.rerender({
			message: { ...assistant, picoSearch: searchResult('thorough') }
		});
		await expect.element(screen.getByText('Thorough search')).toBeVisible();
		expect(screen.container.textContent).not.toContain('Search deeper');
		await screen.rerender({
			message: {
				...assistant,
				annotations: undefined,
				content: 'Source [S1]',
				picoSearch: undefined
			}
		});
		expect(screen.container.textContent).not.toContain('Staff handbook');
		expect(screen.container.textContent).not.toContain('Search deeper');
	});

	it('links repeated exact handles after tool boundaries and keeps the source footer', async () => {
		const assistant = message();
		const prefix = 'Text 🍏 [W1] ';
		const suffix = '🍊 [W1][W128] [W1] `[W1]` [1]';
		const content = prefix + suffix;
		const url = 'https://example.org/a(b)?q=Hi&copy;=yes';

		assistant.content = content;
		assistant.toolCalls = JSON.stringify([
			{
				content_offset: prefix.length,
				id: 'list',
				server_label: 'pico',
				tools: [],
				type: 'mcp_list_tools'
			}
		]);
		assistant.annotations = [...suffix.matchAll(/\[W\d+\]/g)].map((match) => {
			const start = Array.from(prefix + suffix.slice(0, match.index)).length;

			return {
				...urlCitation,
				end_index: start + match[0].length,
				start_index: start,
				url: match[0] === '[W1]' ? url : urlCitation.url
			};
		});
		const screen = render(PicoMessageFooterHarness, { chatActions: actions(), message: assistant });

		await expect.element(screen.getByRole('link', { name: '[W128]' })).toBeVisible();
		const links = [...screen.container.querySelectorAll<HTMLAnchorElement>('.agentic-text a')];

		expect(links.map((link) => link.textContent)).toEqual(['[W1]', '[W128]', '[W1]']);
		expect(links.map((link) => link.href)).toEqual([url, urlCitation.url, url]);
		expect(links.every((link) => link.target === '_blank' && link.rel.includes('noreferrer'))).toBe(
			true
		);
		expect(
			screen.getByRole('list', { name: 'Sources cited' }).element().querySelectorAll('a')
		).toHaveLength(2);
		expect(assistant.content).toBe(content);
		await screen.rerender({ message: { ...assistant, annotations: [] } });
		await expect.element(screen.getByRole('link', { name: '[W128]' })).not.toBeInTheDocument();
	});

	it('renders canonical citations without extensions and drops unsafe links from saved chats', async () => {
		const assistant = message();

		assistant.annotations = [
			fileCitation,
			urlCitation,
			{ ...urlCitation, url: 'javascript:alert(1)' },
			{ ...urlCitation, url: 'https://someone@example.net/' }
		];
		const screen = render(PicoMessageFooterHarness, { chatActions: actions(), message: assistant });
		const references = screen.getByRole('list', { name: 'Sources cited' });

		await expect.element(references).toHaveTextContent('Staff handbook.pdf');
		const links = references.element().querySelectorAll('a');

		expect(links).toHaveLength(1);
		expect(links[0].href).toBe(urlCitation.url);
		expect(links[0].rel).toContain('noreferrer');
		expect(links[0].textContent).toContain('example.org');
		expect(screen.container.textContent).not.toContain('Search deeper');
	});

	it('keeps long references readable on mobile with search disabled', async () => {
		await page.viewport(360, 780);
		const assistant = message();
		const sources = Array.from({ length: 4 }, (_, index) => ({
			...fileCitation,
			file_id: 'S' + index,
			filename: 'Staff'.repeat(24) + index + '.pdf'
		}));

		assistant.annotations = sources;
		const screen = render(PicoMessageFooterHarness, { chatActions: actions(), message: assistant });

		await screen.getByRole('button', { name: 'Show 1 more' }).click();
		await expect.element(screen.getByText(sources[3].filename)).toBeVisible();
		expect(screen.container.textContent).not.toContain('Search deeper');
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
		await screen.getByRole('button', { name: 'Show fewer sources' }).click();
		expect(screen.container.textContent).not.toContain(sources[3].filename);
	});

	it('retries without a confirmation and retains version navigation', async () => {
		const chatActions = actions();
		const assistant = message();
		const screen = render(PicoMessageFooterHarness, {
			chatActions,
			message: assistant,
			siblingInfo: {
				currentIndex: 0,
				message: assistant,
				siblingIds: [assistant.id, 'version-2'],
				totalSiblings: 2
			}
		});

		await screen.getByRole('button', { exact: true, name: 'Retry' }).click();
		expect(chatActions.regenerateWithBranching).toHaveBeenCalledWith(assistant, undefined);
		await screen.getByRole('button', { name: 'Next version' }).click();
		expect(chatActions.navigateToSibling).toHaveBeenCalledWith('version-2');
	});

	it('reveals the combined speeds when the response receives keyboard focus', async () => {
		const screen = render(PicoMessageFooterHarness, { chatActions: actions(), message: message() });
		const copy = screen.container.querySelector<HTMLButtonElement>('[aria-label="Copy"]');
		const metrics = screen.container.querySelector('.pico-response-metrics');

		copy?.focus();

		expect(metrics).not.toBeNull();
		await expect.poll(() => metrics && getComputedStyle(metrics).opacity).toBe('1');
	});

	it('disables retry and alternate-model actions while a response is generating', async () => {
		const assistant = message();

		conversationsStore.activeConversation = {
			currNode: assistant.id,
			id: assistant.convId,
			lastModified: 123,
			name: 'Footer test'
		};
		serverStore.role = ServerRole.ROUTER;
		chatStore.setChatLoading(assistant.convId, true);
		const load = vi.spyOn(modelsStore.status, 'load').mockResolvedValue(undefined);
		const chatActions = actions();
		const screen = render(PicoMessageFooterHarness, { chatActions, message: assistant });

		await expect.element(screen.getByRole('button', { exact: true, name: 'Retry' })).toBeDisabled();
		await screen.getByRole('button', { name: 'More message actions' }).click();
		await expect
			.element(page.getByRole('menuitem', { name: 'Retry with another model...' }))
			.toHaveAttribute('aria-disabled', 'true');
		expect(load).not.toHaveBeenCalled();
		expect(chatActions.regenerateWithBranching).not.toHaveBeenCalled();
	});

	it('guards an already-open alternate-model picker when generation starts', async () => {
		const assistant = message();

		conversationsStore.activeConversation = {
			currNode: assistant.id,
			id: assistant.convId,
			lastModified: 123,
			name: 'Footer test'
		};
		conversationsStore.activeMessages = [assistant];
		serverStore.role = ServerRole.ROUTER;
		vi.spyOn(ModelsService, 'list').mockResolvedValue({
			data: [{ id: assistant.model }, { id: 'example/other' }]
		} as never);
		modelsStore.models = [assistant.model!, 'example/other'].map((id) => ({
			capabilities: [],
			id,
			model: id,
			name: id
		}));
		const load = vi.spyOn(modelsStore.status, 'load').mockResolvedValue(undefined);
		const chatActions = actions();
		const screen = render(PicoMessageFooterHarness, { chatActions, message: assistant });

		await screen.getByRole('button', { name: 'More message actions' }).click();
		await page.getByRole('menuitem', { name: 'Retry with another model...' }).click();
		await expect
			.element(page.getByRole('dialog', { name: 'Retry with another model' }))
			.toBeVisible();
		const pickerTrigger = page
			.getByRole('dialog', { name: 'Retry with another model' })
			.getByRole('button', { name: /model/i });

		await pickerTrigger.click();
		await expect.element(page.getByRole('option', { name: /other/ })).toBeVisible();

		chatStore.setChatLoading(assistant.convId, true);
		await expect.element(pickerTrigger).toBeDisabled();
		await page.getByRole('option', { name: /other/ }).click();
		expect(load).not.toHaveBeenCalled();
		expect(chatActions.regenerateWithBranching).not.toHaveBeenCalled();
	});

	it('retries with an unloaded Pico model without loading it or changing the server default', async () => {
		const assistant = message();
		const replacement = 'example/other';

		activate(assistant);
		serverStore.role = ServerRole.ROUTER;
		serverStore.props = {
			bos_token: '',
			build_info: 'Pico footer test',
			chat_template: '',
			default_generation_settings: {
				n_ctx: 4096
			} as ApiLlamaCppServerProps['default_generation_settings'],
			eos_token: '',
			modalities: { audio: false, video: false, vision: false },
			model_alias: assistant.model,
			model_path: assistant.model,
			role: ServerRole.ROUTER,
			server_name: 'Pico footer test',
			total_slots: 1
		} as ApiLlamaCppServerProps;
		modelsStore.models = [assistant.model!, replacement].map((model) => ({
			capabilities: [],
			id: model,
			model,
			name: model
		}));
		modelsStore.routerModels = modelsStore.models.map(({ model }) => ({
			created: 0,
			id: model,
			in_cache: true,
			object: 'model',
			owned_by: 'Pico footer test',
			path: `/models/${model}`,
			status: { value: ServerModelStatus.UNLOADED }
		}));
		vi.spyOn(modelsStore, 'fetch').mockResolvedValue();
		vi.spyOn(modelsStore.props, 'fetchModelProps').mockResolvedValue(serverStore.props);
		const load = vi.spyOn(modelsStore.status, 'load').mockResolvedValue();
		const chatActions = actions();
		const screen = render(PicoMessageFooterHarness, { chatActions, message: assistant });

		await screen.getByRole('button', { name: 'More message actions' }).click();
		await page.getByRole('menuitem', { name: 'Retry with another model...' }).click();
		const dialog = page.getByRole('dialog', { name: 'Retry with another model' });

		await expect.element(dialog).toBeVisible();
		await dialog.getByRole('button', { name: 'Model for the next response' }).click();
		await page.getByRole('option', { name: /other/ }).click();
		await expect
			.poll(() => vi.mocked(chatActions.regenerateWithBranching).mock.calls.length)
			.toBe(1);

		expect(chatActions.regenerateWithBranching).toHaveBeenCalledWith(assistant, replacement);
		expect(load).not.toHaveBeenCalled();
		expect(serverStore.props?.model_alias).toBe(assistant.model);
	});

	it('keeps right-click Retry disabled while generating and branches in one step', async () => {
		const assistant = message();

		conversationsStore.activeConversation = {
			currNode: assistant.id,
			id: assistant.convId,
			lastModified: 123,
			name: 'Footer test'
		};
		chatStore.setChatLoading(assistant.convId, true);
		const chatActions = actions();
		const screen = render(PicoMessageFooterHarness, {
			chatActions,
			isLastAssistantMessage: true,
			message: assistant
		});

		expect(screen.container.querySelector('.pico-message-actions')).toBeNull();
		await screen.getByText('A short message.', { exact: true }).click({ button: 'right' });
		await expect
			.element(page.getByRole('menuitem', { exact: true, name: 'Retry' }))
			.toHaveAttribute('aria-disabled', 'true');
		expect(chatActions.regenerateWithBranching).not.toHaveBeenCalled();
		await page.getByRole('menuitem', { name: 'Branch into new chat' }).click();
		await expect.poll(() => vi.mocked(chatActions.forkConversation).mock.calls.length).toBe(1);
		expect(chatActions.forkConversation).toHaveBeenCalledWith(assistant, {
			includeAttachments: true,
			name: 'Branch of Footer test'
		});
		expect(document.querySelector('[role="alertdialog"]')).toBeNull();
	});

	it('keeps descendant-aware deletion behind More and its existing confirmation', async () => {
		vi.spyOn(chatStore, 'getDeletionInfo').mockResolvedValue({
			assistantMessages: 1,
			messageTypes: ['message'],
			totalCount: 2,
			userMessages: 1
		});
		const chatActions = actions();
		const screen = render(PicoMessageFooterHarness, { chatActions, message: message() });

		await screen.getByRole('button', { name: 'More message actions' }).click();
		await page.getByRole('menuitem', { name: 'Delete message' }).click();
		await expect.element(page.getByRole('alertdialog', { name: 'Delete Message' })).toBeVisible();
		expect(chatActions.delete).not.toHaveBeenCalled();
		await page.getByRole('button', { name: 'Delete 2 Messages' }).click();
		expect(chatActions.delete).toHaveBeenCalledOnce();
	});

	it('opens details on touch with a comfortable target', async () => {
		await page.viewport(390, 844);
		const screen = render(PicoMessageFooterHarness, { chatActions: actions(), message: message() });
		const trigger = screen.container.querySelector('[aria-label="Response details"]');

		expect(trigger?.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
		await screen.getByRole('button', { name: 'Response details' }).click();
		await expect.element(page.getByText('1,200 tok/s', { exact: true })).toBeVisible();
		await expect.element(page.getByText('40 tok/s', { exact: true })).toBeVisible();
	});
});

describe('response timing provenance', () => {
	it('uses cumulative agentic timings instead of the first LLM call', async () => {
		const assistant = message();

		assistant.timings = {
			...timings,
			agentic: {
				llm: { predicted_ms: 1000, predicted_n: 30, prompt_ms: 1000, prompt_n: 300 },
				toolCalls: [],
				toolCallsCount: 2,
				toolsMs: 1000,
				turns: 2
			}
		};
		const screen = render(PicoResponseDetails, {
			isLoading: false,
			message: assistant,
			processingState,
			showMessageStats: true
		});

		expect(screen.container.textContent).toContain('Prefill 300 tok/s');
		expect(screen.container.textContent).toContain('Decode 30 tok/s');
	});

	it('uses summary request timings rather than the post-compaction prompt size', () => {
		const summary = message();

		summary.timings = {
			...timings,
			compaction: { predicted_ms: 2000, predicted_n: 50, prompt_ms: 2000, prompt_n: 4000 }
		};
		const screen = render(PicoResponseDetails, {
			isLoading: false,
			message: summary,
			processingState,
			showMessageStats: true
		});

		expect(screen.container.textContent).toContain('Prefill 2,000 tok/s');
		expect(screen.container.textContent).toContain('Decode 25 tok/s');
	});

	it('prefers the running agentic flow totals over persisted partial timings', () => {
		const assistant = message();

		vi.spyOn(agenticStore, 'getFlowRootMessageId').mockReturnValue(assistant.id);
		vi.spyOn(agenticStore, 'getLiveLlmTotals').mockReturnValue({
			predicted_ms: 1000,
			predicted_n: 35,
			prompt_ms: 2000,
			prompt_n: 1000
		});
		const screen = render(PicoResponseDetails, {
			isLoading: true,
			message: assistant,
			processingState,
			showMessageStats: true
		});

		expect(screen.container.textContent).toContain('Prefill 500 tok/s');
		expect(screen.container.textContent).toContain('Decode 35 tok/s');
	});

	it('keeps model details available when statistics are disabled', async () => {
		const screen = render(PicoResponseDetails, {
			isLoading: false,
			message: message(),
			processingState,
			showMessageStats: false
		});

		expect(screen.container.textContent).not.toContain('tok/s');
		await screen.getByRole('button', { name: 'Response details' }).click();
		await expect.element(page.getByText('example/model-q4', { exact: true })).toBeVisible();
	});

	it('omits unavailable speeds instead of fabricating zeros', () => {
		const assistant = message();

		assistant.timings = undefined;
		const screen = render(PicoResponseDetails, {
			isLoading: false,
			message: assistant,
			processingState,
			showMessageStats: true
		});

		expect(screen.container.textContent).not.toContain('tok/s');
	});
});

describe.skipIf(IS_PICO_BUILD)('generic message footer', () => {
	it('preserves the existing user reading statistics and response actions', async () => {
		const screen = render(PicoMessageFooterHarness, {
			chatActions: actions(),
			message: message(MessageRole.USER),
			nextAssistantMessage: message()
		});

		expect(screen.container.textContent).toContain('tokens/s');
		await expect.element(screen.getByRole('button', { exact: true, name: 'Delete' })).toBeVisible();
	});
});
