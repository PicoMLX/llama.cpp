// Chat highlights: how a quote is stored and found again in a message's
// displayed text, and how it goes into the composer.

import { MessageRole, MessageType } from '$lib/enums';
import type { DatabaseMessage, DatabaseMessageHighlight } from '$lib/types';
import {
	createHighlight,
	highlightQuoteMarkdown,
	locateHighlight,
	messageTextRuns,
	plainHighlights,
	rebaseHighlights
} from '$lib/utils';
import { describe, expect, it } from 'vitest';

function highlight(
	text: string,
	quote: string,
	occurrence = 0
): DatabaseMessageHighlight & { end: number } {
	let start = -1;

	for (let i = 0; i <= occurrence; i++) start = text.indexOf(quote, start + 1);

	return { ...createHighlight(text, start, start + quote.length, 1), end: start + quote.length };
}

describe('createHighlight', () => {
	it('keeps the quote, its UTF-16 start and 32 characters on each side', () => {
		const text = `${'a'.repeat(40)}QUOTE${'b'.repeat(40)}`;
		const made = highlight(text, 'QUOTE');

		expect(made).toMatchObject({
			createdAt: 1,
			prefix: 'a'.repeat(32),
			quote: 'QUOTE',
			start: 40,
			suffix: 'b'.repeat(32)
		});
		expect(made.id).toMatch(/^[0-9a-f-]{36}$/);
	});

	it('keeps less context near the edges of the text', () => {
		expect(highlight('Hi there', 'there')).toMatchObject({ prefix: 'Hi ', start: 3, suffix: '' });
	});

	it('counts an emoji as two UTF-16 units and never cuts one in half', () => {
		// 31 x then an emoji: the 32-character window would start inside the emoji
		const text = `😀${'x'.repeat(31)}Q${'y'.repeat(31)}🎉`;
		const made = highlight(text, 'Q');

		expect(made.start).toBe(33);
		expect(made.prefix).toBe('x'.repeat(31));
		expect(made.suffix).toBe('y'.repeat(31));
	});
});

describe('locateHighlight', () => {
	const text = 'Same line with **x**.\nSame line with **x**.\nEnd.';

	it('finds the quote at its stored start', () => {
		const second = highlight(text, 'line with', 1);

		expect(locateHighlight(text, second)).toBe(second.start);
	});

	it('falls back to the one place prefix + quote + suffix occurs', () => {
		const second = highlight(text, 'line with', 1);
		const moved = `Intro.\n${text}`;

		expect(locateHighlight(moved, second)).toBe(second.start + 'Intro.\n'.length);
	});

	it('finds nothing when the context occurs twice or not at all', () => {
		const repeated = 'Q mid Q mid Q';
		const stored = { prefix: '', quote: 'Q', start: 99, suffix: ' mid' };

		expect(locateHighlight(repeated, stored)).toBeNull();
		expect(locateHighlight('nothing here', stored)).toBeNull();
		expect(locateHighlight(text, { prefix: '', quote: '', start: 0, suffix: '' })).toBeNull();
	});
});

describe('rebaseHighlights', () => {
	const before = 'First paragraph has a typo, sadly.\nSecond paragraph stays.\nThird one too.';

	it('keeps the marks whose text survived an edit, with new starts and context', () => {
		const kept = highlight(before, 'Second paragraph stays');
		const third = highlight(before, 'Third one');
		const lost = highlight(before, 'a typo');
		const after = 'First paragraph is fixed now.\nSecond paragraph stays.\nThird one too.';
		const result = rebaseHighlights([kept, lost, third], after);

		expect(result.map((h) => h.id)).toEqual([kept.id, third.id]);
		expect(result[0]).toMatchObject({
			createdAt: 1,
			prefix: 'First paragraph is fixed now.\n',
			quote: 'Second paragraph stays',
			start: after.indexOf('Second'),
			suffix: '.\nThird one too.'
		});
		expect(result[1].start).toBe(after.indexOf('Third'));
		expect(after.slice(result[1].start, result[1].start + 'Third one'.length)).toBe('Third one');
	});

	it('keeps a mark whose context changed when its quote occurs once', () => {
		const mark = highlight(before, 'Second paragraph');
		const after = 'Changed.\nSecond paragraph changed too.';

		expect(rebaseHighlights([mark], after)).toMatchObject([{ start: 9 }]);
	});

	it('follows the saved context, not the old start, when an edit puts a copy there', () => {
		const mark = highlight('Intro\nsame\nOutro', 'same');
		const after = 'Intro\nsame\nInserted\nIntro\nsame\nOutro';

		expect(mark.start).toBe(6);
		expect(rebaseHighlights([mark], after)).toMatchObject([{ start: 26 }]);
	});

	it('keeps the old start when the whole context occurs there and elsewhere', () => {
		const mark = highlight('Intro\nsame\nOutro', 'same');

		expect(rebaseHighlights([mark], 'Intro\nsame\nOutro\nIntro\nsame\nOutro')).toMatchObject([
			{ start: 6 }
		]);
	});

	it('finds a repeated quote by the one side of its context that survived', () => {
		const text = 'Alpha same beta. Gamma same delta.';
		const mark = highlight(text, 'same', 1);
		const after = 'New line. Alpha same beta. Gamma same epsilon.';

		expect(rebaseHighlights([mark], after)).toMatchObject([{ start: after.lastIndexOf('same') }]);
	});

	it('drops a mark whose quote now occurs twice in new context', () => {
		const mark = highlight(before, 'Third one');

		expect(rebaseHighlights([mark], 'Third one.\nThird one.')).toEqual([]);
	});
});

describe('plainHighlights', () => {
	it('copies only the stored fields', () => {
		const stored = { ...highlight('a b c', 'b'), extra: true };

		expect(plainHighlights([stored])).toEqual([
			{
				createdAt: 1,
				id: stored.id,
				prefix: 'a ',
				quote: 'b',
				start: 2,
				suffix: ' c'
			}
		]);
		expect(plainHighlights(undefined)).toEqual([]);
	});
});

describe('highlightQuoteMarkdown', () => {
	it('quotes each line and keeps one empty quote line between paragraphs', () => {
		expect(highlightQuoteMarkdown('One line')).toBe('> One line');
		expect(highlightQuoteMarkdown('First\nSecond\n\n\nThird  \n')).toBe(
			'> First\n> Second\n>\n> Third'
		);
	});
});

describe('messageTextRuns', () => {
	function message(overrides: Partial<DatabaseMessage>): DatabaseMessage {
		return {
			children: [],
			content: '',
			convId: 'c',
			id: 'm',
			parent: null,
			role: MessageRole.ASSISTANT,
			timestamp: 1,
			type: MessageType.TEXT,
			...overrides
		};
	}

	it('renders a user message as one run and an assistant text without items as one run', () => {
		expect(messageTextRuns(message({ content: 'Hello', role: MessageRole.USER }))).toEqual([
			'Hello'
		]);
		expect(messageTextRuns(message({ content: 'Answer' }))).toEqual(['Answer']);
		expect(messageTextRuns(message({ content: '  ' }))).toEqual([]);
	});
});
