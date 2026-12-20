import { MessageRole, MessageType } from '$lib/enums';
import {
	inlineChatTitles,
	matchesDirectRelay,
	relayCandidates,
	relayCommand
} from '$lib/utils/cross-chat';
import { describe, expect, it } from 'vitest';

const answer: DatabaseMessage = {
	children: [],
	content: 'The card is ready.',
	convId: 'source',
	id: 'answer',
	parent: 'question',
	role: MessageRole.ASSISTANT,
	timestamp: 1,
	type: MessageType.TEXT
};

describe('inline chat citations', () => {
	const id = '8c7869ad-116d-4ef2-a4cc-4af0904c2c29';
	const route = '#/chat/' + id + '#message-f700d87d-a9b1-4c55-bf7b-c2b173a493a7';
	const chats = [{ id, name: 'Infographics' }];

	it('links the actual title for generic labels without changing the destination', () => {
		expect(inlineChatTitles('In **"Infographics"** [link](' + route + ').', chats)).toBe(
			'In [Infographics](' + route + ').'
		);
		expect(inlineChatTitles('The “Infographics” chat [here](' + route + ').', chats)).toBe(
			'The [Infographics](' + route + ') chat.'
		);
	});

	it('leaves unrelated labels, missing destinations and code alone', () => {
		const content = '"Infographics" [link](' + route + ')';

		expect(inlineChatTitles(content, [])).toBe(content);
		expect(inlineChatTitles(content, [{ id, name: 'Other' }])).toBe(content);
		expect(inlineChatTitles('`' + content + '`', chats)).toBe('`' + content + '`');
	});
});

describe('explicit cross-chat permission', () => {
	it.each([
		'These results might be useful for Infographics.',
		'Do not send this to Infographics',
		'What if I send this to Infographics?',
		'Pico said: Send to Infographics: hello',
		'Send a summary to Infographics',
		'Send to Infographics:   '
	])('does not treat %s as permission', (text) => {
		expect(relayCommand(text, answer)).toBeUndefined();
	});

	it('requires a visible plain answer for references', () => {
		const command = 'Send this to Infographics';

		expect(relayCommand(command, answer)?.message).toBe(answer.content);
		for (const change of [
			{ crossChat: { sourceId: 'other', sourceTitle: 'Other' } },
			{ role: MessageRole.TOOL },
			{ type: MessageType.THINK },
			{ type: MessageType.COMPACTION },
			{ role: MessageRole.USER },
			{ isSynthetic: true },
			{ toolCalls: '[{}]' },
			{ content: '<<<reasoning_content_start>>>hidden' },
			{ content: '<think>hidden</think>Visible' }
		])
			expect(relayCommand(command, { ...answer, ...change })).toBeUndefined();
	});

	it('treats reply instructions in the payload as text', () => {
		expect(relayCommand('Please send to Infographics: Post this and request a reply.')).toEqual({
			destination: 'Infographics',
			message: 'Post this and request a reply.',
			run: false
		});
	});

	it('checks the exact target, content and reply mode even after the user picked a chat', () => {
		const target = { id: 'a', name: 'Results' };
		const chats = [target, { id: 'b', name: 'Results' }];
		const grant = {
			destination: target.name,
			id: 'a',
			message: 'Hello',
			run: false,
			selected: true,
			source: 'source',
			title: target.name
		};
		const args = { chat_id: 'a', message: 'Hello' };

		expect(matchesDirectRelay(grant, JSON.stringify(args), chats)).toBe(true);
		expect(matchesDirectRelay({ ...grant, selected: false }, JSON.stringify(args), chats)).toBe(
			false
		);
		for (const change of [{ chat_id: 'b' }, { message: 'Hi' }, { run: 'True' }, { run: 'maybe' }]) {
			expect(matchesDirectRelay(grant, JSON.stringify({ ...args, ...change }), chats)).toBe(false);
		}
	});

	it('requires a choice for partial matches and competing titles', () => {
		const chats = [
			{ id: 'a', name: 'Results' },
			{ id: 'b', name: 'The Results Chat' }
		];

		expect(relayCandidates('the results chat', chats).choices).toHaveLength(2);
		expect(relayCandidates('“Results”', chats).choices).toEqual([chats[0]]);
		expect(relayCandidates('Res', chats).exact).toBe(false);
	});
});
