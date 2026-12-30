<script lang="ts">
	import { ImageOff } from '@lucide/svelte';
	import { readPersonalFile } from '$lib/services/personal-files';

	let { large = false, name, path }: { path: string; name: string; large?: boolean } = $props();
	let element: HTMLDivElement;
	let url = $state<string>();
	let failed = $state(false);

	$effect(() => {
		const current = path;
		const controller = new AbortController();

		let objectURL: string | undefined;

		url = undefined;
		failed = false;

		const observer = new IntersectionObserver(
			([entry]) => {
				if (!entry.isIntersecting || controller.signal.aborted) return;

				observer.disconnect();
				void readPersonalFile(current, controller.signal)
					.then((blob) => {
						if (controller.signal.aborted) return;

						if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(blob.type)) {
							failed = true;

							return;
						}

						objectURL = URL.createObjectURL(blob);
						url = objectURL;
					})
					.catch(() => {
						if (!controller.signal.aborted) failed = true;
					});
			},
			{ rootMargin: '120px' }
		);

		observer.observe(element);

		return () => {
			controller.abort();
			observer.disconnect();

			if (objectURL) URL.revokeObjectURL(objectURL);
		};
	});
</script>

<div
	bind:this={element}
	class="flex min-h-0 items-center justify-center overflow-hidden rounded-lg bg-muted {large
		? 'h-full w-full'
		: 'aspect-square'}"
>
	{#if failed}
		<span class="flex flex-col items-center gap-1 text-xs text-muted-foreground"
			><ImageOff class="size-5" />Preview unavailable</span
		>
	{:else if url}
		<img
			alt={name}
			class="h-full w-full {large ? 'object-contain' : 'object-cover'}"
			onerror={() => (failed = true)}
			src={url}
		/>
	{:else}
		<span
			aria-label="Loading image"
			class="size-5 animate-spin rounded-full border-2 border-current border-t-transparent text-muted-foreground"
		></span>
	{/if}
</div>
