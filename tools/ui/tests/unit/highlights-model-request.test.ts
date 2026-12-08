// Highlights are the reader's notes: a model request must be byte for byte the
// same with or without them, in both Responses (Pico) and Chat Completions.

import { MessageRole, MessageType } from '$lib/enums';
import { ChatService } from '$lib/services/chat.service';
import { OpenResponsesService } from '$lib/services/open-responses';
import type { DatabaseMessage } from '$lib/types';
import { createHighlight } from '$lib/utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ANSWER = 'The first [link](https://example.com) has **bold** text and an emoji 😀.';

function conversation(withHighlights: boolean): DatabaseMessage[] {
	const base = { children: [] as string[], convId: 'conv', type: MessageType.TEXT };

	return [
		{ ...base, content: 'Question', id: 'u1', parent: null, role: MessageRole.USER, timestamp: 1 },
		{
			...base,
			content: ANSWER,
			id: 'a1',
			parent: 'u1',
			reasoningContent: 'Thinking',
			role: MessageRole.ASSISTANT,
			timestamp: 2,
			...(withHighlights
				? { highlights: [createHighlight('The first link has bold text', 10, 14, 3)] }
				: {})
		},
		{
			...base,
			content: 'Tell me more',
			id: 'u2',
			parent: 'a1',
			role: MessageRole.USER,
			timestamp: 4,
			...(withHighlights ? { highlights: [createHighlight('Tell me more', 0, 4, 5)] } : {})
		}
	];
}

/** The request body each message list sends, with fetch answering a minimal stream. */
async function requestBody(send: (messages: DatabaseMessage[]) => Promise<unknown>) {
	const bodies: string[] = [];

	vi.stubGlobal(
		'fetch',
		vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
			bodies.push(String(init?.body));

			return new Response('data: [DONE]\n\n', { status: 200 });
		})
	);

	await send(conversation(false)).catch(() => undefined);
	await send(conversation(true)).catch(() => undefined);

	return bodies;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('a model request with highlights', () => {
	it('is identical in Responses', async () => {
		const [plain, highlighted] = await requestBody((messages) =>
			OpenResponsesService.sendMessage(messages, { stream: true })
		);

		expect(plain).toContain('Tell me more');
		expect(highlighted).toBe(plain);
		expect(highlighted).not.toMatch(/highlight/i);
	});

	it('is identical in Chat Completions', async () => {
		const [plain, highlighted] = await requestBody((messages) =>
			ChatService.sendMessage(messages, { stream: true })
		);

		expect(plain).toContain('Tell me more');
		expect(highlighted).toBe(plain);
		expect(highlighted).not.toMatch(/highlight/i);
	});

	it('converts each stored message to the same input item', async () => {
		const plain = conversation(false);
		const highlighted = conversation(true);

		expect(OpenResponsesService.convertMessagesToInput(highlighted)).toEqual(
			OpenResponsesService.convertMessagesToInput(plain)
		);
		expect(await ChatService.normalizeMessagesForApi(highlighted)).toEqual(
			await ChatService.normalizeMessagesForApi(plain)
		);
	});
});
