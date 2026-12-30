<script lang="ts">
	import { Settings2, UserRound } from '@lucide/svelte';
	import { DialogSettingsChat } from '$lib/components/app';
	import { usePicoProfile } from '$lib/hooks/use-pico-profile.svelte';
	import { identityDisplay } from '$lib/stores/pico-identity-display.svelte';
	const account = usePicoProfile();
	let open = $state(false);
	const name = $derived(account.profile?.name);

	export function greetingName() {
		return identityDisplay.discreet ? undefined : name?.split(/\s+/)[0];
	}
</script>

<button
	aria-label={name ? 'Open settings for ' + name : 'Open chat settings'}
	class="account flex items-center gap-2 rounded-full border bg-background px-2 py-1.5 shadow-sm hover:bg-muted"
	onclick={() => (open = true)}
	type="button"
>
	{#if name}<span
			aria-hidden="true"
			class="grid size-7 shrink-0 place-items-center rounded-full bg-lime-200 text-sm font-semibold text-zinc-900"
			>{Array.from(name)[0].toUpperCase()}</span
		>

		{#if !identityDisplay.discreet}<span class="name truncate text-sm font-medium">{name}</span
			>{/if}
	{:else}<UserRound size={18} /><span class="name text-sm">Settings</span>{/if}

	<Settings2 class="gear text-muted-foreground" size={16} />
</button>
<DialogSettingsChat bind:open />

<style>
	.account {
		position: fixed;
		z-index: 8;
		right: 18px;
		bottom: max(18px, env(safe-area-inset-bottom));
		max-width: min(190px, calc((100vw - 1030px) / 2));
		min-height: 44px;
	}
	@media (max-width: 1360px) {
		.account {
			top: calc(var(--chat-tabs-offset, 0px) + 6px);
			right: 68px;
			bottom: auto;
			max-width: 155px;
		}
	}
	@media (max-width: 767px) {
		.account {
			display: none;
		}
	}
	@media (min-width: 768px) and (max-width: 800px) {
		.account {
			top: calc(var(--chat-tabs-offset, 0px) + 11px);
			right: 60px;
			width: 40px;
			min-height: 40px;
			padding: 4px;
			justify-content: center;
		}
		.name,
		.account :global(.gear) {
			display: none;
		}
	}
</style>
