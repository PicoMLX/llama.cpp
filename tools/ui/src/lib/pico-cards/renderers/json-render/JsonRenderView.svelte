<script lang="ts">
	import { componentNames } from './catalog-names';
	import CatalogElement from './CatalogElement.svelte';
	import { createStateStore } from '@json-render/core';
	import { type ComponentRegistry, JsonUIProvider, Renderer, type Spec } from '@json-render/svelte';
	import { setContext } from 'svelte';
	import type { Readable } from 'svelte/store';

	let {
		imageResolver,
		sender,
		spec
	}: {
		spec: Spec;
		imageResolver: Readable<((source: string) => string | undefined) | undefined>;
		sender: Readable<((message: string) => void) | undefined>;
	} = $props();
	let store = $derived(createStateStore(spec.state ?? {}));
	const registry: ComponentRegistry = Object.fromEntries(
		componentNames.map((name) => [name, CatalogElement])
	);
	setContext('pico-json-render-sender', () => $sender);
	setContext('pico-json-render-images', (source: string) => $imageResolver?.(source));

	const handlers = {
		sendMessage: (params: Record<string, unknown> | undefined) => {
			const message = params?.message;

			if (typeof message === 'string') $sender?.(message);
		}
	};
</script>

<div class="pico-json-render">
	<JsonUIProvider {handlers} {store}>
		<Renderer {registry} {spec} />
	</JsonUIProvider>
</div>

<style>
	.pico-json-render {
		padding: 0.875rem;
		color: var(--foreground);
		font-family: var(--font-sans, system-ui, sans-serif);
		overflow-wrap: anywhere;
	}
</style>
