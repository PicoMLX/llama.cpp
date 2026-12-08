// Displayed text of markdown, as MarkdownContent renders it: one block per
// top-level node, read with the same rules highlights use on the page. Lets an
// edit find the reader's highlights in content that is not on screen yet.

import { getMarkdownProcessor } from './markdown-processor';
import { collectHighlightText, preprocessLaTeX, splitGluedClosingCodeFences } from '$lib/utils';
import type { Root as MdastRoot } from 'mdast';

/** Displayed text of a message whose text runs render as separate markdown blocks. */
export async function renderMarkdownText(runs: string[]): Promise<string> {
	const doc = document.implementation.createHTMLDocument('');
	const processor = getMarkdownProcessor({});
	const regions: Element[] = [];

	for (const run of runs) {
		const region = doc.createElement('div');
		const ast = processor.parse(preprocessLaTeX(splitGluedClosingCodeFences(run))) as MdastRoot;

		for (const child of ast.children) {
			const block = doc.createElement('div');
			const tree = await processor.run({ children: [child], type: 'root' } as MdastRoot);

			block.innerHTML = processor.stringify(tree);
			region.appendChild(block);
		}

		doc.body.appendChild(region);
		regions.push(region);
	}

	return collectHighlightText(regions).text;
}
