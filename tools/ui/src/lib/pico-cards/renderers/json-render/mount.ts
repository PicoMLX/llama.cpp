import JsonRenderView from './JsonRenderView.svelte';
import type { Spec } from '@json-render/core';
import { mount, unmount } from 'svelte';
import { writable } from 'svelte/store';

export function mountJSONRender(
	target: HTMLElement,
	spec: Spec,
	onSendMessage?: (message: string) => void,
	resolveImage?: (source: string) => string | undefined
) {
	const sender = writable<typeof onSendMessage>(onSendMessage);
	const imageResolver = writable<typeof resolveImage>(resolveImage);
	const instance = mount(JsonRenderView, { props: { imageResolver, sender, spec }, target });

	return {
		dispose() {
			sender.set(undefined);
			void unmount(instance);
		},
		setOnSendMessage: sender.set,
		setResolveImage: imageResolver.set
	};
}
