/**
 * Chat highlights: find, make and draw the passages a reader marks in a
 * message, finished or still streaming.
 *
 * A message's displayed text is the text of its rendered blocks (those tagged
 * with HIGHLIGHTS.REGION_ATTR), in document order, with a "\n" between blocks.
 * Code, math, tables, diagrams, cards and images are left out. A highlight
 * stores its quote, the text around it and its UTF-16 offset in that text.
 */

import { HIGHLIGHTS } from '$lib/constants/highlights.constants';
import type { DatabaseMessageHighlight } from '$lib/types/database';
import { uuid } from '$lib/utils/uuid';

export interface HighlightTextNode {
	node: Text;
	start: number;
	end: number;
}

export interface HighlightText {
	text: string;
	nodes: HighlightTextNode[];
}

export interface HighlightSelection {
	messageId: string;
	start: number;
	end: number;
	quote: string;
}

const REGION_SELECTOR = `[${HIGHLIGHTS.REGION_ATTR}]`;
const MARK_SELECTOR = `mark[${HIGHLIGHTS.MARK_ATTR}]`;

function isLowSurrogate(code: number): boolean {
	return code >= 0xdc00 && code <= 0xdfff;
}

function isHighSurrogate(code: number): boolean {
	return code >= 0xd800 && code <= 0xdbff;
}

/** The text around [start, end), never cutting an emoji or other surrogate pair in half. */
function contextAround(
	text: string,
	start: number,
	end: number
): { prefix: string; suffix: string } {
	let from = Math.max(0, start - HIGHLIGHTS.CONTEXT_LENGTH);
	let to = Math.min(text.length, end + HIGHLIGHTS.CONTEXT_LENGTH);

	if (from > 0 && isLowSurrogate(text.charCodeAt(from))) from++;

	if (to < text.length && isHighSurrogate(text.charCodeAt(to - 1))) to--;

	return { prefix: text.slice(from, start), suffix: text.slice(end, to) };
}

export function createHighlight(
	text: string,
	start: number,
	end: number,
	createdAt = Date.now()
): DatabaseMessageHighlight {
	return {
		createdAt,
		id: uuid(),
		quote: text.slice(start, end),
		start,
		...contextAround(text, start, end)
	};
}

/** Index of the only place `needle` occurs in `text`, or null for none or several. */
function uniqueIndex(text: string, needle: string): number | null {
	const first = text.indexOf(needle);

	if (first === -1 || text.indexOf(needle, first + 1) !== -1) return null;

	return first;
}

/**
 * Where a highlight's quote is in `text`: at its stored start, else where
 * prefix + quote + suffix occurs exactly once. Null when neither holds.
 */
export function locateHighlight(
	text: string,
	highlight: Pick<DatabaseMessageHighlight, 'prefix' | 'quote' | 'start' | 'suffix'>
): number | null {
	if (!highlight.quote) return null;

	if (text.startsWith(highlight.quote, highlight.start)) return highlight.start;

	const at = uniqueIndex(text, highlight.prefix + highlight.quote + highlight.suffix);

	return at === null ? null : at + highlight.prefix.length;
}

/**
 * Where a highlight's quote is after its text was edited. The old start can
 * point at a copy the edit added, so the saved context counts first: where
 * prefix + quote + suffix occurs once, or at the old start; then where the
 * prefix or the suffix with the quote occurs once; then the old start; then
 * the only place the quote occurs. Null when none holds.
 */
function rebasedStart(
	text: string,
	{ prefix, quote, start, suffix }: DatabaseMessageHighlight
): number | null {
	const context = prefix + quote + suffix;
	const inContext = uniqueIndex(text, context);

	if (inContext !== null) return inContext + prefix.length;

	if (start >= prefix.length && text.startsWith(context, start - prefix.length)) return start;

	const afterPrefix = prefix ? uniqueIndex(text, prefix + quote) : null;

	if (afterPrefix !== null) return afterPrefix + prefix.length;

	const beforeSuffix = suffix ? uniqueIndex(text, quote + suffix) : null;

	if (beforeSuffix !== null) return beforeSuffix;

	if (text.startsWith(quote, start)) return start;

	return uniqueIndex(text, quote);
}

