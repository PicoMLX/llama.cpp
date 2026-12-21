import { getMarkdownProcessor } from '$lib/components/app/content/MarkdownContent/markdown-processor';
import type { AnswerReferences } from '$lib/types/pico-document-search';
import { referencesForItem } from '$lib/utils/pico-document-search';
import { SKIP, visit } from 'unist-util-visit';

/**
 * Build display Markdown only. Each link must match a precise, revalidated annotation
 * on the original message. An unannotated number never identifies a source.
 */
export function inlineWebCitations(
	message: AnswerReferences & { content: string },
	run: string,
	textOffset = 0
): string {
	if (!message.annotations?.length || !message.content.startsWith(run, textOffset)) return run;

	const annotations = referencesForItem(message)?.annotations;

	if (!annotations) return run;

	// API offsets count Unicode scalars, while MCP text runs and remark count UTF-16.
	const offsets = [0];

	for (const scalar of message.content) offsets.push(offsets[offsets.length - 1] + scalar.length);
	const links = new Map<number, string | null>();

	for (const ref of annotations) {
		if (ref.type !== 'url_citation') continue;

		const start = offsets[ref.start_index] - textOffset;
		const end = offsets[ref.end_index] - textOffset;

		if (start < 0 || end > run.length) continue;

		const match = /^\[W([1-9]\d{0,2})\]$/.exec(run.slice(start, end));

		if (!match || Number(match[1]) > 128) continue;

		// Ambiguous annotations cannot select a destination.
		links.set(start, links.has(start) && links.get(start) !== ref.url ? null : ref.url);
	}

	if (!links.size) return run;

	// Only touch plain text. Skip existing Markdown links, images, code, HTML and math.
	const tree = getMarkdownProcessor({}).parse(run);

	let output = '';
	let cursor = 0;

	visit(tree, (node) => {
		if (node.type === 'link' || node.type === 'linkReference') return SKIP;

		if (node.type !== 'text') return;

		const start = node.position?.start.offset;
		const end = node.position?.end.offset;

		if (start === undefined || end === undefined) return;

		for (const match of run.slice(start, end).matchAll(/\[(W[1-9]\d{0,2})\]/g)) {
			const at = start + match.index;
			const url = links.get(at);

			if (!url || run[at - 1] === '!' || run[at - 1] === '\\') continue;

			// Keep brackets visible without introducing LaTeX delimiters. Angle destinations
			// support parentheses. Escape Markdown table pipes and character references.
			const href = url.replaceAll('&', '&amp;').replaceAll('|', '%7C');

			output += run.slice(cursor, at) + '[&#91;' + match[1] + '&#93;](<' + href + '>)';
			cursor = at + match[0].length;
		}
	});

	return output + run.slice(cursor);
}
