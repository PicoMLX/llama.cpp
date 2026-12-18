<script lang="ts">
	import { Check, FolderPlus, LoaderCircle } from '@lucide/svelte';
	import { ActionIcon } from '$lib/components/app';
	import { API_CONVERSATIONS } from '$lib/constants';
	import { serverStore } from '$lib/stores/server.svelte';
	import { settingsStore } from '$lib/stores/settings/index.svelte';
	import { ApiError, apiFetch } from '$lib/utils/api-fetch';
	import { uuid } from '$lib/utils/uuid';
	import { toast } from 'svelte-sonner';

	const indexLabels = {
		disabled: 'Document search is off',
		empty: 'No searchable content',
		failed: 'Indexing failed',
		indexed: 'Indexed',
		indexing: 'Indexing…',
		paused: 'Indexing paused',
		removed: 'Saved copy changed or removed',
		unavailable: 'Indexing status unavailable',
		waiting_for_server: 'Waiting for document server'
	};
	type IndexStatus = keyof typeof indexLabels;
	type Receipt = { key: string; account?: string; controller: AbortController };

	interface Props {
		name: string;
		original?: File;
		conversationId?: string;
		fileId?: string;
	}

	let { conversationId, fileId, name, original }: Props = $props();
	const supported = $derived(
		name.lastIndexOf('.') > 0 &&
			serverStore.props?.save_to_my_documents?.includes(
				name.slice(name.lastIndexOf('.') + 1).toLowerCase()
			)
	);
	let saving = $state(false);
	let saved = $state(false);
	let receipt = $state.raw<Receipt>();
	let indexStatus = $state<IndexStatus>();
	let canRefresh = $state(false);
	let timer: number | undefined;
	const account = $derived(settingsStore.config.apiKey?.toString().trim());
	const label = $derived(
		saved ? 'Saved to My Documents' : saving ? 'Saving…' : 'Save to My Documents'
	);

	$effect(() => {
		const active = receipt;

		if (!active) return;

		if (active.account !== account) {
			receipt = undefined;
			saving = saved = canRefresh = false;
			indexStatus = undefined;

			return;
		}

		return () => {
			active.controller.abort();
			window.clearTimeout(timer);
		};
	});

	function current(active: Receipt) {
		return active === receipt && active.account === account && !active.controller.signal.aborted;
	}

	function showStatus(active: Receipt, status: IndexStatus, attempt = 0) {
		indexStatus = Object.hasOwn(indexLabels, status) ? status : 'unavailable';

		if ((indexStatus === 'indexing' || indexStatus === 'waiting_for_server') && attempt < 10) {
			timer = window.setTimeout(
				() => checkStatus(active, attempt + 1),
				Math.min(1000 * 2 ** attempt, 15000)
			);
		} else {
			canRefresh =
				indexStatus !== 'indexed' && indexStatus !== 'removed' && indexStatus !== 'empty';
		}
	}

	async function checkStatus(active: Receipt, attempt = 0) {
		if (!current(active)) return;

		canRefresh = false;
		try {
			const { index_status } = await apiFetch<{ index_status: IndexStatus }>(
				`/v1/pico/documents/saves/${active.key}/status`,
				{
					authOnly: true,
					cache: 'no-store',
					signal: AbortSignal.any([active.controller.signal, AbortSignal.timeout(10000)])
				}
			);

			if (current(active)) showStatus(active, index_status, attempt);
		} catch {
			// A lost status reply never invalidates the completed save.
			if (current(active)) showStatus(active, 'unavailable');
		}
	}

	async function save() {
		if (saving || saved || !supported) return;

		if (
			!window.confirm(
				`Save “${name}” to My Documents? The copy stays there if you delete this chat.`
			)
		)
			return;

		let path: string;
		let body: FormData | undefined;

		if (original) {
			path = '/v1/pico/documents/import';
			body = new FormData();
			// The preview may be converted text or a compressed image.
			body.append('file', original);
		} else if (conversationId && fileId) {
			path = `${API_CONVERSATIONS.CONVERSATIONS}/${encodeURIComponent(conversationId)}/files/${encodeURIComponent(fileId)}/save_to_documents`;
		} else {
			return;
		}

		saving = true;
		const active = (receipt ??= { account, controller: new AbortController(), key: uuid() });

		try {
			const copy = await apiFetch<{ name: string; index_status?: IndexStatus }>(path, {
				authOnly: true,
				body,
				headers: { 'Idempotency-Key': active.key },
				method: 'POST',
				signal: active.controller.signal
			});

			if (!current(active)) return;

			saved = true;
			toast.success(`Saved “${copy.name}” to My Documents.`);

			if (copy.index_status) showStatus(active, copy.index_status);
		} catch (error) {
			if (!current(active)) return;

			const status = error instanceof ApiError ? error.status : 0;

			toast.error(
				status === 507
					? 'Free up space on the server and try again.'
					: status === 413
						? 'Documents must be 64 MiB or smaller.'
						: status === 404
							? 'This file is no longer available in the chat.'
							: 'Could not save to My Documents. Please try again.'
			);
		} finally {
			if (current(active)) saving = false;
		}
	}
</script>

{#if supported}
	{#if original}
		<button
			class="mb-3 flex items-center gap-1 text-sm underline"
			disabled={saving || saved}
			onclick={save}
			type="button"
		>
			{label}
		</button>
	{:else}
		<ActionIcon
			ariaLabel={label}
			disabled={saving || saved}
			icon={saved ? Check : saving ? LoaderCircle : FolderPlus}
			onclick={save}
			tooltip={label}
		/>
	{/if}

	{#if indexStatus}
		<div
			class={original
				? 'mb-3 text-center text-sm'
				: 'order-last basis-full text-xs text-muted-foreground'}
		>
			<span aria-atomic="true" role="status">
				<span class="sr-only">{name} — </span>{indexLabels[indexStatus]}
			</span>

			{#if canRefresh}
				<button
					class="ml-1 underline"
					onclick={() => receipt && checkStatus(receipt)}
					type="button"
				>
					Check again
				</button>
			{/if}
		</div>
	{/if}
{/if}