/**
 * Highlights that survive an edit of the displayed text, moved to their new
 * place with new context (see rebasedStart); the others are dropped.
 */
export function rebaseHighlights(
	highlights: readonly DatabaseMessageHighlight[],
	text: string
): DatabaseMessageHighlight[] {
	const kept: DatabaseMessageHighlight[] = [];

	for (const highlight of highlights) {
		if (!highlight.quote) continue;

		const start = rebasedStart(text, highlight);

		if (start === null) continue;

		kept.push({
			createdAt: highlight.createdAt,
			id: highlight.id,
			quote: highlight.quote,
			start,
			...contextAround(text, start, start + highlight.quote.length)
		});
	}

	return kept;
}

/** Plain copies, safe to store (no reactive proxies, no extra fields). */
export function plainHighlights(
	highlights: readonly DatabaseMessageHighlight[] | undefined
): DatabaseMessageHighlight[] {
	return (highlights ?? []).map((highlight) => ({
		createdAt: highlight.createdAt,
		id: highlight.id,
		prefix: highlight.prefix,
		quote: highlight.quote,
		start: highlight.start,
		suffix: highlight.suffix
	}));
}

/** A quote as a Markdown block quote, for the composer. */
export function highlightQuoteMarkdown(quote: string): string {
	const lines: string[] = [];

	for (const line of quote.replace(/\r\n?/g, '\n').split('\n')) {
		const trimmed = line.trimEnd();

		// one empty quote line between paragraphs, none at the edges
		if (!trimmed && (lines.length === 0 || lines.at(-1) === '>')) continue;

		lines.push(trimmed ? `> ${trimmed}` : '>');
	}

	while (lines.at(-1) === '>') lines.pop();

	return lines.join('\n');
}

function isTextAllowedIn(element: Element): boolean {
	return HIGHLIGHTS.TEXT_TAGS.has(element.tagName) && !element.matches(HIGHLIGHTS.BLOCKED_SELECTOR);
}

/**
 * Whether a text node is part of its region's displayed text. Text straight
 * inside a block wrapper is layout (or markup we must not split), so it is not.
 */
function isDisplayedText(node: Text, region: Element): boolean {
	const parent = node.parentElement;

	if (!parent || parent.tagName === 'DIV') return false;

	if (!node.data.trim() && HIGHLIGHTS.LAYOUT_TAGS.has(parent.tagName)) return false;

	for (let element: Element | null = parent; element; element = element.parentElement) {
		if (!isTextAllowedIn(element)) return false;

		if (element === region) return true;
	}

	return false;
}

function blockOf(node: Text, region: Element): Element {
	for (let element = node.parentElement; element && element !== region; ) {
		if (HIGHLIGHTS.BLOCK_TAGS.has(element.tagName)) return element;

		element = element.parentElement;
	}

	return region;
}

/** A message's displayed text, built from its regions in document order. */
export function collectHighlightText(regions: Iterable<Element>): HighlightText {
	const nodes: HighlightTextNode[] = [];

	let text = '';
	let lastBlock: Element | null = null;

	for (const region of regions) {
		const walker = region.ownerDocument.createTreeWalker(region, NodeFilter.SHOW_TEXT);

		for (let current = walker.nextNode(); current; current = walker.nextNode()) {
			const node = current as Text;

			if (!node.data || !isDisplayedText(node, region)) continue;

			const block = blockOf(node, region);

			if (block !== lastBlock && text && !text.endsWith('\n')) text += '\n';

			lastBlock = block;
			nodes.push({ end: text.length + node.data.length, node, start: text.length });
			text += node.data;
		}
	}

	return { nodes, text };
}

export function highlightRegions(root: ParentNode, messageId: string): Element[] {
	return [...root.querySelectorAll(`[${HIGHLIGHTS.REGION_ATTR}="${CSS.escape(messageId)}"]`)];
}

