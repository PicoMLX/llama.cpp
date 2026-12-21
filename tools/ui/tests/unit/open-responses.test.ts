import { fileCitation, searchResult, urlCitation, webResult } from '../fixtures/pico-search';
import { OpenResponsesService } from '$lib/services/open-responses';
import { serverStore } from '$lib/stores/server.svelte';
import type { ChatMessageTimings } from '$lib/types/chat';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const build = vi.hoisted(() => ({ isPico: false }));

vi.mock('$lib/constants/app.constants', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/constants/app.constants')>()),
	get IS_PICO_BUILD() {
		return build.isPico;
	}
}));

// Fixtures mirror the current Pico AI Server Open Responses contract from:
// - PicoServer/HTTP Server/Services/OpenResponses/OpenResponsesGenerationService.swift
// - PicoOpenResponses/Sources/OpenResponses/Models/ResponseObject.swift
const fixturesDir = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'open-responses');
const completedResponseFixture = JSON.parse(
	readFileSync(resolve(fixturesDir, 'pico-completed-response.json'), 'utf8')
) as Record<string, unknown>;
const completedStreamFixture = readFileSync(
	resolve(fixturesDir, 'pico-completed-response.sse'),
	'utf8'
);
const toolInvocationStreamFixture = `event: response.reasoning.delta
data: {"type":"response.reasoning.delta","delta":"Inspecting whether a tool is needed."}

event: response.output_item.added
data: {"type":"response.output_item.added","item":{"id":"fc_123","type":"function_call","callId":"call_123","name":"web_search"},"output_index":1}

event: response.function_call_arguments.delta
data: {"type":"response.function_call_arguments.delta","item_id":"fc_123","output_index":1,"delta":"{\\"query\\":\\"weather sf\\"}"}

event: response.function_call_arguments.done
data: {"type":"response.function_call_arguments.done","item_id":"fc_123","output_index":1,"arguments":"{\\"query\\":\\"weather sf\\"}"}

event: response.output_item.done
data: {"type":"response.output_item.done","item":{"id":"fc_123","type":"function_call","callId":"call_123","name":"web_search"},"output_index":1}

event: response.output_item.added
data: {"type":"response.output_item.added","item":{"id":"fco_123","type":"function_call_output","callId":"call_123","output":"{\\"forecast\\":\\"sunny\\"}"},"output_index":2}

event: response.output_item.done
data: {"type":"response.output_item.done","item":{"id":"fco_123","type":"function_call_output","callId":"call_123","output":"{\\"forecast\\":\\"sunny\\"}"},"output_index":2}

event: response.reasoning.delta
data: {"type":"response.reasoning.delta","delta":"Using the tool result to answer."}

event: response.output_text.delta
data: {"type":"response.output_text.delta","delta":"It is sunny."}

event: response.completed
data: {"type":"response.completed","response":{"model":"Ministral-3-8B","usage":{"input_tokens":12,"output_tokens":7,"input_tokens_details":{"cached_tokens":0},"prompt_time_ms":100,"generation_time_ms":200}}}

data: [DONE]
`;
const externalToolCallPendingStreamFixture = `event: response.reasoning.delta
data: {"type":"response.reasoning.delta","delta":"I should look this up."}

event: response.output_item.added
data: {"type":"response.output_item.added","item":{"id":"fc_456","type":"function_call","callId":"call_456","name":"web_search"},"output_index":1}

event: response.function_call_arguments.delta
data: {"type":"response.function_call_arguments.delta","item_id":"fc_456","output_index":1,"delta":"{\\"query\\":\\"weather sf\\"}"}

event: response.function_call_arguments.done
data: {"type":"response.function_call_arguments.done","item_id":"fc_456","output_index":1,"arguments":"{\\"query\\":\\"weather sf\\"}"}

event: response.output_item.done
data: {"type":"response.output_item.done","item":{"id":"fc_456","type":"function_call","callId":"call_456","name":"web_search"},"output_index":1}

event: response.completed
data: {"type":"response.completed","response":{"model":"Ministral-3-8B","usage":{"input_tokens":12,"output_tokens":3,"input_tokens_details":{"cached_tokens":0},"prompt_time_ms":100,"generation_time_ms":200}}}

data: [DONE]
`;
const streamedTopLevelErrorFixture = `event: error
data: {"type":"error","code":"not_found","message":"Model not found"}

data: [DONE]
`;
const streamedNestedErrorFixture = `event: error
data: {"type":"error","error":{"code":"server_error","message":"Nested stream failure"}}

data: [DONE]
`;
const streamedFailedResponseFixture = `event: response.failed
data: {"type":"response.failed","response":{"error":{"code":"conflict","message":"Model download is incomplete."}}}

data: [DONE]
`;
const streamedIncompleteCancellationFixture = `event: response.incomplete
data: {"type":"response.incomplete","response":{"incomplete_details":{"reason":"cancelled"}}}

data: [DONE]
`;

