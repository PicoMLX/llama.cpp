<script lang="ts">
	import { Maximize2, X } from '@lucide/svelte';
	import type { AppDisplayContext, AppDisplayMode } from '$lib/utils/pico-app-frame';
	import type { Snippet } from 'svelte';

	let {
		children,
		label,
		onDisplayChange,
		preferredWidth
	}: {
		children: Snippet;
		label: string;
		preferredWidth?: number;
		onDisplayChange: (context: AppDisplayContext) => void;
	} = $props();
	let wrapper = $state<HTMLDivElement>();
	let dialog = $state<HTMLDialogElement>();
	let control = $state<HTMLButtonElement>();
	let expanded = $state(false);
	let paneWidth = $state(0);
	let windowWidth = $state(0);
	const canExpand = $derived(
		preferredWidth !== undefined &&
			windowWidth >= preferredWidth &&
			paneWidth > 0 &&
			paneWidth < preferredWidth
	);

	export function displayContext(): AppDisplayContext {
		return {
			availableDisplayModes: canExpand || expanded ? ['inline', 'fullscreen'] : ['inline'],
			displayMode: expanded ? 'fullscreen' : 'inline'
		};
	}

	export function requestDisplayMode(mode: AppDisplayMode): AppDisplayMode {
		if (mode === 'inline' && expanded) closeApp();
		else if (mode === 'fullscreen' && canExpand && !expanded) expandApp();

		return expanded ? 'fullscreen' : 'inline';
	}

	$effect(() => onDisplayChange(displayContext()));

	function expandApp() {
		if (!wrapper || !dialog || !control) return;

		// Keep the chat's scroll position while the existing frame moves to the top layer.
		wrapper.style.minHeight = `${wrapper.getBoundingClientRect().height}px`;
		dialog.close();
		dialog.showModal();
		expanded = true;
		control.focus({ preventScroll: true });
	}

	function closeApp() {
		if (!wrapper || !dialog || !control) return;

		dialog.close();
		dialog.open = true;
		expanded = false;
		wrapper.style.minHeight = '';
		const target = control.getClientRects().length ? control : dialog.querySelector('iframe');

		target?.focus({ preventScroll: true });
	}
</script>

<svelte:window bind:innerWidth={windowWidth} />

{#if preferredWidth}
	<div bind:clientWidth={paneWidth} bind:this={wrapper} class="app-frame wide">
		<dialog
			bind:this={dialog}
			style:--preferred-width={`${preferredWidth}px`}
			aria-label={label}
			oncancel={(event) => {
				event.preventDefault();
				closeApp();
			}}
			open
		>
			<div class:available={canExpand} class="controls">
				<button
					bind:this={control}
					aria-expanded={expanded}
					class="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
					onclick={() => (expanded ? closeApp() : expandApp())}
					type="button"
				>
					{#if expanded}
						<X aria-hidden="true" size={14} /> Close {label}
					{:else}
						<Maximize2 aria-hidden="true" size={14} /> Expand {label}
					{/if}
				</button>
			</div>

			{@render children()}
		</dialog>
	</div>
{:else}
	<div class="app-frame">{@render children()}</div>
{/if}

<style>
	@container pico-app-row (min-width: 0px) {
		.app-frame {
			--app-width: min(100cqi, 64rem);
			width: var(--app-width);
			margin-inline: calc((100% - var(--app-width)) / 2);
		}

		.app-frame.wide {
			--app-width: 100cqi;
		}
	}

	dialog {
		position: static;
		inset: auto;
		width: 100%;
		max-width: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: transparent;
		color: inherit;
	}

	.controls {
		display: none;
		justify-content: flex-end;
		padding: 0.25rem;
	}

	.app-frame:has(:global(iframe:not([hidden]))) .controls.available {
		display: flex;
	}

	dialog:modal {
		position: fixed;
		inset: 0;
		width: max(var(--preferred-width), min(82rem, 100% - 2rem));
		max-width: 100%;
		max-height: calc(100dvh - 1rem);
		margin: auto;
		overflow: hidden;
		border-radius: 0.875rem;
		background: var(--background);
		color: var(--foreground);
		box-shadow: 0 12px 56px rgb(0 0 0 / 22%);
	}

	dialog:modal::backdrop {
		background: rgb(0 0 0 / 38%);
	}

	dialog:modal .controls {
		display: flex;
	}

	dialog:modal :global(iframe) {
		display: block;
		max-height: calc(100dvh - 4rem);
	}
</style>