/** Offset in the displayed text of a selection's start or end. */
function pointOffset(
	index: HighlightText,
	container: Node,
	offset: number,
	edge: 'start' | 'end'
): number {
	const own = index.nodes.find((entry) => entry.node === container);

	if (own) return own.start + Math.min(Math.max(offset, 0), own.node.length);

	const point = container.ownerDocument!.createRange();

	point.setStart(container, offset);

	if (edge === 'start') {
		const next = index.nodes.find((entry) => point.comparePoint(entry.node, 0) >= 0);

		return next ? next.start : index.text.length;
	}

	const previous = index.nodes.findLast(
		(entry) => point.comparePoint(entry.node, entry.node.length) <= 0
	);

	return previous ? previous.end : 0;
}

function selectedLength(range: Range, node: Text): number {
	const from = node === range.startContainer ? range.startOffset : 0;
	const to = node === range.endContainer ? range.endOffset : node.length;

	return Math.max(0, to - from);
}

function containsWhole(range: Range, element: Element): boolean {
	const whole = element.ownerDocument.createRange();

	whole.selectNode(element);

	return (
		range.compareBoundaryPoints(Range.START_TO_START, whole) <= 0 &&
		range.compareBoundaryPoints(Range.END_TO_END, whole) >= 0
	);
}

/**
 * The highlight a selection would make, or null when it is not only plain
 * text of one message: text that touches code, math, a table, an
 * image, a card, a tool call, reasoning or a second message is refused.
 */
export function resolveHighlightSelection(range: Range, root: Element): HighlightSelection | null {
	if (range.collapsed || !root.contains(range.commonAncestorContainer)) return null;

	const common = range.commonAncestorContainer;
	const scope = common.nodeType === Node.TEXT_NODE ? common.parentNode : common;

	if (!scope) return null;

	const walker = root.ownerDocument.createTreeWalker(
		scope,
		NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
		{
			acceptNode: (node) =>
				range.intersectsNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
		}
	);

	let messageId: string | null = null;
	let hasText = false;

	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		if (node.nodeType === Node.ELEMENT_NODE) {
			const element = node as Element;

			if (
				HIGHLIGHTS.ATOMIC_TAGS.has(element.tagName.toUpperCase()) &&
				containsWhole(range, element)
			)
				return null;

			continue;
		}

		const text = node as Text;

		if (selectedLength(range, text) === 0) continue;

		const region = text.parentElement?.closest(REGION_SELECTOR);

		if (!region || !isDisplayedText(text, region)) {
			// layout whitespace between blocks is not part of any message
			if (!text.data.trim()) continue;

			return null;
		}

		const id = region.getAttribute(HIGHLIGHTS.REGION_ATTR);

		if (!id || (messageId !== null && id !== messageId)) return null;

		messageId = id;
		hasText = true;
	}

	if (!messageId || !hasText) return null;

	const index = collectHighlightText(highlightRegions(root, messageId));
	const start = pointOffset(index, range.startContainer, range.startOffset, 'start');
	const end = pointOffset(index, range.endContainer, range.endOffset, 'end');

	if (end <= start) return null;

	const quote = index.text.slice(start, end);

	return quote.trim() ? { end, messageId, quote, start } : null;
}

function unwrap(element: Element): void {
	const parent = element.parentNode;

	if (!parent) return;

	while (element.firstChild) parent.insertBefore(element.firstChild, element);

	parent.removeChild(element);
	parent.normalize();
}

function wrapRange(index: HighlightText, start: number, end: number, id: string): HTMLElement[] {
	const marks: HTMLElement[] = [];

	for (const entry of index.nodes) {
		const from = Math.max(start, entry.start) - entry.start;
		const to = Math.min(end, entry.end) - entry.start;

		if (to <= from) continue;

		let node = entry.node;

		if (to < node.length) node.splitText(to);

		if (from > 0) node = node.splitText(from);

		const mark = node.ownerDocument.createElement('mark');

		mark.className = HIGHLIGHTS.MARK_CLASS;
		mark.setAttribute(HIGHLIGHTS.MARK_ATTR, id);
		node.parentNode!.insertBefore(mark, node);
		mark.appendChild(node);
		marks.push(mark);
	}

	return marks;
}

