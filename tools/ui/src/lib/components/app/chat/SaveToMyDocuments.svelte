<script lang="ts">
	import { Check, FolderPlus, LoaderCircle } from '@lucide/svelte';
	import { ActionIcon } from '$lib/components/app';
	import { API_CONVERSATIONS } from '$lib/constants';
	import { serverStore } from '$lib/stores/server.svelte';
	import { ApiError, apiFetch } from '$lib/utils/api-fetch';
	import { uuid } from '$lib/utils/uuid';
	import { toast } from 'svelte-sonner';

	interface Props {
		name: string;
		original?: File;
		conversationId?: string;
		fileId?: string;
	}

	let { name, original, conversationId, fileId }: Props = $props();
	const supported = $derived(
		name.lastIndexOf('.') > 0 &&
			serverStore.props?.save_to_my_documents?.includes(
				name.slice(name.lastIndexOf('.') + 1).toLowerCase()
			)
	);
	let saving = $state(false);
	let saved = $state(false);
	let key: string | undefined;
	const label = $derived(
		saved ? 'Saved to My Documents' : saving ? 'Saving…' : 'Save to My Documents'
	);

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
		key ??= uuid();
		try {
			const copy = await apiFetch<{ name: string }>(path, {
				authOnly: true,
				body,
				headers: { 'Idempotency-Key': key },
				method: 'POST'
			});
			saved = true;
			toast.success(`Saved “${copy.name}” to My Documents.`);
		} catch (error) {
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
			saving = false;
		}
	}
</script>

{#if supported}
	{#if original}
		<button
			type="button"
			class="mb-3 flex items-center gap-1 text-sm underline"
			disabled={saving || saved}
			onclick={save}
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
{/if}
