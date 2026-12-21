import {
	fileCitation,
	picoExtensions,
	searchResult,
	urlCitation,
	webResult
} from '../fixtures/pico-search';
import { IS_PICO_BUILD } from '$lib/constants/app.constants';
import { AttachmentType, MessageRole, MessageType, ReasoningEffort } from '$lib/enums';
import { ChatService } from '$lib/services/chat.service';
import { DatabaseService } from '$lib/services/database.service';
import { localChatStore } from '$lib/services/local-chat-store';
import { agenticStore, chatStore, conversationsStore, serverStore, toolsStore } from '$lib/stores';
import type { DatabaseMessage, ResponsesMcpTool } from '$lib/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe.runIf(IS_PICO_BUILD)('Search deeper', () => {
	const convId = crypto.randomUUID();
	const question: DatabaseMessage = {
		children: ['reply'],
		content: 'Which days are in-office?',
		convId,
		id: 'question',
		parent: null,
		role: MessageRole.USER,
		timestamp: 1,
		type: MessageType.TEXT
	};
	const reply: DatabaseMessage = {
		...question,
		annotations: [fileCitation],
		children: [],
		content: 'Tuesday',
		id: 'reply',
		model: 'original-model',
		parent: question.id,
		picoSearch: searchResult(),
		role: MessageRole.ASSISTANT,
		timestamp: 2
	};

	beforeEach(() => {
		serverStore.props = {
			pico_extensions: { search: { ...picoExtensions.search, sources: ['web', 'documents'] } },
			server_name: 'Pico'
		} as ApiLlamaCppServerProps;
	});

	afterEach(() => {
		vi.restoreAllMocks();
		agenticStore.clearSession(convId);
		serverStore.clear();
	});

	describe('answer history', () => {
		beforeEach(async () => {
			await DatabaseService.useStore(localChatStore);
			const conv = { currNode: reply.id, id: convId, lastModified: 2, name: 'Document chat' };

			await DatabaseService.importConversations([{ conv, messages: [question, reply] }]);
			conversationsStore.activeConversation = { ...conv };
			conversationsStore.activeMessages = structuredClone([question, reply]);
		});

		afterEach(async () => {
			chatStore.cleanupStreaming(convId);
			conversationsStore.activeConversation = null;
			conversationsStore.activeMessages = [];
			await DatabaseService.bulkDeleteConversations([convId]);
		});

		it.each(['search', 'documents_only'] as const)(
			'continues the original question just once with %s, without saving the confirmation',
			async (action) => {
				const prompt = {
					expires_at: Math.floor(Date.now() / 1000) + 600,
					id: crypto.randomUUID(),
					suggested_query: 'Public hours'
				};
				const decision =
					action === 'search'
						? { action, id: prompt.id, query: 'Edited public query' }
						: { action, id: prompt.id };
				const names = ['search_web', 'search_documents', 'files_write'];

				vi.spyOn(toolsStore, 'fetchPicoTools').mockResolvedValue(true);
				vi.spyOn(toolsStore, 'fetchStoredChatTools').mockResolvedValue();
				vi.spyOn(toolsStore, 'getPicoMcpTool').mockReturnValue({
					allowed_tools: names,
					require_approval: { never: { tool_names: names } },
					server_label: 'pico',
					server_url: '/mcp',
					type: 'mcp'
				});
				const requests: Record<string, unknown>[] = [];

				vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
					if (!String(url).endsWith('/responses')) return Response.json({});

					requests.push(JSON.parse(String(init?.body)));
					const first = requests.length === 1;
					const response = {
						output: [
							{
								content: [{ text: first ? 'Please confirm.' : 'The answer.', type: 'output_text' }],
								type: 'message'
							}
						],
						...(first && { pico_search_confirmation: prompt }),
						status: 'completed'
					};

					return new Response(
						'data: ' +
							JSON.stringify({ response, type: 'response.completed' }) +
							'\n\ndata: [DONE]\n\n'
					);
				});

				const snapshot = chatStore.getRequestSnapshot();

				snapshot.options.searchDepth = 'quick';
				await chatStore.streamChatCompletion(
					[question],
					reply,
					undefined,
					undefined,
					undefined,
					undefined,
					snapshot
				);
				const message = conversationsStore.activeMessages[1];

				expect(message.content).toBe('Please confirm.');
				expect(chatStore.getSearchConfirmation(message)?.confirmation).toEqual({
					...prompt,
					depth: 'quick'
				});
				expect(requests).toHaveLength(1);

				await chatStore.confirmSearch({ ...message, content: 'Edited' }, decision);
				await chatStore.confirmSearch(message, { ...decision, id: crypto.randomUUID() });
				expect(requests).toHaveLength(1);

				await Promise.all([
					chatStore.confirmSearch(message, decision),
					chatStore.confirmSearch(message, decision)
				]);
				expect(requests).toHaveLength(2);
				expect(requests[1]).toMatchObject({
					input: requests[0].input,
					pico_search_confirmation: decision,
					pico_search_depth: 'quick',
					tools: [{ allowed_tools: ['search_documents', 'search_web'] }]
				});
				expect(chatStore.getSearchConfirmation(message)).toBeUndefined();
				expect(conversationsStore.activeMessages.map((m) => m.content)).toEqual([
					question.content,
					'The answer.'
				]);
				const stored = JSON.stringify(await DatabaseService.getConversationMessages(convId));

				for (const value of [prompt.id, prompt.suggested_query, 'Edited public query'])
					expect(stored).not.toContain(value);
			}
		);

		it('branches at the question and overrides only this request', async () => {
			const snapshot = {
				options: { searchDepth: 'auto', temperature: 0.2 },
				reasoningEffort: ReasoningEffort.HIGH,
				toolPolicy: { disabledToolCategories: [], disabledTools: ['pico:files_write'] }
			};

			vi.spyOn(chatStore, 'getRequestSnapshot').mockReturnValue(snapshot);
			const stream = vi.spyOn(chatStore, 'streamChatCompletion').mockResolvedValue();

			await chatStore.regenerateMessageWithBranching(reply.id, undefined, true);

			expect(stream).toHaveBeenCalledOnce();
			const [path, sibling, , , model, , request] = stream.mock.calls[0];

			expect(path.map((message) => message.id)).toEqual([question.id]);
			expect(sibling.parent).toBe(question.id);
			expect(sibling.id).not.toBe(reply.id);
			expect(model).toBe(reply.model);
			expect(request).toEqual({
				...snapshot,
				options: { searchDeeper: 'documents', searchDepth: 'thorough', temperature: 0.2 }
			});
			expect(snapshot.options).toEqual({ searchDepth: 'auto', temperature: 0.2 });
			expect(await DatabaseService.getConversationMessages(convId)).toContainEqual(
				expect.objectContaining({ content: reply.content, id: reply.id })
			);
		});

		it.each(['web', 'documents'] as const)(
			'can retry only %s for a web-only or mixed answer',
			async (source) => {
				const stream = vi.spyOn(chatStore, 'streamChatCompletion').mockResolvedValue();
				const item = conversationsStore.activeMessages[1];

				item.picoSearch = webResult();
				item.annotations = [urlCitation];
				item.toolCalls = JSON.stringify([
					{ tools: [{ name: 'search_documents' }], type: 'mcp_list_tools' },
					{
						id: 'approval',
						name: 'search_web',
						server_label: 'pico',
						type: 'mcp_approval_request'
					},
					{ name: 'search_web', server_label: 'pico', type: 'mcp_call' }
				]);

				if (source === 'documents') {
					item.picoSearch.results.documents = searchResult().results.documents;
					item.annotations.unshift(fileCitation);
				}

				await chatStore.regenerateMessageWithBranching(reply.id, undefined, true);
				expect(stream).toHaveBeenCalledOnce();
				expect(stream.mock.calls[0][6]?.options).toMatchObject({
					searchDeeper: source,
					searchDepth: 'thorough'
				});
			}
		);

		it.each([
			'earlier search',
			'prior tool',
			'interrupted approval',
			'files',
			'other server',
			'mixed',
			'thorough',
			'limited',
			'attachment'
		])('never forces a web retry with %s', async (reason) => {
			const create = vi.spyOn(DatabaseService, 'createMessageBranch');
			const item = conversationsStore.activeMessages[1];

			item.picoSearch = webResult();
			item.annotations = [urlCitation];

			if (reason === 'earlier search')
				conversationsStore.activeMessages.unshift({ ...reply, id: 'earlier' });

			if (reason === 'prior tool' || reason === 'interrupted approval')
				conversationsStore.activeMessages.unshift({
					...reply,
					annotations: undefined,
					id: 'earlier',
					picoSearch: undefined,
					toolCalls:
						reason === 'prior tool'
							? '[{"name":"search_documents","type":"mcp_call","server_label":"pico"}]'
							: '[{"id":"approval","name":"files_write","type":"mcp_approval_request","server_label":"pico"}]'
				});

			if (reason === 'files')
				item.toolCalls = '[{"name":"files_read","type":"mcp_call","server_label":"pico"}]';

			if (reason === 'other server')
				item.toolCalls = '[{"name":"search_web","type":"mcp_call","server_label":"third_party"}]';

			if (reason === 'mixed')
				item.picoSearch.results.documents = searchResult('thorough').results.documents;

			if (reason === 'thorough') item.picoSearch.requested_depth = 'thorough';

			if (reason === 'limited') item.picoSearch.results.web!.limited_by = 'request_budget';

			if (reason === 'attachment')
				conversationsStore.activeMessages[0].extra = [
					{ content: 'private', name: 'private.txt', type: AttachmentType.TEXT }
				];

			await chatStore.regenerateMessageWithBranching(reply.id, undefined, true);
			expect(create).not.toHaveBeenCalled();
		});

		it('branches from the start of a grouped answer with search results in a later turn', async () => {
			const stream = vi.spyOn(chatStore, 'streamChatCompletion').mockResolvedValue();
			const firstTurn = conversationsStore.activeMessages[1];

			firstTurn.picoSearch = undefined;
			firstTurn.annotations = undefined;
			firstTurn.content = '';
			firstTurn.toolCalls = JSON.stringify([
				{
					arguments: '{}',
					id: 'approval',
					name: 'search_documents',
					server_label: 'pico',
					type: 'mcp_approval_request'
				}
			]);
			conversationsStore.activeMessages.push({
				...reply,
				id: 'continuation',
				parent: firstTurn.id
			});
			await chatStore.regenerateMessageWithBranching(firstTurn.id, undefined, true);
			expect(stream).toHaveBeenCalledOnce();
			expect(stream.mock.calls[0][1].parent).toBe(question.id);
		});

		it('does not retry ordinary replies, thorough answers, or a tool continuation', async () => {
			const create = vi.spyOn(DatabaseService, 'createMessageBranch');

			for (const picoSearch of [
				undefined,
				searchResult('thorough', true),
				searchResult('quick', false),
				{ ...searchResult(), requested_depth: 'thorough' as const }
			]) {
				conversationsStore.activeMessages[1].picoSearch = picoSearch;
				await chatStore.regenerateMessageWithBranching(reply.id, undefined, true);
			}
			conversationsStore.activeMessages[1].picoSearch = reply.picoSearch;
			vi.spyOn(conversationsStore, 'getConversationMessages').mockResolvedValue([
				{ ...question, role: MessageRole.TOOL },
				reply
			]);
			await chatStore.regenerateMessageWithBranching(reply.id, undefined, true);
			expect(create).not.toHaveBeenCalled();
		});

		it.each(['complete', 'stop', 'unchanged'])(
			'invalidates stale references when continuing in place (%s)',
			async (ending) => {
				vi.spyOn(ChatService, 'sendMessage').mockImplementation(async (_messages, options = {}) => {
					if (ending !== 'unchanged') options.onChunk?.(' and Thursday.');

					if (ending === 'stop') await chatStore.stopGenerationForChat(convId);
					else await options.onComplete?.('');
				});
				await chatStore.continueAssistantMessage(reply.id);
				const stored = (await DatabaseService.getConversationMessages(convId)).find(
					(m) => m.id === reply.id
				);

				for (const row of [stored, conversationsStore.activeMessages[1]]) {
					expect(row?.content).toBe(
						ending === 'unchanged' ? reply.content : reply.content + ' and Thursday.'
					);
					expect(row?.annotations).toEqual(ending === 'unchanged' ? reply.annotations : undefined);
					expect(row?.picoSearch).toEqual(ending === 'unchanged' ? reply.picoSearch : undefined);
				}
			}
		);

		it.each([true, false])(
			'removes search metadata from edited answers (branch %s)',
			async (branch) => {
				await chatStore.editAssistantMessage(reply.id, 'Wednesday', branch);
				const stored = await DatabaseService.getConversationMessages(convId);
				const edited = stored.find((message) => message.content === 'Wednesday');

				expect(edited).toBeDefined();
				expect(edited?.picoSearch).toBeUndefined();
				expect(edited?.annotations).toBeUndefined();

				if (branch)
					expect(stored.find((message) => message.id === reply.id)?.picoSearch).toEqual(
						reply.picoSearch
					);
			}
		);
	});

	it('never falls back to ordinary generation if search permissions changed', async () => {
		vi.spyOn(toolsStore, 'fetchPicoTools').mockResolvedValue(true);
		vi.spyOn(toolsStore, 'fetchStoredChatTools').mockResolvedValue();
		vi.spyOn(toolsStore, 'getPicoMcpTool').mockReturnValue({
			allowed_tools: ['search_web', 'search_documents'],
			require_approval: { never: { tool_names: ['search_documents'] } },
			server_label: 'pico',
			server_url: '/mcp',
			type: 'mcp'
		});
		const send = vi.spyOn(ChatService, 'sendMessage');
		const onError = vi.fn();
		const result = await agenticStore.runAgenticFlow({
			callbacks: { onError },
			conversationId: convId,
			messages: [question],
			options: {
				searchDecision: { action: 'search', id: crypto.randomUUID(), query: 'Public hours' }
			}
		});

		expect(result.handled).toBe(true);
		expect(onError).toHaveBeenCalledOnce();
		expect(send).not.toHaveBeenCalled();
	});

	it.each([true, false])(
		'keeps the existing web approval policy, preapproved=%s',
		async (preapproved) => {
			const allowed_tools = ['search_web', 'search_documents', 'files_write'];
			const require_approval = {
				never: { tool_names: preapproved ? allowed_tools : ['search_documents'] }
			};

			vi.spyOn(toolsStore, 'fetchPicoTools').mockResolvedValue(true);
			vi.spyOn(toolsStore, 'getPicoMcpTool').mockReturnValue({
				allowed_tools,
				require_approval,
				server_label: 'pico',
				server_url: '/mcp',
				type: 'mcp'
			});
			const send = vi.spyOn(ChatService, 'sendMessage').mockResolvedValue();

			await agenticStore.runAgenticFlow({
				callbacks: {},
				conversationId: convId,
				messages: [question],
				options: { searchDeeper: 'web', searchDepth: 'thorough' }
			});
			expect(send).toHaveBeenCalledOnce();
			const options = send.mock.calls[0][1];

			expect(options?.picoMcpTool?.allowed_tools).toEqual(['search_web']);
			expect(options?.picoMcpTool?.require_approval).toEqual(
				preapproved ? { never: { tool_names: ['search_web'] } } : undefined
			);
			expect(options?.tools).toBeUndefined();
		}
	);

	it.each(['allowed', 'disabled', 'unexpected tool', 'cancelled'])(
		'limits the retry to a permitted search (%s)',
		async (state) => {
			const controller = new AbortController();
			const names = state === 'disabled' ? ['files_write'] : ['search_documents', 'files_write'];
			const tool: ResponsesMcpTool = {
				allowed_tools: names,
				require_approval: { never: { tool_names: names } },
				server_label: 'pico',
				server_url: '/mcp',
				type: 'mcp'
			};

			vi.spyOn(toolsStore, 'fetchPicoTools').mockImplementation(async () => {
				if (state === 'cancelled') controller.abort();

				return true;
			});
			vi.spyOn(toolsStore, 'fetchStoredChatTools').mockResolvedValue();
			vi.spyOn(toolsStore, 'getPicoMcpTool').mockReturnValue(tool);
			const localTools = vi.spyOn(toolsStore, 'getEnabledToolEntries');
			const send = vi
				.spyOn(ChatService, 'sendMessage')
				.mockImplementationOnce(async (_, options) => {
					if (state === 'unexpected tool') {
						options?.onToolCallChunk?.(
							JSON.stringify([
								{
									function: { arguments: '{}', name: 'files_write' },
									id: 'write',
									type: 'function'
								}
							])
						);
					}
				});
			const onError = vi.fn();
			const onDocumentSearch = vi.fn();
			const result = await agenticStore.runAgenticFlow({
				callbacks: { onError },
				conversationId: convId,
				messages: [question],
				options: { onDocumentSearch, searchDeeper: 'documents', searchDepth: 'thorough' },
				signal: controller.signal
			});

			expect(result.handled).toBe(true);
			expect(localTools).not.toHaveBeenCalled();

			if (state === 'unexpected tool' || state === 'disabled')
				expect(onError).toHaveBeenCalledOnce();
			else expect(onError).not.toHaveBeenCalled();

			if (state === 'allowed' || state === 'unexpected tool') {
				expect(send).toHaveBeenCalledOnce();
				const options = send.mock.calls[0][1];

				expect(options?.tools).toBeUndefined();
				expect(options?.onDocumentSearch).toBe(onDocumentSearch);
				expect(options?.picoMcpTool).toEqual({
					...tool,
					allowed_tools: ['search_documents'],
					require_approval: { never: { tool_names: ['search_documents'] } }
				});
				expect(tool.allowed_tools).toContain('files_write');
			} else expect(send).not.toHaveBeenCalled();
		}
	);
});
