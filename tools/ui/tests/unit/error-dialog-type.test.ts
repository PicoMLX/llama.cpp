import { ErrorDialogType } from '$lib/enums';
import { OpenResponsesService } from '$lib/services/open-responses';
import { errorCode, errorDialogType } from '$lib/utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

const encoder = new TextEncoder();

function streamResponse(body: string, failure?: Error): Response {
	let sent = false;

	return new Response(
		new ReadableStream({
			pull(controller) {
				if (!sent) {
					sent = true;
					controller.enqueue(encoder.encode(body));
				} else if (failure) controller.error(failure);
				else controller.close();
			}
		}),
		{ status: 200 }
	);
}

/** The error the chat store receives for a Responses request. */
async function reportedError(fetchMock: ReturnType<typeof vi.fn>): Promise<Error> {
	const onError = vi.fn();

	vi.stubGlobal('fetch', fetchMock);
	await OpenResponsesService.sendMessage([{ content: 'Hi', role: 'user' }], {
		onError,
		stream: true
	}).catch(() => undefined);
	expect(onError).toHaveBeenCalledOnce();

	return onError.mock.calls[0][0] as Error;
}

describe('errorDialogType', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it.each([
		{
			body: `event: response.failed\ndata: {"type":"response.failed","response":{"error":{"code":"invalid_request_error","message":"Generation stopped after reaching the maximum number of tool steps (8)."}}}\n\n`,
			name: 'a response.failed event'
		},
		{
			body: `event: error\ndata: {"type":"error","error":{"code":"server_error","message":"Tool not permitted for this caller: mcp__pico_diagnostics"}}\n\n`,
			name: 'an error event'
		}
	])('treats $name from Pico as a server error', async ({ body }) => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const error = await reportedError(vi.fn().mockResolvedValue(streamResponse(body)));

		expect(errorDialogType(error)).toBe(ErrorDialogType.SERVER);
	});

	it.each([400, 500])('treats an HTTP %i reply from Pico as a server error', async (status) => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const reply = new Response(JSON.stringify({ error: { message: 'Model not found' } }), {
			status
		});
		const error = await reportedError(vi.fn().mockResolvedValue(reply));

		expect(errorDialogType(error)).toBe(ErrorDialogType.SERVER);
	});

	it.each(['Failed to fetch', 'NetworkError when attempting to fetch resource.'])(
		'treats a request that did not reach Pico (%s) as a network error',
		async (message) => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const error = await reportedError(vi.fn().mockRejectedValue(new TypeError(message)));

			expect(errorDialogType(error)).toBe(ErrorDialogType.NETWORK);
		}
	);

	it('treats a stream that broke mid-reply as a network error', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const body = `event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hel"}\n\n`;
		const error = await reportedError(
			vi.fn().mockResolvedValue(streamResponse(body, new TypeError('network error')))
		);

		expect(errorDialogType(error)).toBe(ErrorDialogType.NETWORK);
	});

	it('keeps timeouts and non-errors apart', () => {
		expect(errorDialogType(new DOMException('The operation timed out.', 'TimeoutError'))).toBe(
			ErrorDialogType.TIMEOUT
		);
		expect(errorDialogType('failed')).toBe(ErrorDialogType.SERVER);
	});
});

describe('errorCode', () => {
	// Pico Server's refusal for lack of memory, as PicoCore words it.
	const memoryMessage =
		'This needs 61.35 GB of memory, but only 58.38 GB is available to Pico. Quit other apps or unload other models to free up at least 2.97 GB, then try again.';

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it.each([
		{
			body: `event: error\ndata: ${JSON.stringify({ code: 'insufficient_memory', message: memoryMessage, param: null, sequence_number: 1, type: 'error' })}\n\n`,
			name: 'an error event'
		},
		{
			body: `event: response.failed\ndata: ${JSON.stringify({ response: { error: { code: 'insufficient_memory', message: memoryMessage } }, type: 'response.failed' })}\n\n`,
			name: 'a response.failed event'
		}
	])('reads the code of $name', async ({ body }) => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const error = await reportedError(vi.fn().mockResolvedValue(streamResponse(body)));

		expect(errorCode(error)).toBe('insufficient_memory');
		expect(error.message).toBe(memoryMessage);
	});

	it('reads the code of an HTTP error body', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const reply = new Response(
			JSON.stringify({
				error: { code: 'insufficient_memory', message: memoryMessage, type: 'api_error' }
			}),
			{ status: 503 }
		);
		const error = await reportedError(vi.fn().mockResolvedValue(reply));

		expect(errorCode(error)).toBe('insufficient_memory');
		expect(error.message).toBe(memoryMessage);
	});

	it('has no code for an error that carries none', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const reply = new Response(JSON.stringify({ error: { message: 'Model not found' } }), {
			status: 500
		});
		const error = await reportedError(vi.fn().mockResolvedValue(reply));

		expect(errorCode(error)).toBeUndefined();
		expect(errorCode(new DOMException('The operation was aborted.', 'AbortError'))).toBeUndefined();
		expect(errorCode('failed')).toBeUndefined();
	});
});
