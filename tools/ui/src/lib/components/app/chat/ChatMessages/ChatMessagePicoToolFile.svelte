<script lang="ts">
	import SaveToMyDocuments from '../SaveToMyDocuments.svelte';
	import { Download, Eye, File as FileIcon, RotateCw } from '@lucide/svelte';
	import { base } from '$app/paths';
	import { ActionIcon } from '$lib/components/app';
	import type { PicoToolFile } from '$lib/types';
	import { formatFileSize, getAuthHeaders, getFileTypeLabel, picoToolFilePath } from '$lib/utils';
	import { picoDocumentPreviewPath } from '$lib/utils/pico-tools';
	import { onDestroy } from 'svelte';

	interface Props {
		/** Where a reader of someone else's chat gets the bytes, in place of `conversationId`. */
		contentPath?: string;
		conversationId?: string;
		file: PicoToolFile;
	}

	let { contentPath, conversationId, file }: Props = $props();

	// Pictures, video and sound show in the chat; anything else is a card that downloads on request.
	const kind = $derived(
		file.mime_type.startsWith('image/')
			? 'image'
			: file.mime_type.startsWith('video/')
				? 'video'
				: file.mime_type.startsWith('audio/')
					? 'audio'
					: 'other'
	);
	const path = $derived(
		contentPath ?? (conversationId ? picoToolFilePath(conversationId, file.id) : undefined)
	);
	let element = $state<HTMLDivElement>();
	let status = $state<'idle' | 'loading' | 'ready' | 'missing' | 'failed'>('idle');
	let url = $state<string>();
	let pending: Promise<string | undefined> | undefined;
	const controller = new AbortController();

	/** The file's bytes as a blob URL, fetched once with the access key: the route needs it, so no plain `src` can. */
	function load(): Promise<string | undefined> {
		pending ??= fetchFile().finally(() => (pending = undefined));

		return pending;
	}

	async function fetchFile(): Promise<string | undefined> {
		if (url) return url;

		// Pico Server keeps the files of chats it stores; a message outside one has nothing to fetch.
		if (!path) {
			status = 'missing';

			return undefined;
		}

		status = 'loading';

		try {
			const response = await fetch(`${base}${path}`, {
				headers: getAuthHeaders(),
				signal: controller.signal
			});

			if (!response.ok) {
				status = response.status === 404 ? 'missing' : 'failed';

				return undefined;
			}

			const blob = await response.blob();

			// Gone meanwhile: a URL made now would never be released.
			if (controller.signal.aborted) return undefined;

			url = URL.createObjectURL(blob);
			status = 'ready';

			return url;
		} catch {
			if (!controller.signal.aborted) status = 'failed';

			return undefined;
		}
	}

	const previewPath = $derived(conversationId && picoDocumentPreviewPath(conversationId, file));
	let preview = $state<{ path: string; text: string }>();
	let previewing = $state(false);

	async function togglePreview() {
		const path = previewPath;

		if (!path || previewing) return;

		if (preview?.path === path) {
			preview = undefined;

			return;
		}

		previewing = true;
		try {
			const response = await fetch(base + path, {
				cache: 'no-store',
				headers: getAuthHeaders(),
				signal: controller.signal
			});

			if (!response.ok) throw new Error();

			const { text } = await response.json();

			if (typeof text !== 'string' || !text) throw new Error();

			preview = { path, text };
		} catch {
			preview = { path, text: 'No text preview available. Download the original to open it.' };
		} finally {
			previewing = false;
		}
	}

	async function download() {
		const href = await load();

		if (!href) return;

		const link = document.createElement('a');

		link.href = href;
		link.download = file.name;
		link.click();
	}

	// Media loads as it comes into view, so a long chat doesn't fetch every file it ever showed.
	$effect(() => {
		if (kind === 'other' || !element) return;

		const observer = new IntersectionObserver(
			(entries) => {
				if (!entries.some((entry) => entry.isIntersecting)) return;

				observer.disconnect();
				void load();
			},
			{ rootMargin: '200px' }
		);

		observer.observe(element);

		return () => observer.disconnect();
	});

	onDestroy(() => {
		controller.abort();

		if (url) URL.revokeObjectURL(url);
	});
</script>

<div bind:this={element} class="max-w-full" data-pico-file={file.id}>
	{#if status === 'ready' && url && kind !== 'other'}
		{#if kind === 'image'}
			<img
				alt={file.name}
				class="max-h-[60vh] max-w-full rounded-lg border object-contain"
				src={url}
			/>
		{:else if kind === 'video'}
			<video class="max-h-[60vh] max-w-full rounded-lg" controls src={url}>
				<track kind="captions" src="" />
			</video>
		{:else}
			<audio class="w-80 max-w-full" controls src={url}></audio>
		{/if}

		{#if file.saved_to_images === true}
			<p class="mt-1 text-xs text-muted-foreground">Saved a copy to My Files / Images</p>
		{:else if file.saved_to_images === false}
			<p class="mt-1 text-xs text-destructive" role="status">
				Could not save to Images. Download this copy before deleting the chat.
			</p>
		{/if}

		<div class="mt-1 flex max-w-full flex-wrap items-center gap-1 text-xs text-muted-foreground">
			<span class="truncate">{file.name}</span>

			{#if conversationId}
				<SaveToMyDocuments {conversationId} fileId={file.id} name={file.name} />
			{/if}

			<ActionIcon
				ariaLabel="Download {file.name}"
				icon={Download}
				onclick={download}
				tooltip="Download"
			/>
		</div>
	{:else}
		<div
			class="flex w-72 max-w-full flex-wrap items-center gap-3 rounded-lg border bg-muted/50 p-3"
		>
			<FileIcon class="h-5 w-5 shrink-0 text-muted-foreground" />

			<div class="min-w-0 flex-1">
				<div class="truncate text-sm font-medium text-foreground">{file.name}</div>

				<div class="text-xs text-muted-foreground">
					{#if status === 'missing'}
						File not in this chat
					{:else if status === 'failed'}
						Couldn't load this file
					{:else}
						{getFileTypeLabel(file.mime_type)} · {formatFileSize(file.bytes)}
					{/if}
				</div>
			</div>

			{#if path && kind === 'other' && status !== 'missing'}
				{#if previewPath}
					<ActionIcon
						ariaLabel="Toggle text preview of {file.name}"
						disabled={previewing}
						icon={Eye}
						onclick={togglePreview}
						tooltip="Text preview"
					/>
				{/if}

				{#if conversationId}
					<SaveToMyDocuments {conversationId} fileId={file.id} name={file.name} />
				{/if}
			{/if}

			{#if status === 'failed'}
				<ActionIcon
					ariaLabel="Load {file.name} again"
					icon={RotateCw}
					onclick={() => void load()}
					tooltip="Try again"
				/>
			{:else if kind === 'other' && status !== 'missing'}
				<ActionIcon
					ariaLabel="Download {file.name}"
					disabled={status === 'loading'}
					icon={Download}
					onclick={download}
					tooltip="Download"
				/>
			{/if}
		</div>

		{#if previewing}
			<p class="mt-2 text-sm text-muted-foreground" role="status">Preparing text preview...</p>
		{:else if preview && preview.path === previewPath}
			<textarea
				aria-label="Text preview of {file.name}"
				class="mt-2 h-64 w-full resize-y rounded-lg border bg-background p-3 font-sans text-sm"
				readonly
				value={preview.text}
			></textarea>
		{/if}
	{/if}
</div>
