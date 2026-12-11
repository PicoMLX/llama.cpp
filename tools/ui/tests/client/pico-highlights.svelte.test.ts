// Chat highlights in the real message list, kept in this browser's IndexedDB.
// Covers what a reader can mark, where a mark is drawn after a reload, the mark's menu, how deletes, forks and edits carry marks along, and marks made while an answer streams.

import PicoChatScreenHarness from './components/PicoChatScreenHarness.svelte';
import PicoHighlightsHarness from './components/PicoHighlightsHarness.svelte';
import { renderMarkdownText } from '$lib/components/app/content/MarkdownContent/markdown-text';
import { HIGHLIGHTS, IS_PICO_BUILD } from '$lib/constants';
import { MessageRole, MessageType } from '$lib/enums';
import { ChatService } from '$lib/services/chat.service';
import { DatabaseService } from '$lib/services/database.service';
import {
	agenticStore,
	chatStore,
	conversationsStore,
	heldHighlightsStore,
	settingsStore
} from '$lib/stores';
import type { DatabaseMessage, DatabaseMessageHighlight, ExportedConversation } from '$lib/types';
import {
	collectHighlightText,
	createHighlight,
	highlightRegions,
	messageTextRuns
} from '$lib/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const CONV = 'pico-highlights';
const SAME = 'Same 😀 passage with a [link](https://example.com) and **bold** words here.';
const forks: string[] = [];

function message(
	id: string,
	role: MessageRole,
	content: string,
	parent: string,
	children: string[] = [],
	highlights?: DatabaseMessageHighlight[]
): DatabaseMessage {
	return {
		children,
		content,
		convId: CONV,
		id,
		parent,
		role,
		timestamp: Date.now(),
		type: MessageType.TEXT,
		...(highlights ? { highlights } : {})
	};
}

async function loadActive() {
	conversationsStore.activeConversation = (await DatabaseService.getConversation(CONV))!;
	conversationsStore.activeMessages = (await DatabaseService.getConversationMessages(CONV)).filter(
		(m) => m.type !== 'root'
	);
}

/** Saves a one-branch chat under a root and opens it. */
async function seed(messages: DatabaseMessage[]) {
	const root = {
		...messages[0],
		children: [messages[0].id],
		content: '',
		id: `${CONV}-root`,
		parent: null,
		type: 'root'
	} as DatabaseMessage;

	messages[0].parent = root.id;
	await DatabaseService.importConversations([
		{
			conv: { currNode: messages.at(-1)!.id, id: CONV, lastModified: 1, name: 'Highlights' },
			messages: [root, ...messages]
		} as ExportedConversation
	]);
	await loadActive();
}

async function stored(id: string, convId = CONV): Promise<DatabaseMessage | undefined> {
	return (await DatabaseService.getConversationMessages(convId)).find((m) => m.id === id);
}

/** Highlights made on the text a message displays, as the page would make them. */
async function marksOn(
	content: string,
	quotes: string[],
	role = MessageRole.ASSISTANT
): Promise<DatabaseMessageHighlight[]> {
	const text = await renderMarkdownText(
		messageTextRuns({ ...message('x', role, content, ''), content })
	);

	return quotes.map((quote) => {
		const start = text.indexOf(quote);

		expect(start, quote).toBeGreaterThanOrEqual(0);

		return createHighlight(text, start, start + quote.length, 1);
	});
}

function region(id: string): Element {
	const found = document.querySelector(`[${HIGHLIGHTS.REGION_ATTR}="${id}"]`);

	if (!found) throw new Error(`No text shown for ${id}`);

	return found;
}

function markedText(id: string): string[] {
	const byMark = new Map<string, string>();

	for (const mark of region(id).querySelectorAll<HTMLElement>(`mark[${HIGHLIGHTS.MARK_ATTR}]`)) {
		const key = mark.getAttribute(HIGHLIGHTS.MARK_ATTR)!;

		byMark.set(key, (byMark.get(key) ?? '') + mark.textContent);
	}

	return [...byMark.values()];
}

async function shown(id: string, selector: string): Promise<Element> {
	await expect
		.poll(() => document.querySelector(`[${HIGHLIGHTS.REGION_ATTR}="${id}"] ${selector}`))
		.toBeTruthy();

	return document.querySelector(`[${HIGHLIGHTS.REGION_ATTR}="${id}"] ${selector}`)!;
}

