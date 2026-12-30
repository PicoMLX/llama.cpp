<script lang="ts">
	import PersonalImage from './PersonalImage.svelte';
	import {
		ChevronLeft,
		ChevronRight,
		Download,
		File,
		FileImage,
		Folder,
		FolderOpen,
		Images,
		RefreshCw,
		Search,
		Trash2,
		Upload,
		X
	} from '@lucide/svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import {
		deletePersonalFile,
		listPersonalFiles,
		type PersonalEntry,
		type PersonalPage,
		readPersonalFile
	} from '$lib/services/personal-files';
	import { serverStore } from '$lib/stores/server.svelte';
	import { settingsStore } from '$lib/stores/settings/index.svelte';
	import { formatFileSize } from '$lib/utils';
	import { ApiError, apiFetch } from '$lib/utils/api-fetch';
	import { uuid } from '$lib/utils/uuid';
	import { onDestroy } from 'svelte';

	let { onClose }: { onClose: () => void } = $props();
	let gallery = $state(false);
	let segments = $state<string[]>([]);
	let path = $derived(segments.join('/'));
	let query = $state('');
	let offset = $state(0);
	let revision = $state(0);
	let page = $state.raw<PersonalPage>();
	const emptyGalleryMessage =
		'Ask a chat model to draw a picture. Generated images stay here even after you delete the chat.';
	const folderLabels: Record<string, string> = {
		Documents: 'Uploads and files saved from chats',
		Downloads: 'Files in your personal Downloads folder',
		Images: 'Generated pictures stay here after you delete a chat'
	};
	let loading = $state(true);
	let failed = $state(false);
	let selected = $state.raw<PersonalEntry>();
	let message = $state('');
	let pending = $state(false);
	let cancelDelete = $state<HTMLButtonElement | null>(null);
	let removal = $state.raw<{ account?: string; etag: string; path: string }>();
	let picker = $state<HTMLInputElement>();
	const account = $derived(settingsStore.config.apiKey?.toString().trim());
	let receipt: { file: globalThis.File; key: string; account?: string } | undefined;
	const lifecycle = new AbortController();
	const extensions: string[] = $derived(serverStore.props?.save_to_my_documents ?? []);
	const date = new Intl.DateTimeFormat(undefined, {
		day: 'numeric',
		month: 'short',
		year: 'numeric'
	});

	onDestroy(() => lifecycle.abort());

	function navigate(parts: string[], grid = false) {
		selected = undefined;
		segments = parts;
		gallery = grid;
		offset = 0;
		query = '';
		message = '';
	}

	$effect(() => {
		const controller = new AbortController();
		const folder = path;
		const search = query.trim();
		const start = offset;
		const pictures = gallery;

		// Refresh even when the directory and search stay the same.
		void revision;
		page = undefined;
		failed = false;
		loading = true;
		const timer = window.setTimeout(
			async () => {
				try {
					const result = await listPersonalFiles(
						folder,
						search,
						start,
						pictures,
						controller.signal
					);

					if (controller.signal.aborted) return;

					if (start && !result.entries.length) offset = 0;
					else page = result;
				} catch {
					if (!controller.signal.aborted) failed = true;
				} finally {
					if (!controller.signal.aborted) loading = false;
				}
			},
			search ? 200 : 0
		);

		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	});

	function locationOf(file: PersonalEntry) {
		return [...segments, file.name].join('/');
	}

	function previewable(file: PersonalEntry) {
		return file.mimeType?.startsWith('image/') && (file.bytes ?? 0) <= (page?.maxBytes ?? 0);
	}

	function askToDelete(file: PersonalEntry) {
		if (pending || file.directory || !file.etag) return;

		removal = { account, etag: file.etag, path: locationOf(file) };
	}

	async function confirmDelete() {
		const target = removal;

		if (!target || pending || target.account !== account || lifecycle.signal.aborted) return;

		pending = true;
		message = '';
		try {
			await deletePersonalFile(target.path, target.etag, lifecycle.signal);
			message = 'File deleted.';
		} catch (error) {
			message =
				error instanceof ApiError && [404, 409, 412].includes(error.status)
					? 'The file changed or was moved. Check the refreshed list.'
					: 'Could not confirm deletion. Check the refreshed list.';
		} finally {
			pending = false;
			removal = undefined;
			selected = undefined;
			revision++;
		}
	}

	async function download(file: PersonalEntry) {
		if (pending) return;

		message = '';
		pending = true;
		try {
			const blob = await readPersonalFile(locationOf(file), lifecycle.signal);

			if (lifecycle.signal.aborted) return;

			const url = URL.createObjectURL(blob);
			const link = document.createElement('a');

			link.download = file.name;
			link.href = url;
			link.click();
			window.setTimeout(() => URL.revokeObjectURL(url), 1000);
		} catch {
			message = 'Could not download this file. Refresh the list and try again.';
		} finally {
			pending = false;
		}
	}

	// Reselecting the same file creates a new File object.
	// Compare bounded chunks after a failed import to avoid replaying a receipt for an edited file.
	async function sameUpload(a: globalThis.File, b: globalThis.File): Promise<boolean> {
		if (a.name !== b.name || a.size !== b.size) return false;

		const chunk = 1024 * 1024;

		for (let i = 0; i < a.size; i += chunk) {
			if (lifecycle.signal.aborted) return false;

			const [left, right] = await Promise.all([
				a.slice(i, i + chunk).arrayBuffer(),
				b.slice(i, i + chunk).arrayBuffer()
			]);
			const bytes = new Uint8Array(right);

			if (
				left.byteLength !== right.byteLength ||
				new Uint8Array(left).some((v, j) => v !== bytes[j])
			)
				return false;
		}

		return true;
	}

	async function upload(picker: HTMLInputElement) {
		const file = picker.files?.[0];

		picker.value = '';

		if (!file || pending) return;

		if (!extensions.includes(file.name.split('.').pop()?.toLowerCase() ?? '')) {
			message = 'Choose a supported document or image.';

			return;
		}

		if (!file.size || file.size > (page?.maxBytes ?? 0)) {
			message = 'Choose a nonempty file up to 64 MiB.';

			return;
		}

		const owner = account;
		const body = new FormData();

		body.append('file', file);
		pending = true;
		message = 'Uploading to Documents...';
		try {
			const previous = receipt;
			const retry =
				previous && previous.account === owner && (await sameUpload(previous.file, file));

			if (lifecycle.signal.aborted || owner !== account) return;

			const key = retry && previous ? previous.key : uuid();

			receipt = { account: owner, file, key };
			const saved = await apiFetch<{ name: string }>('/v1/pico/documents/import', {
				authOnly: true,
				body,
				headers: { 'Idempotency-Key': key },
				method: 'POST',
				signal: lifecycle.signal
			});

			if (lifecycle.signal.aborted || owner !== account) return;

			receipt = undefined;
			navigate(['Documents']);
			revision++;
			message = 'Saved "' + saved.name + '" to Documents.';
		} catch (error) {
			message =
				error instanceof ApiError && error.status === 507
					? 'The server needs more free space.'
					: 'Could not upload this file. Please try again.';
		} finally {
			pending = false;
		}
	}
