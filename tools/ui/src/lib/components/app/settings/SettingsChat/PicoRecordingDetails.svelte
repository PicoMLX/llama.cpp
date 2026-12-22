<script lang="ts">
	import { API_PICO_RECORDING_NOTICE } from '$lib/constants';
	import { chatStorageStore, serverStore, settingsStore } from '$lib/stores';
	import type { ApiRecordingNotice } from '$lib/types';
	import { apiFetch } from '$lib/utils/api-fetch';
	import { picoAccountScope } from '$lib/utils/pico-account';

	const scope = $derived(picoAccountScope(String(settingsStore.config.apiKey ?? '')));
	let record = $state<{ scope: string; text: string }>();
	$effect(() => {
		const current = scope;

		record = undefined;

		if (!serverStore.isPicoServer) return;

		const controller = new AbortController();

		void apiFetch<ApiRecordingNotice>(API_PICO_RECORDING_NOTICE, {
			cache: 'no-store',
			signal: controller.signal
		})
			.then((value) => {
				if (
					!controller.signal.aborted &&
					current === scope &&
					['off', 'full', 'without_accounts'].includes(value?.mode) &&
					typeof value.text === 'string' &&
					value.text.trim()
				)
					record = { scope: current, text: value.text };
			})
			.catch(() => {
				/* Unknown, including older servers. */
			});

		return () => controller.abort();
	});
</script>

<div class="space-y-4 text-sm">
	<div>
		<h3 class="mb-1 font-medium">Continue on another device</h3>

		{#if chatStorageStore.isServer}
			<p>
				Open this Pico Server address on a device that can reach it. Sign in with the same account
				to see your saved chats.
			</p>
		{:else}
			<p>
				These chats stay in this browser. {chatStorageStore.available
					? 'Choosing Pico Server saves future chats there. Existing chats stay here.'
					: 'Ask the server owner about account access to sync new chats.'}
			</p>
		{/if}
	</div>

	<div class="rounded-xl bg-muted p-4">
		<h3 class="mb-1 font-medium">What this server records</h3>

		<p>
			{record?.scope === scope
				? record.text
				: 'Recording information is unavailable. Check with the server owner before sharing sensitive information.'}
		</p>
	</div>
</div>