function point(root: Element, needle: string, edge: 'start' | 'end' = 'start'): [Text, number] {
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);

	for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
		const at = node.data.indexOf(needle);

		if (at !== -1) return [node, edge === 'start' ? at : at + needle.length];
	}

	throw new Error(`No text "${needle}"`);
}

function select(from: [Text, number], to: [Text, number]) {
	document.getSelection()!.setBaseAndExtent(from[0], from[1], to[0], to[1]);
}

const highlightButton = page.getByRole('button', { exact: true, name: 'Highlight' });

beforeEach(async () => {
	conversationsStore.activeConversation = null;
	conversationsStore.activeMessages = [];
	await DatabaseService.deleteConversation(CONV);
});

afterEach(async () => {
	document.getSelection()?.removeAllRanges();
	conversationsStore.activeConversation = null;
	conversationsStore.activeMessages = [];
	vi.restoreAllMocks();
	await DatabaseService.deleteConversation(CONV);

	for (const id of forks.splice(0)) await DatabaseService.deleteConversation(id);
});

describe.runIf(IS_PICO_BUILD)('Pico chat highlights', () => {
	it('marks the second of two identical paragraphs and draws it there again after a reload', async () => {
		const answer = ['Intro line.', SAME, SAME, 'Closing line.'].join('\n\n');

		await seed([
			message('hl-user', MessageRole.USER, 'Question?', '', ['hl-answer']),
			message('hl-answer', MessageRole.ASSISTANT, answer, 'hl-user')
		]);
		let screen = render(PicoHighlightsHarness);

		await expect.poll(() => region('hl-answer').querySelectorAll('p').length).toBe(4);
		const second = region('hl-answer').querySelectorAll('p')[2];

		select(point(second, '😀'), point(second.querySelector('strong')!, 'bold', 'end'));
		await highlightButton.click();
		await expect.poll(async () => (await stored('hl-answer'))?.highlights?.length).toBe(1);

		const [saved] = (await stored('hl-answer'))!.highlights!;
		const text = await renderMarkdownText([answer]);

		expect(saved.quote).toBe('😀 passage with a link and bold');
		expect(saved.start).toBe(text.lastIndexOf(saved.quote));
		expect(saved.start).not.toBe(text.indexOf(saved.quote));
		expect(saved.prefix).toBe(' link and bold words here.\nSame ');
		expect(saved.suffix).toBe(' words here.\nClosing line.');
		expect(document.getSelection()?.isCollapsed).toBe(true);

		// a reload: a new list read again from IndexedDB
		await screen.unmount();
		conversationsStore.activeMessages = [];
		await loadActive();
		screen = render(PicoHighlightsHarness);

		await expect.poll(() => markedText('hl-answer')).toEqual([saved.quote]);
		const paragraphs = region('hl-answer').querySelectorAll('p');

		expect(paragraphs[1].querySelector('mark')).toBeNull();
		expect(paragraphs[2].querySelectorAll('mark').length).toBeGreaterThan(1);
		expect(paragraphs[2].textContent).toBe('Same 😀 passage with a link and bold words here.');
	});

	it('reads the same displayed text on the page as an edit renders off screen', async () => {
		const answer = [
			'# Heading',
			'Text with `code`, a [link](https://example.com), *italic* and **bold**.',
			'- one\n- two\n  - nested',
			'```js\nconst x = 1;\n```',
			'Math $x^2$ here.',
			'| A | B |\n|---|---|\n| 1 | 2 |',
			'> quoted line'
		].join('\n\n');

		await seed([
			message('hl-user', MessageRole.USER, 'A **user** question', '', ['hl-answer']),
			message('hl-answer', MessageRole.ASSISTANT, answer, 'hl-user')
		]);
		render(PicoHighlightsHarness);
		await shown('hl-answer', 'table');
		await shown('hl-answer', '.katex');
		await shown('hl-user', 'strong');

		for (const [id, role, content] of [
			['hl-answer', MessageRole.ASSISTANT, answer],
			['hl-user', MessageRole.USER, 'A **user** question']
		] as const) {
			const onPage = collectHighlightText(highlightRegions(document, id)).text;

			expect(onPage).toBe(
				await renderMarkdownText(messageTextRuns(message(id, role, content, '')))
			);
		}

		expect(collectHighlightText(highlightRegions(document, 'hl-answer')).text).toBe(
			'Heading\nText with code, a link, italic and bold.\none\ntwo\nnested\nMath  here.\nquoted line'
		);
	});

	it('offers Highlight only for plain text of one message', async () => {
		const answer = [
			'Plain paragraph with `inline code` here.',
			'```js\nconst x = 1;\n```',
			'Math $x^2 + y$ inline.',
			'| A | B |\n|---|---|\n| one | two |',
			'After table.'
		].join('\n\n');

		await seed([
			message('hl-user', MessageRole.USER, 'User question text.', '', ['hl-answer']),
			message('hl-answer', MessageRole.ASSISTANT, answer, 'hl-user')
		]);
		render(PicoHighlightsHarness);
		await shown('hl-answer', 'table');
		await shown('hl-answer', '.katex');
		await shown('hl-answer', '.code-block-wrapper');

		const answerText = region('hl-answer');
		const [plain, math, after] = answerText.querySelectorAll('p');
		const code = answerText.querySelector('.code-block-wrapper')!;
		const table = answerText.querySelector('table')!;
		const allowed = () =>
			select(point(plain, 'paragraph'), point(plain.querySelector('code')!, 'inline', 'end'));
		const refused: Record<string, () => void> = {
			'a code block': () => select(point(plain, 'here'), point(code, 'const', 'end')),
			'a table': () => select(point(table, 'one'), point(after, 'After', 'end')),
			'inside a code block': () => select(point(code, 'const'), point(code, '1', 'end')),
			math: () => select(point(math, 'Math'), point(math, 'inline', 'end')),
			'two messages': () =>
				select(point(region('hl-user'), 'question'), point(plain, 'Plain', 'end'))
		};

		for (const [name, selectRefused] of Object.entries(refused)) {
			allowed();
			await expect.element(highlightButton, { message: `before ${name}` }).toBeVisible();
			selectRefused();
			await expect.element(highlightButton, { message: name }).not.toBeInTheDocument();
		}
	});

	it('asks about a mark in the composer, once per click, and removes a mark', async () => {
		const answer = 'First passage here.\n\nSecond passage there.';
		const [first, second] = await marksOn(answer, ['First passage', 'Second passage']);

		await seed([
			message('hl-user', MessageRole.USER, 'Question?', '', ['hl-answer']),
			message('hl-answer', MessageRole.ASSISTANT, answer, 'hl-user', [], [first, second])
		]);
		const screen = render(PicoChatScreenHarness);
		const composer = screen.getByRole('textbox');

		await expect.poll(() => markedText('hl-answer')).toEqual(['First passage', 'Second passage']);
		await screen.getByRole('button', { name: 'Highlight: First passage' }).click();
		await page.getByRole('menuitem', { name: 'Ask about this' }).click();
		await screen.getByRole('button', { name: 'Highlight: Second passage' }).click();
		await page.getByRole('menuitem', { name: 'Ask about this' }).click();
		await expect
			.poll(() => {
				const input = composer.element() as HTMLTextAreaElement | HTMLElement;

				return 'value' in input ? input.value : input.innerText;
			})
			.toBe('> First passage\n\n> Second passage\n\n');

		await screen.getByRole('button', { name: 'Highlight: First passage' }).click();
		await page.getByRole('menuitem', { name: 'Remove' }).click();
		await expect.poll(() => markedText('hl-answer')).toEqual(['Second passage']);
		await expect
			.poll(async () => (await stored('hl-answer'))?.highlights?.map((h) => h.id))
			.toEqual([second.id]);
	});

	it('opens the menu of a mark on link text without following the link', async () => {
		const answer = 'See [the docs](https://example.com) for more.';
		const [mark] = await marksOn(answer, ['the docs']);

		await seed([
			message('hl-user', MessageRole.USER, 'Question?', '', ['hl-answer']),
			message('hl-answer', MessageRole.ASSISTANT, answer, 'hl-user', [], [mark])
		]);
		const screen = render(PicoHighlightsHarness);
		const linkClicks: boolean[] = [];
		// runs after the list's own click handler, so it sees whether the link was cancelled
		const onClick = (event: MouseEvent) => {
			if ((event.target as Element).closest('a')) linkClicks.push(event.defaultPrevented);
		};

		document.addEventListener('click', onClick);

		try {
			await expect.poll(() => markedText('hl-answer')).toEqual(['the docs']);
			expect(region('hl-answer').querySelector('a mark')).not.toBeNull();

			await screen.getByRole('button', { name: 'Highlight: the docs' }).click();
			await expect.element(page.getByRole('menuitem', { name: 'Ask about this' })).toBeVisible();
			expect(linkClicks).toEqual([true]);
		} finally {
			document.removeEventListener('click', onClick);
		}
	});

	it('copies marks with a fork and drops them with their message', async () => {
		const answer = 'Keep this passage.';
		const marks = await marksOn(answer, ['this passage']);

		await seed([
			message('hl-user', MessageRole.USER, 'Question?', '', ['hl-answer']),
			message('hl-answer', MessageRole.ASSISTANT, answer, 'hl-user', [], marks)
		]);
		const fork = await DatabaseService.forkConversation(CONV, 'hl-answer', {
			includeAttachments: false,
			name: 'Fork'
		});

		forks.push(fork.id);
		const forked = (await DatabaseService.getConversationMessages(fork.id)).find(
			(m) => m.role === MessageRole.ASSISTANT
		)!;

		expect(forked.id).not.toBe('hl-answer');
		expect(forked.highlights).toEqual(marks);

		await DatabaseService.deleteMessage('hl-answer');

		expect(await stored('hl-answer')).toBeUndefined();
		expect(
			(await DatabaseService.getConversationMessages(CONV)).some((m) => m.highlights?.length)
		).toBe(false);
		expect((await stored(forked.id, fork.id))?.highlights).toEqual(marks);
	});

	it('keeps the marks whose text survives an in-place edit of a response', async () => {
		const before =
			'Alpha paragraph stays.\n\nBeta paragraph has a typo.\n\nGamma paragraph stays too.';
		const after =
			'Alpha paragraph stays.\n\nBeta paragraph is now fixed and longer.\n\nGamma paragraph stays too.';
		const [alpha, typo, gamma] = await marksOn(before, [
			'Alpha paragraph',
			'a typo',
			'Gamma paragraph'
		]);

		await seed([
			message('hl-user', MessageRole.USER, 'Question?', '', ['hl-answer']),
			message('hl-answer', MessageRole.ASSISTANT, before, 'hl-user', [], [alpha, typo, gamma])
		]);
		render(PicoHighlightsHarness);
		await expect
			.poll(() => markedText('hl-answer'))
			.toEqual(['Alpha paragraph', 'a typo', 'Gamma paragraph']);

		await chatStore.editAssistantMessage('hl-answer', after, false);

		const saved = (await stored('hl-answer'))!;
		const text = await renderMarkdownText([after]);

		expect(saved.content).toBe(after);
		expect(saved.highlights?.map((h) => h.id)).toEqual([alpha.id, gamma.id]);
		expect(saved.highlights?.[0].start).toBe(alpha.start);
		expect(saved.highlights?.[1].start).toBe(text.indexOf('Gamma paragraph'));
		expect(saved.highlights?.[1].start).not.toBe(gamma.start);
		expect(saved.highlights?.[1].prefix).toBe(
			text.slice(text.indexOf('Gamma') - 32, text.indexOf('Gamma'))
		);
		await expect
			.poll(() => markedText('hl-answer'))
			.toEqual(['Alpha paragraph', 'Gamma paragraph']);
	});

	it('rebases the marks of a prompt edited in place, and starts a branch with none', async () => {
		const flows = (
			chatStore as unknown as { flows: { generateResponseForMessage(id: string): Promise<void> } }
		).flows;
		const generate = vi.spyOn(flows, 'generateResponseForMessage').mockResolvedValue();
		const prompt = 'Explain the *first* idea.\n\nThen the second idea.';
		const [firstIdea, secondIdea] = await marksOn(
			prompt,
			['first idea', 'second idea'],
			MessageRole.USER
		);

		await seed([message('hl-user', MessageRole.USER, prompt, '', [], [firstIdea, secondIdea])]);

		// nothing follows the prompt, so it is saved in place
		await chatStore.editMessageWithBranching('hl-user', 'Explain the *first* idea, briefly.');

		let saved = (await stored('hl-user'))!;

		expect(saved.content).toBe('Explain the *first* idea, briefly.');
		expect(saved.highlights).toEqual([{ ...firstIdea, suffix: ', briefly.' }]);
		expect(generate).toHaveBeenCalledWith('hl-user');

		// with an answer after it, an edit makes a new branch with no marks
		await DatabaseService.deleteConversation(CONV);
		await seed([
			message('hl-user', MessageRole.USER, prompt, '', ['hl-answer'], [firstIdea]),
			message('hl-answer', MessageRole.ASSISTANT, 'Answer.', 'hl-user')
		]);
		await chatStore.editMessageWithBranching('hl-user', 'A new prompt.');

		const branch = (await DatabaseService.getConversationMessages(CONV)).find(
			(m) => m.content === 'A new prompt.'
		)!;

		expect(branch.id).not.toBe('hl-user');
		expect(branch.highlights).toBeUndefined();
		saved = (await stored('hl-user'))!;
		expect(saved.highlights).toEqual([firstIdea]);
	});
});