</script>

{#snippet fileActions(file: PersonalEntry)}
	<div class="flex shrink-0 items-center">
		<Button
			aria-label={'Download ' + file.name}
			disabled={pending || (file.bytes ?? 0) > (page?.maxBytes ?? 0)}
			onclick={() => void download(file)}
			size="icon"
			title={(file.bytes ?? 0) > (page?.maxBytes ?? 0)
				? 'Over the 64 MiB download limit'
				: 'Download'}
			variant="ghost"
		>
			<Download class="size-4" />
		</Button>

		{#if file.etag && !file.directory}
			<Button
				aria-label={'Delete ' + file.name}
				class="hover:text-destructive"
				disabled={pending}
				onclick={() => askToDelete(file)}
				size="icon"
				title="Delete file"
				variant="ghost"
			>
				<Trash2 class="size-4" />
			</Button>
		{/if}
	</div>
{/snippet}

<Dialog.Root
	onOpenChange={(open) => {
		if (!open) onClose();
	}}
	open
>
	<Dialog.Content
		class="flex! {path
			? 'h-[min(43rem,90dvh)]! w-[min(56rem,96vw)]!'
			: 'h-[min(29rem,90dvh)]! w-[min(40rem,96vw)]!'} max-w-none! flex-col gap-0 overflow-hidden rounded-2xl p-0 shadow-xl max-sm:h-dvh! max-sm:w-screen! max-sm:rounded-none"
	>
		<header class="flex items-center justify-between border-b border-border/60 px-4 py-3 sm:px-6">
			<div>
				<Dialog.Title class="flex items-center gap-2 text-lg font-semibold"
					><FolderOpen class="size-5" /> My Files</Dialog.Title
				>

				<Dialog.Description class="text-xs text-muted-foreground"
					>Private to your Pico account</Dialog.Description
				>
			</div>

			<div class="flex items-center gap-1">
				{#if !selected && !gallery && extensions.length}
					<input
						bind:this={picker}
						accept={extensions.map((ext) => '.' + ext).join(',')}
						hidden
						onchange={(event) => upload(event.currentTarget)}
						type="file"
					/>

					<Button
						disabled={pending || !page}
						onclick={() => picker?.click()}
						size="sm"
						variant="outline"
					>
						<Upload class="size-4" /> Upload<span class="hidden sm:inline"> to Documents</span>
					</Button>
				{/if}

				<Button aria-label="Close My Files" onclick={onClose} size="icon" variant="ghost"
					><X class="size-5" /></Button
				>
			</div>
		</header>

		{#if selected}
			{@const file = selected}
			<div class="flex min-w-0 items-center gap-2 p-3">
				<Button onclick={() => (selected = undefined)} size="sm" variant="ghost"
					><ChevronLeft class="size-4" />Back</Button
				>

				<span class="min-w-0 flex-1 truncate text-sm" title={file.name}>{file.name}</span>

				<span class="text-xs text-muted-foreground">{formatFileSize(file.bytes ?? 0)}</span>

				{@render fileActions(file)}
			</div>

			<div class="min-h-0 flex-1 px-4 pb-4">
				<PersonalImage large name={file.name} path={locationOf(file)} />
			</div>
		{:else}
			<div class="flex flex-wrap items-center gap-3 px-4 pt-4 sm:px-6">
				<div class="inline-flex rounded-lg bg-muted p-1">
					<Button
						aria-pressed={!gallery}
						class={!gallery ? 'bg-background shadow-sm' : ''}
						onclick={() => navigate([])}
						size="sm"
						variant={!gallery ? 'secondary' : 'ghost'}
					>
						<Folder class="size-4" /> Files
					</Button>

					<Button
						aria-pressed={gallery}
						class={gallery ? 'bg-background shadow-sm' : ''}
						onclick={() => navigate(['Images'], true)}
						size="sm"
						variant={gallery ? 'secondary' : 'ghost'}
					>
						<Images class="size-4" /> Gallery
					</Button>
				</div>

				<div class="ml-auto flex items-center gap-2 {path ? 'max-sm:order-3 max-sm:w-full' : ''}">
					{#if path}
						<label
							class="flex h-9 flex-1 items-center gap-2 rounded-lg border border-border px-3 focus-within:ring-2 focus-within:ring-ring"
						>
							<Search class="size-4 text-muted-foreground" />

							<input
								aria-label="Search this folder"
								class="min-w-0 w-full border-0! bg-transparent text-sm outline-none! shadow-none!"
								maxlength="60"
								oninput={(event) => {
									query = event.currentTarget.value;
									offset = 0;
								}}
								placeholder="Search this folder"
								type="search"
								value={query}
							/>
						</label>
					{/if}

					<Button aria-label="Refresh files" onclick={() => revision++} size="icon" variant="ghost"
						><RefreshCw class="size-4" /></Button
					>
				</div>
			</div>

			<div
				class="flex min-h-12 items-center gap-1 overflow-x-auto px-4 text-sm whitespace-nowrap sm:px-6"
			>
				{#if gallery}
					<span class="text-muted-foreground">Images - Newest first</span>
				{:else if !path}
					<span class="text-xs text-muted-foreground">Folders</span>
				{:else}
					<button class="rounded px-1 py-1 hover:bg-muted" onclick={() => navigate([])}
						>My Files</button
					>

					{#each segments as part, i (i)}
						<ChevronRight class="size-3 shrink-0 text-muted-foreground" />

						<button
							class="max-w-48 shrink-0 truncate rounded px-1 py-1 hover:bg-muted"
							onclick={() => navigate(segments.slice(0, i + 1))}
							title={part}>{part}</button
						>
					{/each}
				{/if}
			</div>

			<div aria-busy={loading} class="min-h-0 flex-1 overflow-y-auto px-4 pb-4 sm:px-6">
				{#if loading || failed || !page?.entries.length}
					<div
						class="flex h-full min-h-44 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border px-6 text-center"
					>
						{#if failed}
							<p role="alert">Could not open this folder.</p>

							<Button onclick={() => revision++} variant="outline">Retry</Button>
						{:else if loading}
							<p class="text-sm text-muted-foreground" role="status">Loading files...</p>
						{:else if query.trim()}
							<p>No matching files</p>

							<Button onclick={() => (query = '')} variant="outline">Clear search</Button>
						{:else if gallery}
							<Images class="size-9 text-muted-foreground" />

							<p class="font-medium">No images yet</p>

							<p class="max-w-xs text-sm text-muted-foreground">
								{emptyGalleryMessage}
							</p>
						{:else}
							<Folder class="size-9 text-muted-foreground" />

							<p>This folder is empty</p>
						{/if}
					</div>
				{:else if gallery}
					<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
						{#each page.entries as file (file.name)}
							<div class="group min-w-0">
								<button
									aria-label={'View ' + file.name}
									class="block w-full overflow-hidden rounded-lg text-left outline-offset-2 hover:opacity-90"
									disabled={!previewable(file)}
									onclick={() => (selected = file)}
								>
									{#if previewable(file) && (file.bytes ?? 0) <= 4194304}
										<PersonalImage name={file.name} path={locationOf(file)} />
									{:else}
										<span class="flex aspect-square items-center justify-center bg-muted text-xs"
											>{previewable(file) ? 'Open full image' : 'Over 64 MiB'}</span
										>
									{/if}
								</button>

								<div class="flex items-center justify-between gap-2 pt-1">
									<span class="truncate text-xs text-muted-foreground" title={file.name}
										>{file.name}</span
									>

									{@render fileActions(file)}
								</div>
							</div>
						{/each}
					</div>
				{:else}
					<ul class="divide-y divide-border/50 rounded-xl border border-border/60">
						{#each page.entries as file (file.name)}
							<li class="flex items-center gap-2 p-2 hover:bg-muted/50">
								<button
									aria-label={file.name}
									class="flex min-w-0 flex-1 items-center gap-3 rounded-md px-1 py-2 text-left text-sm disabled:cursor-default"
									disabled={!file.directory &&
										!previewable(file) &&
										(file.bytes ?? 0) > page.maxBytes}
									onclick={() => {
										if (file.directory) navigate([...segments, file.name]);
										else if (previewable(file)) selected = file;
										else void download(file);
									}}
								>
									<span class="grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
										{#if file.directory}
											<Folder class="size-5 fill-sky-500/20 text-sky-600 dark:text-sky-400" />
										{:else if file.mimeType?.startsWith('image/')}
											<FileImage class="size-5" />
										{:else}
											<File class="size-5" />
										{/if}
									</span>

									<span class="min-w-0 flex-1">
										<span class="block truncate font-medium" title={file.name}>{file.name}</span>

										{#if !path}
											<span class="mt-0.5 block text-xs text-muted-foreground"
												>{folderLabels[file.name]}</span
											>
										{/if}
									</span>

									{#if file.modified}
										<span class="hidden text-xs text-muted-foreground sm:block"
											>{date.format(file.modified * 1000)}</span
										>
									{/if}

									{#if !file.directory}
										<span class="w-20 text-right text-xs text-muted-foreground"
											>{formatFileSize(file.bytes ?? 0)}</span
										>
									{/if}
								</button>

								{#if file.directory}<ChevronRight
										class="mr-2 size-4 text-muted-foreground"
									/>{:else}{@render fileActions(file)}{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</div>

			{#if page && (offset || page.total > page.entries.length)}
				<footer
					class="flex items-center justify-between gap-2 border-t border-border/60 px-4 py-2 text-xs text-muted-foreground sm:px-6"
				>
					<span>{offset + 1}-{offset + page.entries.length} of {page.total}</span>

					<div class="flex gap-1">
						<Button
							disabled={!offset}
							onclick={() => (offset = Math.max(0, offset - 60))}
							size="sm"
							variant="ghost">Previous</Button
						>

						<Button
							disabled={offset + page.entries.length >= page.total}
							onclick={() => (offset += 60)}
							size="sm"
							variant="ghost">Next</Button
						>
					</div>
				</footer>
			{/if}
		{/if}

		<AlertDialog.Root
			onOpenChange={(open) => {
				if (!open && !pending) removal = undefined;
			}}
			open={!!removal}
		>
			<AlertDialog.Content
				class="sm:max-w-md"
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					cancelDelete?.focus();
				}}
			>
				<AlertDialog.Header>
					<AlertDialog.Title>Delete file?</AlertDialog.Title>

					<AlertDialog.Description class="min-w-0">
						<bdi class="mb-2 block font-medium break-all text-foreground">{removal?.path}</bdi>
						This permanently deletes the file from My Files. Any copies attached to chats will stay there.
					</AlertDialog.Description>
				</AlertDialog.Header>

				<AlertDialog.Footer>
					<AlertDialog.Cancel bind:ref={cancelDelete} disabled={pending}>Cancel</AlertDialog.Cancel>

					<Button
						disabled={pending || removal?.account !== account}
						onclick={confirmDelete}
						variant="destructive"
					>
						{pending ? 'Deleting...' : 'Delete'}
					</Button>
				</AlertDialog.Footer>
			</AlertDialog.Content>
		</AlertDialog.Root>

		{#if message}<p class="truncate px-4 pb-3 text-sm" role="status">{message}</p>{/if}
	</Dialog.Content>
</Dialog.Root>
