<script lang="ts">
	import { AudioLines, Hand, Mic, MicOff, PhoneOff } from '@lucide/svelte';
	import { type CallState, LiveCall } from '$lib/services/pico-live';
	import { settingsStore } from '$lib/stores';
	import { onDestroy } from 'svelte';

	let { disabled, model }: { model: string; disabled: boolean } = $props();
	let dialog: HTMLDialogElement;
	let call: LiveCall | undefined;
	let status = $state<CallState>('Connecting');
	let muted = $state(false);
	let failure = $state('');
	let caption = $state('');
	const ready = $derived(status === 'Listening' || status === 'Speaking');

	function begin() {
		if (call) return;

		status = 'Connecting';
		failure = caption = '';
		muted = false;
		dialog.showModal();
		call = new LiveCall(
			(state) => (status = state),
			(delta, reset) => (caption = ((reset ? '' : caption) + delta).slice(-400)),
			(message) => (failure = message)
		);
		void call.start(model, settingsStore.config.apiKey?.toString() ?? '');
	}
	function end() {
		call?.stop();
		call = undefined;
		dialog?.close();
	}
	onDestroy(end);
</script>

<svelte:window onpagehide={end} />
<button
	aria-label="Start a voice conversation"
	class="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground hover:bg-accent disabled:opacity-50"
	{disabled}
	onclick={begin}
	title="Start a voice conversation"
	type="button"><AudioLines size={19} /></button
>
<dialog
	bind:this={dialog}
	aria-label="Voice conversation"
	class="m-auto w-[min(24rem,92vw)] rounded-3xl border border-border bg-background p-6 text-center text-foreground shadow-xl backdrop:bg-black/40"
	oncancel={end}
>
	<div class="mb-6 truncate text-sm text-muted-foreground">{model.split('/').pop()}</div>

	<div
		class:talking={status === 'Speaking' && !failure}
		class="mx-auto flex size-20 items-center justify-center rounded-full bg-secondary"
	>
		{#if muted}<MicOff size={34} />{:else}<AudioLines size={38} />{/if}
	</div>

	<h2 aria-live="polite" class="mt-4 text-lg font-semibold">
		{failure ? 'Voice unavailable' : muted && status === 'Listening' ? 'Microphone muted' : status}
	</h2>

	<p class="my-4 min-h-16 text-sm text-muted-foreground">
		{failure ||
			caption ||
			'You can interrupt by speaking. This call stays out of your chat history.'}
	</p>

	<div class="flex items-center justify-center gap-5">
		{#if ready && !failure}
			<button
				aria-pressed={muted}
				class="control"
				onclick={() => {
					muted = !muted;
					call?.mute(muted);
				}}
				type="button"
				>{#if muted}<MicOff />{:else}<Mic />{/if}{muted ? 'Unmute' : 'Mute'}</button
			>

			<button class="control" onclick={() => call?.interrupt()} type="button"
				><Hand />Interrupt</button
			>
		{/if}

		<button class="control hangup" onclick={end} type="button"
			><PhoneOff />{failure ? 'Close' : 'End call'}</button
		>
	</div>
</dialog>

<style>
	.control {
		display: grid;
		justify-items: center;
		gap: 0.4rem;
		font-size: 0.75rem;
		min-width: 4rem;
		padding: 0.65rem;
		border-radius: 1rem;
		background: var(--secondary);
	}
	.control:hover {
		filter: brightness(0.9);
	}
	.hangup {
		background: #be2941;
		color: white;
	}
	.talking {
		background: #147a61;
		color: white;
	}
	@media (prefers-reduced-motion: no-preference) {
		.talking {
			animation: pulse 1.2s ease-in-out infinite alternate;
		}
		@keyframes pulse {
			to {
				box-shadow: 0 0 0 10px #147a6122;
			}
		}
	}
</style>
