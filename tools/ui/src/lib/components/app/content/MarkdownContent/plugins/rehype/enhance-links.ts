import { IS_PICO_BUILD } from '$lib/constants/app.constants';
import type { Element, Root } from 'hast';
import type { Plugin } from 'unified';
import { visit } from 'unist-util-visit';

// Match only the internal chat route, without query parameters or external origins.
const id = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const chatLink = new RegExp(`^#/chat/${id}(?:#message-${id})?$`);

export const rehypeEnhanceLinks: Plugin<[], Root> = () => {
	return (tree: Root) => {
		visit(tree, 'element', (node: Element) => {
			if (node.tagName !== 'a') return;

			const props = node.properties ?? {};

			// Only modify if href exists
			if (!props.href) return;

			if (IS_PICO_BUILD && typeof props.href === 'string' && chatLink.test(props.href)) {
				delete props.target;

				return;
			}

			props.target = '_blank';
			props.rel = 'noopener noreferrer';
			node.properties = props;
		});
	};
};