describe.runIf(IS_PICO_BUILD)('Pico chat highlights while the answer streams', () => {
	type StreamOptions = NonNullable<Parameters<typeof ChatService.sendMessage>[1]>;

	const QUOTE = 'paragraph of the answer';

	let previousConfig: SettingsConfigType;
	/** Highlight lists written to storage */
	let writes: { highlights: unknown; id: string }[];

	/** Replaces the network call with a stream the test writes and ends. */
	function stubStream() {
		let open!: (options: StreamOptions) => void;
		let release!: () => void;

		const opened = new Promise<StreamOptions>((resolve) => (open = resolve));
		const released = new Promise<void>((resolve) => (release = resolve));

		vi.spyOn(ChatService, 'sendMessage').mockImplementation(async (_messages, options = {}) => {
			open(options);
			await released;
		});

		return { opened, release };
	}

	/** Sends a prompt and keeps its answer streaming: the test sends the tokens and ends it. */
	async function startAnswer(onAskAbout?: (quote: string) => void) {
		const { opened, release } = stubStream();

		await seed([
			message('hl-user', MessageRole.USER, 'Question?', '', ['hl-answer']),
			message('hl-answer', MessageRole.ASSISTANT, 'Earlier answer here.', 'hl-user')
		]);
		const screen = render(PicoHighlightsHarness, { onAskAbout });
		const sending = chatStore.sendMessage('Tell me more.');
		const stream = await opened;
		const id = conversationsStore.activeMessages.at(-1)!.id;

		return {
			/** The stream call returns and the send finishes. */
			end: async () => {
				release();
				await sending;
			},
			id,
			screen,
			stream
		};
	}

	async function highlight(id: string, from: string, to: string) {
		await expect.poll(() => region(id).textContent).toContain(to);
		const paragraph = [...region(id).querySelectorAll('p')].find((p) =>
			p.textContent!.includes(from)
		)!;

		select(point(paragraph, from), point(paragraph, to, 'end'));
		await highlightButton.click();
	}

	function writesOf(id: string) {
		return writes.filter((write) => write.id === id);
	}

	beforeEach(() => {
		const update = DatabaseService.updateMessage.bind(DatabaseService);

		previousConfig = { ...settingsStore.config };
		settingsStore.config = { ...settingsStore.config, preEncodeConversation: false };
		writes = [];
		vi.spyOn(DatabaseService, 'updateMessage').mockImplementation(async (id, updates, options) => {
			if ('highlights' in updates) writes.push({ highlights: updates.highlights, id });

			return update(id, updates, options);
		});
		vi.spyOn(agenticStore, 'runAgenticFlow').mockResolvedValue({ handled: false });
		vi.spyOn(ChatService, 'cancelServerStream').mockResolvedValue();
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(() => {
		chatStore.cleanupStreaming(CONV);
		chatStore.dismissResponseError(CONV);
		settingsStore.config = previousConfig;
	});

	it('draws a mark made while the answer streams, keeps it as tokens arrive, and saves it once the answer finishes', async () => {
		const answer = await startAnswer();
		const final = 'First paragraph of the answer.\n\nSecond paragraph grows.\n\nThird paragraph.';

		answer.stream.onChunk!('First paragraph of the answer.\n\nSecond para');
		await highlight(answer.id, 'paragraph of', 'the answer');
		await expect.poll(() => markedText(answer.id)).toEqual([QUOTE]);

		// more tokens render the text again; the mark is drawn again on it
		answer.stream.onChunk!('graph grows.\n\nThird paragraph.');
		await expect.poll(() => region(answer.id).querySelectorAll('p').length).toBe(3);
		await expect.poll(() => markedText(answer.id)).toEqual([QUOTE]);

		// an earlier, finished answer is saved at once
		await highlight('hl-answer', 'Earlier', 'answer');
		await expect.poll(() => writesOf('hl-answer').length).toBe(1);

		// nothing is written to the streaming message
		expect(writesOf(answer.id)).toEqual([]);
		expect((await stored(answer.id))?.highlights).toBeUndefined();

		await answer.stream.onComplete!();
		await answer.end();

		await expect.poll(async () => (await stored(answer.id))?.highlights?.length).toBe(1);
		const [saved] = (await stored(answer.id))!.highlights!;
		const text = await renderMarkdownText([final]);
		const start = text.indexOf(QUOTE);

		expect((await stored(answer.id))?.content).toBe(final);
		// found again in the final text, with the context around it there
		expect(saved).toMatchObject({
			prefix: 'First ',
			quote: QUOTE,
			start,
			suffix: text.slice(start + QUOTE.length, start + QUOTE.length + 32)
		});
		expect(saved.suffix).toBe('.\nSecond paragraph grows.\nThird ');
		expect(writesOf(answer.id)).toHaveLength(1);
		expect(markedText(answer.id)).toEqual([QUOTE]);
		expect(heldHighlightsStore.isWatching(CONV)).toBe(false);
	});

	it('stops watching the chat once the last change held in it is removed', async () => {
		const answer = await startAnswer();

		answer.stream.onChunk!('First paragraph of the answer.\n\nSecond');
		await highlight(answer.id, 'paragraph of', 'the answer');
		await expect.poll(() => markedText(answer.id)).toEqual([QUOTE]);
		expect(heldHighlightsStore.isWatching(CONV)).toBe(true);

		await answer.screen.getByRole('button', { name: `Highlight: ${QUOTE}` }).click();
		await page.getByRole('menuitem', { name: 'Remove' }).click();
		await expect.poll(() => markedText(answer.id)).toEqual([]);
		expect(heldHighlightsStore.isWatching(CONV)).toBe(false);

		await answer.stream.onComplete!();
		await answer.end();

		expect(heldHighlightsStore.isWatching(CONV)).toBe(false);
		expect(writes).toEqual([]);
	});

	it.each(['finishes', 'fails'] as const)(
		'holds marks on an earlier response while a Continue writes it, until the Continue %s',
		async (ending) => {
			const { opened, release } = stubStream();

			await seed([
				message('hl-user', MessageRole.USER, 'Question?', '', ['hl-answer']),
				message('hl-answer', MessageRole.ASSISTANT, 'Earlier answer here.', 'hl-user', ['hl-next']),
				message('hl-next', MessageRole.USER, 'Next question?', 'hl-answer', ['hl-later']),
				message('hl-later', MessageRole.ASSISTANT, 'Later answer here.', 'hl-next')
			]);
			// in the order the chat shows them, not the order storage returns them
			conversationsStore.activeMessages = ['hl-user', 'hl-answer', 'hl-next', 'hl-later'].map(
				(id) => conversationsStore.activeMessages.find((m) => m.id === id)!
			);
			render(PicoHighlightsHarness);
			await expect.poll(() => region('hl-answer').textContent).toContain('Earlier');
			const continuing = chatStore.continueAssistantMessage('hl-answer');
			const stream = await opened;

			stream.onChunk!(' More text follows.');
			await highlight('hl-answer', 'More', 'follows');
			await expect.poll(() => markedText('hl-answer')).toEqual(['More text follows']);

			// the later answer is finished, so it is saved at once
			await highlight('hl-later', 'Later', 'answer');
			await expect.poll(() => writesOf('hl-later').length).toBe(1);
			expect(writesOf('hl-answer')).toEqual([]);

			if (ending === 'finishes') await stream.onComplete!();
			else await stream.onError!(new Error('Model crashed'));

			release();
			await continuing;

			if (ending === 'finishes') {
				await expect
					.poll(async () => (await stored('hl-answer'))?.highlights?.map((h) => h.quote))
					.toEqual(['More text follows']);
				expect((await stored('hl-answer'))?.content).toBe(
					'Earlier answer here. More text follows.'
				);
				expect(writesOf('hl-answer')).toHaveLength(1);
			} else {
				await expect.poll(() => chatStore.getResponseError(CONV)?.message).toBe('Model crashed');
				await expect.poll(() => markedText('hl-answer')).toEqual([]);
				expect((await stored('hl-answer'))?.highlights).toBeUndefined();
				expect(writesOf('hl-answer')).toEqual([]);
			}

			expect((await stored('hl-later'))?.highlights?.map((h) => h.quote)).toEqual(['Later answer']);
		}
	);

	it('saves a mark made while the answer streams when the reader stops it', async () => {
		const answer = await startAnswer();
		const partial = 'First paragraph of the answer.\n\nSecond';

		answer.stream.onChunk!(partial);
		await highlight(answer.id, 'paragraph of', 'the answer');
		await expect.poll(() => markedText(answer.id)).toEqual([QUOTE]);
		expect(writesOf(answer.id)).toEqual([]);

		await chatStore.stopGenerationForChat(CONV);
		await answer.end();

		await expect.poll(async () => (await stored(answer.id))?.highlights?.length).toBe(1);
		const text = await renderMarkdownText([partial]);

		expect((await stored(answer.id))?.content).toBe(partial);
		expect((await stored(answer.id))!.highlights![0]).toMatchObject({
			quote: QUOTE,
			start: text.indexOf(QUOTE)
		});
		expect(writesOf(answer.id)).toHaveLength(1);
	});

	it('asks about a mark made while the answer streams, and never saves one removed then', async () => {
		const asked: string[] = [];
		const answer = await startAnswer((quote) => asked.push(quote));

		answer.stream.onChunk!('First paragraph of the answer.\n\nSecond paragraph here.\n\nThird');
		await highlight(answer.id, 'paragraph of', 'the answer');
		await highlight(answer.id, 'Second', 'paragraph here');
		await expect.poll(() => markedText(answer.id)).toEqual([QUOTE, 'Second paragraph here']);

		const second = answer.screen.getByRole('button', { name: 'Highlight: Second paragraph here' });
		const removedId = second.element().getAttribute(HIGHLIGHTS.MARK_ATTR)!;

		await second.click();
		await page.getByRole('menuitem', { name: 'Ask about this' }).click();
		expect(asked).toEqual(['> Second paragraph here']);

		await second.click();
		await page.getByRole('menuitem', { name: 'Remove' }).click();
		await expect.poll(() => markedText(answer.id)).toEqual([QUOTE]);

		answer.stream.onChunk!(' paragraph.');
		await answer.stream.onComplete!();
		await answer.end();

		await expect
			.poll(async () => (await stored(answer.id))?.highlights?.map((h) => h.quote))
			.toEqual([QUOTE]);
		expect(writesOf(answer.id)).toHaveLength(1);
		expect(JSON.stringify(writes)).not.toContain(removedId);
	});

	it('drops the marks made while the answer streams when the stream fails', async () => {
		const answer = await startAnswer();

		answer.stream.onChunk!('First paragraph of the answer.\n\nSecond');
		await highlight(answer.id, 'paragraph of', 'the answer');
		await expect.poll(() => markedText(answer.id)).toEqual([QUOTE]);

		await answer.stream.onError!(new Error('Model crashed'));
		await answer.end();

		await expect.poll(() => chatStore.getResponseError(CONV)?.message).toBe('Model crashed');
		await expect.poll(() => markedText(answer.id)).toEqual([]);
		// the partial answer is kept, without the marks
		expect((await stored(answer.id))?.content).toBe('First paragraph of the answer.\n\nSecond');
		expect((await stored(answer.id))?.highlights).toBeUndefined();
		expect(heldHighlightsStore.shown(answer.id, undefined)).toBeUndefined();
		expect(writes).toEqual([]);
	});

	it('saves the marks made while the answer streams after the reader leaves the chat', async () => {
		const answer = await startAnswer();
		const final = 'First paragraph of the answer.\n\nSecond paragraph.';

		answer.stream.onChunk!('First paragraph of the answer.\n\nSecond');
		await highlight(answer.id, 'paragraph of', 'the answer');
		await expect.poll(() => markedText(answer.id)).toEqual([QUOTE]);

		conversationsStore.activeConversation = null;
		conversationsStore.activeMessages = [];
		answer.stream.onChunk!(' paragraph.');
		await answer.stream.onComplete!();
		await answer.end();

		await expect.poll(async () => (await stored(answer.id))?.highlights?.length).toBe(1);
		const text = await renderMarkdownText([final]);

		expect((await stored(answer.id))!.highlights![0]).toMatchObject({
			quote: QUOTE,
			start: text.indexOf(QUOTE),
			suffix: '.\nSecond paragraph.'
		});
		expect(writesOf(answer.id)).toHaveLength(1);
	});
});