/**
 * Redraws a message's marks. A highlight whose quote is found neither at its
 * start nor by its context is not drawn; its record is left alone.
 */
export function renderHighlightMarks(
	regions: Element[],
	highlights: readonly DatabaseMessageHighlight[]
): void {
	for (const region of regions) {
		for (const mark of region.querySelectorAll(MARK_SELECTOR)) unwrap(mark);
	}

	for (const highlight of highlights) {
		const index = collectHighlightText(regions);
		const start = locateHighlight(index.text, highlight);

		if (start === null) continue;

		const [first] = wrapRange(index, start, start + highlight.quote.length, highlight.id);

		if (first) {
			first.tabIndex = 0;
			first.setAttribute('role', 'button');
			first.setAttribute('aria-haspopup', 'menu');
			first.setAttribute('aria-label', `Highlight: ${highlight.quote}`);
		}
	}
}

const OBSERVE_OPTIONS: MutationObserverInit = {
	attributeFilter: [HIGHLIGHTS.REGION_ATTR],
	attributes: true,
	characterData: true,
	childList: true,
	subtree: true
};

/**
 * Keeps the marks of every message under `root` drawn: again whenever a
 * message's tagged text renders again, and whenever its highlights change.
 * Its own DOM changes are not observed.
 */
export class HighlightMarks {
	private destroyed = false;
	private dirty = new Set<string>();
	private observer: MutationObserver;
	/** The highlights list each message had when its marks were last queued */
	private queued = new Map<string, unknown>();
	private scheduled = false;

	constructor(
		private root: HTMLElement,
		private highlightsOf: (messageId: string) => readonly DatabaseMessageHighlight[] | undefined
	) {
		this.observer = new MutationObserver((records) => {
			this.collect(records);
			this.flush();
		});
		this.observer.observe(root, OBSERVE_OPTIONS);

		for (const region of root.querySelectorAll(REGION_SELECTOR)) this.queueRegion(region);

		this.schedule();
	}

	destroy(): void {
		this.destroyed = true;
		this.observer.disconnect();
		this.dirty.clear();
	}

	/** Queues the messages whose highlights list is not the one last drawn. */
	sync(
		messages: readonly { id: string; highlights?: readonly DatabaseMessageHighlight[] }[]
	): void {
		for (const message of messages) {
			if (this.queued.get(message.id) === message.highlights) continue;

			this.queued.set(message.id, message.highlights);
			this.dirty.add(message.id);
		}

		this.schedule();
	}

	private collect(records: MutationRecord[]): void {
		for (const record of records) {
			const target =
				record.target.nodeType === Node.ELEMENT_NODE
					? (record.target as Element)
					: record.target.parentElement;
			const region = target?.closest(REGION_SELECTOR);

			if (region) this.queueRegion(region);

			for (const node of record.addedNodes) {
				if (node.nodeType !== Node.ELEMENT_NODE) continue;

				const element = node as Element;

				if (element.matches(REGION_SELECTOR)) this.queueRegion(element);

				for (const added of element.querySelectorAll(REGION_SELECTOR)) this.queueRegion(added);
			}
		}
	}

	private flush(): void {
		this.scheduled = false;

		if (this.destroyed) return;

		this.collect(this.observer.takeRecords());

		if (this.dirty.size === 0) return;

		this.observer.disconnect();

		try {
			for (const id of this.dirty) {
				renderHighlightMarks(highlightRegions(this.root, id), this.highlightsOf(id) ?? []);
			}
		} finally {
			this.dirty.clear();
			this.observer.observe(this.root, OBSERVE_OPTIONS);
		}
	}

	private queueRegion(region: Element): void {
		const id = region.getAttribute(HIGHLIGHTS.REGION_ATTR);

		if (id) this.dirty.add(id);
	}

	private schedule(): void {
		if (this.scheduled) return;

		this.scheduled = true;
		queueMicrotask(() => this.flush());
	}
}