function createStreamResponse(body: string): Response {
	const encoder = new TextEncoder();

	return new Response(
		new ReadableStream({
			start(controller) {
				controller.enqueue(encoder.encode(body));
				controller.close();
			}
		}),
		{ status: 200 }
	);
}

describe('OpenResponsesService', () => {
	afterEach(() => {
		build.isPico = false;
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	describe('Pico document search', () => {
		const picoMcpTool = {
			allowed_tools: ['search_documents'],
			server_label: 'pico',
			server_url: 'http://localhost/mcp',
			type: 'mcp' as const
		};
		const messages = [{ content: 'Which days?', role: 'user' as const }];
		const output = [
			{ type: 'reasoning' },
			{
				content: [
					{ annotations: [urlCitation], text: 'A😀', type: 'output_text' },
					{ annotations: [{ type: 'other' }, fileCitation], text: 'Tuesdays.', type: 'output_text' }
				],
				type: 'message'
			}
		];
		const result = searchResult('thorough');
		const annotations = [urlCitation, { ...fileCitation, index: 4 }];

		result.results.documents!.citation_details = [
			{
				annotation_index: 1,
				content_index: 1,
				file_id: 'staff',
				output_index: 1,
				page: 3,
				section: 'Hours'
			}
		];
		const normalized = searchResult('thorough');

		normalized.results.documents!.citation_details[0].annotation_index = 1;

		it.each([true, false])(
			'reads standard citations and negotiates search-v1 independently of actual depth, streaming=%s',
			async (stream) => {
				const capability = vi.spyOn(serverStore, 'supportsSearchSource').mockReturnValue(true);
				const data = { output, pico_search: result, status: 'completed' };
				const fetchMock = vi
					.fn()
					.mockImplementation(() =>
						stream
							? createStreamResponse(
									'data: ' +
										JSON.stringify({ response: data, type: 'response.completed' }) +
										'\n\ndata: [DONE]\n\n'
								)
							: Response.json(data)
					);
				const onDocumentSearch = vi.fn();

				vi.stubGlobal('fetch', fetchMock);
				const options = { onDocumentSearch, picoMcpTool, searchDepth: 'auto' as const, stream };

				await OpenResponsesService.sendMessage(messages, options);
				expect(JSON.parse(fetchMock.mock.calls[0][1].body).pico_search_depth).toBe('auto');
				expect(fetchMock.mock.calls[0][1].headers['X-Pico-Extensions']).toBe('search-v1');
				expect(onDocumentSearch).toHaveBeenCalledExactlyOnceWith({
					annotations,
					picoSearch: normalized
				});
				capability.mockReturnValue(false);
				await OpenResponsesService.sendMessage(messages, options);
				expect(fetchMock.mock.calls[1][1].headers).not.toHaveProperty('X-Pico-Extensions');
				expect(JSON.parse(fetchMock.mock.calls[1][1].body)).not.toHaveProperty('pico_search_depth');
				expect(onDocumentSearch).toHaveBeenLastCalledWith({ annotations });
			}
		);

		it.each([true, false])(
			'sends a depth to web-capable servers and parses web counts (stream=%s)',
			async (stream) => {
				const capability = vi
					.spyOn(serverStore, 'supportsSearchSource')
					.mockImplementation((source) => source === 'web');
				const webTool = { ...picoMcpTool, allowed_tools: ['search_web'] };
				const onDocumentSearch = vi.fn();
				const data = {
					output: [
						{
							content: [{ annotations: [urlCitation], text: 'NY', type: 'output_text' }],
							type: 'message'
						}
					],
					pico_search: webResult(),
					status: 'completed'
				};
				const fetchMock = vi
					.fn()
					.mockImplementation(() =>
						stream
							? createStreamResponse(
									'data: ' +
										JSON.stringify({ response: data, type: 'response.completed' }) +
										'\n\ndata: [DONE]\n\n'
								)
							: Response.json(data)
					);

				vi.stubGlobal('fetch', fetchMock);
				const options = {
					onDocumentSearch,
					picoMcpTool: webTool,
					searchDepth: 'quick' as const,
					stream
				};

				await OpenResponsesService.sendMessage(messages, options);
				expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
					pico_search_depth: 'quick',
					tools: [webTool]
				});
				expect(onDocumentSearch).toHaveBeenCalledExactlyOnceWith({
					annotations: [urlCitation],
					picoSearch: webResult()
				});
				capability.mockImplementation((source) => source === 'documents');
				await OpenResponsesService.sendMessage(messages, options);
				expect(JSON.parse(fetchMock.mock.calls[1][1].body)).not.toHaveProperty('pico_search_depth');
				expect(onDocumentSearch).toHaveBeenLastCalledWith({ annotations: [urlCitation] });
			}
		);

		it('preserves independent results and rejects malformed web counters', async () => {
			vi.spyOn(serverStore, 'supportsSearchSource').mockReturnValue(true);
			const onDocumentSearch = vi.fn();
			const web = webResult().results.web!;
			const mixed = { ...result, results: { ...result.results, web } };
			const fetchMock = vi
				.fn()
				.mockImplementation(() => Response.json({ output, pico_search: mixed }));

			vi.stubGlobal('fetch', fetchMock);
			const options = {
				onDocumentSearch,
				picoMcpTool: { ...picoMcpTool, allowed_tools: ['search_web', 'search_documents'] },
				stream: false
			};

			await OpenResponsesService.sendMessage(messages, options);
			expect(onDocumentSearch).toHaveBeenCalledExactlyOnceWith({
				annotations,
				picoSearch: {
					...normalized,
					results: { ...normalized.results, web: { ...web, can_deepen: false } }
				}
			});
			web.page_requests = -1;
			await OpenResponsesService.sendMessage(messages, options);
			expect(onDocumentSearch).toHaveBeenLastCalledWith({ annotations, picoSearch: normalized });
			web.page_requests = 0;
			web.search_requests = 0;
			await OpenResponsesService.sendMessage(messages, options);
			expect(onDocumentSearch).toHaveBeenLastCalledWith({ annotations, picoSearch: normalized });
		});

		it('validates citation bounds in Unicode scalars and refuses unsafe names and links', async () => {
			const onDocumentSearch = vi.fn();
			const annotations = [
				fileCitation,
				urlCitation,
				{ ...fileCitation, index: 3 },
				{ ...fileCitation, filename: '../hidden' },
				{ ...fileCitation, filename: 'C:\\private.txt' },
				{ ...fileCitation, filename: 'bidi\u202egnp.exe' },
				{ ...urlCitation, end_index: 3 },
				{ ...urlCitation, start_index: 2 },
				{ ...urlCitation, url: 'file:///etc/hosts' },
				{ ...urlCitation, url: 'javascript:alert(1)' },
				{ ...urlCitation, url: 'https://admin:secret@example.org' }
			];

			vi.stubGlobal(
				'fetch',
				vi.fn().mockResolvedValue(
					Response.json({
						output: [
							{ content: [{ annotations, text: 'A😀', type: 'output_text' }], type: 'message' }
						]
					})
				)
			);
			await OpenResponsesService.sendMessage(messages, { onDocumentSearch, stream: false });
			expect(onDocumentSearch).toHaveBeenCalledExactlyOnceWith({
				annotations: [fileCitation, urlCitation]
			});
		});

		it('never overrides tool policy through custom search depth', async () => {
			vi.spyOn(serverStore, 'supportsSearchSource').mockReturnValue(true);
			const onDocumentSearch = vi.fn();
			const fetchMock = vi
				.fn()
				.mockImplementation(() => Response.json({ output, pico_search: result }));

			vi.stubGlobal('fetch', fetchMock);
			for (const tools of [[], [{ ...picoMcpTool, server_url: 'https://other.example/mcp' }]]) {
				await OpenResponsesService.sendMessage(messages, {
					custom: { pico_search_depth: 'auto', tools },
					onDocumentSearch,
					picoMcpTool,
					searchDepth: 'quick',
					stream: false
				});
			}
			for (const [, init] of fetchMock.mock.calls)
				expect(JSON.parse(init.body)).not.toHaveProperty('pico_search_depth');
			expect(onDocumentSearch).toHaveBeenCalledTimes(2);
			expect(onDocumentSearch).toHaveBeenLastCalledWith({ annotations });
		});

		it('drops incomplete results and ignores mismatched file IDs or annotation coordinates', async () => {
			vi.spyOn(serverStore, 'supportsSearchSource').mockReturnValue(true);
			const onDocumentSearch = vi.fn();
			const mismatch = searchResult();

			mismatch.results.documents!.citation_details.push({
				...result.results.documents!.citation_details[0],
				file_id: 'different'
			});
			const fetchMock = vi
				.fn()
				.mockResolvedValueOnce(Response.json({ output, pico_search: result, status: 'incomplete' }))
				.mockResolvedValueOnce(Response.json({ output, pico_search: mismatch }));

			vi.stubGlobal('fetch', fetchMock);
			const options = { onDocumentSearch, picoMcpTool, stream: false };

			await OpenResponsesService.sendMessage(messages, options);
			expect(onDocumentSearch).not.toHaveBeenCalled();
			await OpenResponsesService.sendMessage(messages, options);
			expect(onDocumentSearch).toHaveBeenCalledExactlyOnceWith({
				annotations,
				picoSearch: {
					requested_depth: 'auto',
					results: { documents: { actual_depth: 'quick', can_deepen: true, citation_details: [] } }
				}
			});
		});

		describe('private search confirmation', () => {
			const allowed_tools = ['search_web', 'search_documents'];
			const tool = {
				...picoMcpTool,
				allowed_tools,
				require_approval: { never: { tool_names: allowed_tools } }
			};
			const prompt = {
				expires_at: Math.floor(Date.now() / 1000) + 600,
				id: 'bd4b1cc8-1c51-4be3-9ced-749452df26dc',
				suggested_query: 'Eurostar bicycle policy'
			};
			const decision = {
				action: 'search' as const,
				id: prompt.id,
				query: 'Eurostar bicycle weight'
			};
			const request = { foregroundChat: true, picoMcpTool: tool, searchDepth: 'quick' as const };
			const data = {
				output: [{ content: [{ text: 'Please confirm.', type: 'output_text' }], type: 'message' }],
				pico_search_confirmation: prompt,
				status: 'completed'
			};

			it.each([true, false])(
				'negotiates once, accepts only completed metadata and strips injected decisions, stream=%s',
				async (stream) => {
					build.isPico = true;
					vi.spyOn(serverStore, 'supportsSearchSource').mockReturnValue(true);
					const reply = (response: typeof data) =>
						stream
							? createStreamResponse(
									'data: ' +
										JSON.stringify({ response, type: 'response.completed' }) +
										'\n\ndata: [DONE]\n\n'
								)
							: Response.json(response);
					const send = vi
						.fn()
						.mockResolvedValueOnce(reply(data))
						.mockResolvedValueOnce(reply({ ...data, status: 'incomplete' }))
						.mockResolvedValueOnce(
							reply({ ...data, pico_search_confirmation: { ...prompt, expires_at: 1 } })
						)
						.mockResolvedValueOnce(
							reply({ ...data, pico_search_confirmation: { ...prompt, id: 'forged' } })
						)
						.mockImplementation(() => reply(data));

					vi.stubGlobal('fetch', send);
					const onSearchConfirmation = vi.fn();
					const options = {
						...request,
						custom: { pico_search_confirmation: decision },
						onSearchConfirmation,
						stream
					};
					const post = (index: number) => JSON.parse(send.mock.calls[index][1].body);

					for (let i = 0; i < 4; i++) await OpenResponsesService.sendMessage(messages, options);
					expect(send.mock.calls[0][1].headers['X-Pico-Extensions']).toBe(
						'search-v1, search-confirmation-v1'
					);
					expect(post(0)).not.toHaveProperty('pico_search_confirmation');
					expect(onSearchConfirmation).toHaveBeenCalledExactlyOnceWith({
						...prompt,
						depth: 'quick'
					});

					await OpenResponsesService.sendMessage(messages, {
						...options,
						custom: { input: [], tool_choice: 'required' },
						searchDecision: decision
					});
					expect(post(4)).toMatchObject({
						input: messages,
						pico_search_confirmation: decision,
						pico_search_depth: 'quick'
					});
					expect(post(4)).not.toHaveProperty('tool_choice');
					await OpenResponsesService.sendMessage(messages, {
						...options,
						searchDecision: { action: 'documents_only', id: prompt.id }
					});
					expect(post(5).pico_search_confirmation).toEqual({
						action: 'documents_only',
						id: prompt.id
					});
					await OpenResponsesService.sendMessage(messages, { ...options, foregroundChat: false });
					expect(post(6)).not.toHaveProperty('pico_search_confirmation');
					expect(onSearchConfirmation).toHaveBeenCalledOnce();
				}
			);

			it('fails closed when a confirmed retry loses eligibility or the query includes hidden text', async () => {
				build.isPico = true;
				const capability = vi.spyOn(serverStore, 'supportsSearchSource').mockReturnValue(true);
				const send = vi.fn();

				vi.stubGlobal('fetch', send);
				for (const query of [' ', 'a\u200Bb', 'x\ny', 'é'.repeat(91)]) {
					await expect(
						OpenResponsesService.sendMessage(messages, {
							...request,
							searchDecision: { ...decision, query }
						})
					).rejects.toThrow(/query/);
				}
				capability.mockReturnValue(false);
				await expect(
					OpenResponsesService.sendMessage(messages, { ...request, searchDecision: decision })
				).rejects.toThrow(/available/);
				expect(send).not.toHaveBeenCalled();
			});
		});

		it('allows a web retry only after exclusively web search calls', async () => {
			vi.spyOn(serverStore, 'supportsSearchSource').mockReturnValue(true);
			const fetchMock = vi.fn().mockResolvedValue(createStreamResponse(completedStreamFixture));
			const prior = {
				content: 'Previous answer',
				mcp_items: [
					{
						arguments: '{}',
						id: 'old',
						name: 'search_documents',
						output: 'private',
						server_label: 'pico',
						type: 'mcp_call' as const
					}
				],
				role: 'assistant' as const
			};

			vi.stubGlobal('fetch', fetchMock);
			const retry = () =>
				OpenResponsesService.sendMessage([prior, ...messages], {
					picoMcpTool: { ...picoMcpTool, allowed_tools: ['search_web'] },
					searchDeeper: 'web'
				});

			await expect(retry()).rejects.toThrow(/web search retry/i);
			expect(fetchMock).not.toHaveBeenCalled();
			prior.mcp_items[0].name = 'search_web';
			prior.mcp_items[0].output = 'public';
			await retry();
			expect(fetchMock).toHaveBeenCalledOnce();
		});

		it.each(['documents', 'web'] as const)(
			'requires a fresh %s-only search even with custom tool overrides',
			async (source) => {
				vi.spyOn(serverStore, 'supportsSearchSource').mockReturnValue(true);
				const fetchMock = vi.fn().mockResolvedValue(createStreamResponse(completedStreamFixture));
				const onDocumentSearch = vi.fn();
				const retryTool = { ...picoMcpTool, allowed_tools: ['search_' + source] };

				vi.stubGlobal('fetch', fetchMock);
				await OpenResponsesService.sendMessage(messages, {
					custom: {
						pico_search_depth: 'quick',
						tool_choice: 'none',
						tools: [{ type: 'function' }]
					},
					onDocumentSearch,
					picoMcpTool: retryTool,
					searchDeeper: source
				});
				expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
					pico_search_depth: 'thorough',
					tool_choice: 'required',
					tools: [retryTool]
				});
				expect(onDocumentSearch).not.toHaveBeenCalled();
			}
		);
	});

	it.each([
		{ expected: 'pico-webui', foregroundChat: true, isPico: true },
		{ expected: null, foregroundChat: undefined, isPico: true },
		{ expected: null, foregroundChat: true, isPico: false }
	])(
		'identifies foreground=$foregroundChat in a Pico build=$isPico',
		async ({ expected, foregroundChat, isPico }) => {
			build.isPico = isPico;
			const fetchMock = vi.fn().mockResolvedValue(createStreamResponse(completedStreamFixture));

			vi.stubGlobal('fetch', fetchMock);

			await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
				foregroundChat,
				stream: true
			});

			expect(new Headers(fetchMock.mock.calls[0][1].headers).get('X-Pico-Client')).toBe(expected);
		}
	);

	it.each([
		{
			expected: { conversation: 'conv-1', item: 'item-1', timeZone: true },
			storedChat: { conversationId: 'conv-1', itemId: 'item-1' }
		},
		{
			expected: { conversation: 'conv-1', item: null, timeZone: true },
			storedChat: { conversationId: 'conv-1' }
		},
		{ expected: { conversation: null, item: null, timeZone: false }, storedChat: undefined }
	])('names the stored chat $storedChat', async ({ expected, storedChat }) => {
		const fetchMock = vi.fn().mockResolvedValue(createStreamResponse(completedStreamFixture));

		vi.stubGlobal('fetch', fetchMock);

		await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			storedChat,
			stream: true
		});

		const headers = new Headers(fetchMock.mock.calls[0][1].headers);

		expect(headers.get('X-Pico-Conversation-Id')).toBe(expected.conversation);
		expect(headers.get('X-Pico-Item-Id')).toBe(expected.item);
		expect(headers.get('X-Pico-Time-Zone')).toBe(
			expected.timeZone ? Intl.DateTimeFormat().resolvedOptions().timeZone : null
		);
	});

	it('reports the X-Pico-Request-Id header of a request, also when it fails', async () => {
		const ok = createStreamResponse(completedStreamFixture);

		ok.headers.set('X-Pico-Request-Id', 'req-ok');

		const failed = new Response(JSON.stringify({ error: { message: 'Busy' } }), {
			headers: { 'X-Pico-Request-Id': 'req-failed' },
			status: 503
		});

		vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(ok).mockResolvedValueOnce(failed));

		const ids: string[] = [];
		const onRequestId = (id: string) => ids.push(id);

		await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			onRequestId,
			stream: true
		});
		await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			onError: () => {},
			onRequestId,
			stream: true
		}).catch(() => {});

		expect(ids).toEqual(['req-ok', 'req-failed']);
	});

	it('reports no request id when the server sends none', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(createStreamResponse(completedStreamFixture)));

		const onRequestId = vi.fn();

		await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			onRequestId,
			stream: true
		});

		expect(onRequestId).not.toHaveBeenCalled();
	});

	it('maps the real Pico AI Server non-stream usage contract including timing ms', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(new Response(JSON.stringify(completedResponseFixture), { status: 200 }));

		vi.stubGlobal('fetch', fetchMock);

		let capturedTimings: ChatMessageTimings | undefined;

		const content = await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			onComplete: (_response: string, _reasoning?: string, timings?: ChatMessageTimings) => {
				capturedTimings = timings;
			},
			stream: false
		});

		expect(content).toBe("Because they don't have the guts!");
		expect(capturedTimings).toEqual({
			cache_n: 2,
			predicted_ms: 40704.0079832077,
			predicted_n: 9,
			prompt_ms: 16188.945889472961,
			prompt_n: 18
		});
	});

	it('maps the real Pico AI Server stream completion payload including timing ms', async () => {
		const fetchMock = vi.fn().mockResolvedValue(createStreamResponse(completedStreamFixture));

		vi.stubGlobal('fetch', fetchMock);

		const timingUpdates: ChatMessageTimings[] = [];

		let streamedText = '';
		let completedTimings: ChatMessageTimings | undefined;

		await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			onChunk: (chunk: string) => {
				streamedText += chunk;
			},
			onComplete: (_response: string, _reasoning?: string, timings?: ChatMessageTimings) => {
				completedTimings = timings;
			},
			onTimings: (timings?: ChatMessageTimings) => {
				if (timings) {
					timingUpdates.push(timings);
				}
			},
			stream: true
		});

		expect(streamedText).toBe("Because they don't have the guts!");
		expect(timingUpdates).toEqual([
			{
				cache_n: 2,
				predicted_ms: 40704.0079832077,
				predicted_n: 9,
				prompt_ms: 16188.945889472961,
				prompt_n: 18
			}
		]);
		expect(completedTimings).toEqual({
			cache_n: 2,
			predicted_ms: 40704.0079832077,
			predicted_n: 9,
			prompt_ms: 16188.945889472961,
			prompt_n: 18
		});
	});

	it('keeps reasoning separate and clears completed internal Responses tools', async () => {
		const fetchMock = vi.fn().mockResolvedValue(createStreamResponse(toolInvocationStreamFixture));

		vi.stubGlobal('fetch', fetchMock);

		let streamedContent = '';
		let completedContent = '';
		let streamedReasoning = '';
		let completedReasoning: string | undefined;

		const toolCallUpdates: string[] = [];

		await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			onChunk: (chunk: string) => {
				streamedContent += chunk;
			},
			onComplete: (response: string, reasoning?: string) => {
				completedContent = response;
				completedReasoning = reasoning;
			},
			onReasoningChunk: (chunk: string) => {
				streamedReasoning += chunk;
			},
			onToolCallChunk: (serialized: string) => {
				toolCallUpdates.push(serialized);
			},
			stream: true
		});

		expect(streamedContent).toBe('It is sunny.');
		expect(completedContent).toBe('It is sunny.');
		expect(streamedReasoning).toBe(
			'Inspecting whether a tool is needed.Using the tool result to answer.'
		);
		expect(completedReasoning).toBe(streamedReasoning);
		expect(toolCallUpdates.at(-1)).toBe('[]');
	});

	it('keeps unmatched streamed Responses function calls pending for external tool handoff', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(createStreamResponse(externalToolCallPendingStreamFixture));

		vi.stubGlobal('fetch', fetchMock);

		let streamedContent = '';
		let completedContent = '';
		let streamedReasoning = '';
		let latestToolCalls = '';

		await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			onChunk: (chunk: string) => {
				streamedContent += chunk;
			},
			onComplete: (response: string) => {
				completedContent = response;
			},
			onReasoningChunk: (chunk: string) => {
				streamedReasoning += chunk;
			},
			onToolCallChunk: (serialized: string) => {
				latestToolCalls = serialized;
			},
			stream: true
		});

		expect(streamedContent).toBe('');
		expect(completedContent).toBe('');
		expect(streamedReasoning).toBe('I should look this up.');
		expect(JSON.parse(latestToolCalls)).toEqual([
			{
				function: { arguments: '{"query":"weather sf"}', name: 'web_search' },
				id: 'call_456',
				index: 0,
				type: 'function'
			}
		]);
	});

	it('maps non-stream Responses function_call items into structured tool calls', async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(
				JSON.stringify({
					model: 'Ministral-3-8B',
					output: [
						{
							arguments: {
								query: 'weather sf'
							},
							id: 'fc_123',
							name: 'web_search',
							type: 'function_call'
						}
					],
					usage: {
						generation_time_ms: 200,
						input_tokens: 12,
						input_tokens_details: {
							cached_tokens: 0
						},
						output_tokens: 0,
						prompt_time_ms: 100
					}
				}),
				{ status: 200 }
			)
		);

		vi.stubGlobal('fetch', fetchMock);

		let latestToolCalls = '';

		const content = await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			onToolCallChunk: (serialized: string) => {
				latestToolCalls = serialized;
			},
			stream: false
		});

		expect(content).toBe('');
		expect(JSON.parse(latestToolCalls)).toEqual([
			{
				function: { arguments: '{"query":"weather sf"}', name: 'web_search' },
				id: 'fc_123',
				index: 0,
				type: 'function'
			}
		]);
	});

	it('converts structured assistant and tool history into Responses input items', () => {
		const input = OpenResponsesService.convertMessagesToInput([
			{ content: 'Be concise.', role: 'system' },
			{ content: 'What is the weather?', role: 'user' },
			{
				content: '',
				reasoning_content: 'I need current data.',
				role: 'assistant',
				tool_calls: [
					{
						function: { arguments: '{"city":"SF"}', name: 'weather' },
						id: 'call_weather',
						index: 0,
						type: 'function'
					}
				]
			},
			{ content: '{"condition":"sunny"}', role: 'tool', tool_call_id: 'call_weather' }
		]);

		expect(input).toEqual([
			{ content: 'Be concise.', role: 'developer' },
			{ content: 'What is the weather?', role: 'user' },
			{ content: '', role: 'assistant', status: 'completed', type: 'message' },
			{
				content: [{ text: 'I need current data.', type: 'reasoning_text' }],
				summary: [],
				type: 'reasoning'
			},
			{
				arguments: '{"city":"SF"}',
				call_id: 'call_weather',
				name: 'weather',
				type: 'function_call'
			},
			{
				call_id: 'call_weather',
				output: '{"condition":"sunny"}',
				type: 'function_call_output'
			}
		]);

		expect(
			OpenResponsesService.convertMessagesToInput(
				[
					{
						content: 'Done.',
						reasoning_content: 'Private reasoning.',
						role: 'assistant'
					}
				],
				true
			)
		).toEqual([{ content: 'Done.', role: 'assistant', status: 'completed', type: 'message' }]);
	});

	it('sends flattened function tools and llama sampling options to v1/responses', async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(
				JSON.stringify({
					id: 'resp_123',
					output: [
						{
							content: [{ text: 'Done.', type: 'output_text' }],
							type: 'message'
						}
					]
				}),
				{ status: 200 }
			)
		);

		vi.stubGlobal('fetch', fetchMock);

		await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
			max_tokens: 0,
			stream: false,
			thinkingBudgetTokens: 256,
			tools: [
				{
					function: {
						description: 'Get current weather',
						name: 'weather',
						parameters: { properties: {}, type: 'object' }
					},
					type: 'function'
				}
			],
			top_k: 40
		});

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock.mock.calls[0]?.[0]).toBe('./v1/responses');
		const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
		const body = JSON.parse(request.body as string);

		expect(body.max_output_tokens).toBe(-1);
		expect(body.top_k).toBe(40);
		expect(body.thinking_budget_tokens).toBe(256);
		expect(body.reasoning).toEqual({ effort: 'medium' });
		expect(body.tools).toEqual([
			{
				description: 'Get current weather',
				name: 'weather',
				parameters: { properties: {}, type: 'object' },
				type: 'function'
			}
		]);
	});

	it('preserves pre-stream non-200 JSON errors', async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(JSON.stringify({ error: { message: 'Bad request before streaming' } }), {
				status: 400
			})
		);

		vi.stubGlobal('fetch', fetchMock);

		const onError = vi.fn();
		const onComplete = vi.fn();

		await expect(
			OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
				onComplete,
				onError,
				stream: true
			})
		).rejects.toThrow('Bad request before streaming');

		expect(onError).toHaveBeenCalledTimes(1);
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('reports non-stream response parse errors once', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response('not-json', { status: 200 }));

		vi.stubGlobal('fetch', fetchMock);

		const onError = vi.fn();

		await expect(
			OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
				onError,
				stream: false
			})
		).rejects.toBeInstanceOf(Error);

		expect(onError).toHaveBeenCalledTimes(1);
	});

	it('surfaces top-level streamed error events and does not complete', async () => {
		const fetchMock = vi.fn().mockResolvedValue(createStreamResponse(streamedTopLevelErrorFixture));

		vi.stubGlobal('fetch', fetchMock);

		const onError = vi.fn();
		const onComplete = vi.fn();

		await expect(
			OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
				onComplete,
				onError,
				stream: true
			})
		).rejects.toThrow('Model not found');

		expect(onError).toHaveBeenCalledTimes(1);
		expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(Error);
		expect((onError.mock.calls[0]?.[0] as Error).message).toBe('Model not found');
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('accepts nested streamed error payloads during rollout and does not complete', async () => {
		const fetchMock = vi.fn().mockResolvedValue(createStreamResponse(streamedNestedErrorFixture));

		vi.stubGlobal('fetch', fetchMock);

		const onError = vi.fn();
		const onComplete = vi.fn();

		await expect(
			OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
				onComplete,
				onError,
				stream: true
			})
		).rejects.toThrow('Nested stream failure');

		expect(onError).toHaveBeenCalledTimes(1);
		expect((onError.mock.calls[0]?.[0] as Error).message).toBe('Nested stream failure');
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('surfaces response.failed terminal errors and does not complete', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(createStreamResponse(streamedFailedResponseFixture));

		vi.stubGlobal('fetch', fetchMock);

		const onError = vi.fn();
		const onComplete = vi.fn();

		await expect(
			OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
				onComplete,
				onError,
				stream: true
			})
		).rejects.toThrow('Model download is incomplete.');

		expect(onError).toHaveBeenCalledTimes(1);
		expect((onError.mock.calls[0]?.[0] as Error).message).toBe('Model download is incomplete.');
		expect(onComplete).not.toHaveBeenCalled();
	});

	it.each([false, true])(
		'reports output-token truncation to the compaction callback (stream=%s)',
		async (stream) => {
			const responseData = {
				incomplete_details: { reason: 'max_output_tokens' },
				output: [{ content: [{ text: 'Partial summary', type: 'output_text' }], type: 'message' }],
				status: 'incomplete'
			};
			const streamBody = `data: ${JSON.stringify({ delta: 'Partial summary', type: 'response.output_text.delta' })}\n\ndata: ${JSON.stringify({ response: responseData, type: 'response.incomplete' })}\n\ndata: [DONE]\n`;
			const response = stream
				? createStreamResponse(streamBody)
				: new Response(JSON.stringify(responseData), { status: 200 });

			vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));

			const onComplete = vi.fn();

			await OpenResponsesService.sendMessage([{ content: 'Summarize', role: 'user' }], {
				onComplete,
				stream
			});

			expect(onComplete).toHaveBeenCalledExactlyOnceWith(
				'Partial summary',
				undefined,
				undefined,
				undefined,
				'length'
			);
		}
	);

	it('treats response.incomplete cancellations as non-success without surfacing an error', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(createStreamResponse(streamedIncompleteCancellationFixture));

		vi.stubGlobal('fetch', fetchMock);

		const onError = vi.fn();
		const onComplete = vi.fn();

		await expect(
			OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
				onComplete,
				onError,
				stream: true
			})
		).resolves.toBeUndefined();

		expect(onError).not.toHaveBeenCalled();
		expect(onComplete).not.toHaveBeenCalled();
	});
});
