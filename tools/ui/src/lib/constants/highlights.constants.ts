/** Chat highlights: passages a reader marks in a finished message (Pico build only). */
export const HIGHLIGHTS = {
	/** Elements with no text that still show content: a selection that covers one is refused */
	ATOMIC_TAGS: new Set([
		'AUDIO',
		'CANVAS',
		'EMBED',
		'HR',
		'IFRAME',
		'IMG',
		'INPUT',
		'MATH',
		'OBJECT',
		'PICTURE',
		'SVG',
		'VIDEO'
	]),
	/** Elements that start a new line in the displayed text */
	BLOCK_TAGS: new Set([
		'BLOCKQUOTE',
		'DIV',
		'H1',
		'H2',
		'H3',
		'H4',
		'H5',
		'H6',
		'LI',
		'OL',
		'P',
		'UL'
	]),
	/** Elements whose text a highlight never covers: code, math, tables, diagrams, cards */
	BLOCKED_SELECTOR:
		'pre, .katex, .code-block-wrapper, .mermaid-block-wrapper, .svg-block-wrapper, .table-wrapper, .pico-card, .image-error-content',
	/** Characters of displayed text kept on each side of a quote, to find it again */
	CONTEXT_LENGTH: 32,
	/** Containers whose whitespace-only text is layout, not displayed text */
	LAYOUT_TAGS: new Set(['BLOCKQUOTE', 'DIV', 'LI', 'OL', 'UL']),
	/** Set on each <mark> drawn for a highlight, with the highlight id */
	MARK_ATTR: 'data-highlight-id',
	MARK_CLASS: 'chat-highlight',
	/** Set on each block of a message's rendered text, with the message id */
	REGION_ATTR: 'data-highlight-message-id',
	/** Elements a highlight may cover; any other element stops it */
	TEXT_TAGS: new Set([
		'A',
		'B',
		'BLOCKQUOTE',
		'BR',
		'CODE',
		'DEL',
		'DIV',
		'EM',
		'H1',
		'H2',
		'H3',
		'H4',
		'H5',
		'H6',
		'I',
		'LI',
		'MARK',
		'OL',
		'P',
		'S',
		'SPAN',
		'STRONG',
		'UL'
	])
} as const;
