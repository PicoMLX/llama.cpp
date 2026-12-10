import { AttachmentType, UrlProtocol } from '$lib/enums';
import type { DatabaseMessageExtra, DatabaseMessageExtraImageFile } from '$lib/types/database';
import type { Root as HastRoot } from 'hast';
import { visit } from 'unist-util-visit';

export function attachmentImageResolver(attachments: DatabaseMessageExtra[] | undefined) {
	if (!attachments?.length) return undefined;

	return (name: string) =>
		attachments.find(
			(a): a is DatabaseMessageExtraImageFile => a.type === AttachmentType.IMAGE && a.name === name
		)?.base64Url;
}

/**
 * Rehype plugin to resolve attachment image sources.
 * Converts attachment names (e.g., "mcp-attachment-xxx.png") to base64 data URLs.
 */
export function rehypeResolveAttachmentImages(options: { attachments?: DatabaseMessageExtra[] }) {
	const resolveImage = attachmentImageResolver(options.attachments);

	return (tree: HastRoot) => {
		visit(tree, 'element', (node) => {
			if (node.tagName === 'img' && node.properties?.src) {
				const src = String(node.properties.src);

				// Skip data URLs and external URLs
				if (src.startsWith(UrlProtocol.DATA) || src.startsWith(UrlProtocol.HTTP)) {
					return;
				}

				const data = resolveImage?.(src);

				if (data) node.properties.src = data;
			}
		});
	};
}
