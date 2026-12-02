<script lang="ts">
	import { base } from '$app/paths';
	import { ServerLoadingSplash } from '$lib/components/app';
	import { APP_NAME } from '$lib/constants';
	import { t } from '$lib/i18n';
	import { serverStore, settingsStore } from '$lib/stores';

	const dashboardUrl = base + '/dashboard/?embedded=1';
	let frame = $state<HTMLIFrameElement>();
	let apiKey = $derived(String(settingsStore.config.apiKey ?? '').trim());
	let checkingAccess = $derived(
		serverStore.dashboardAvailable === null &&
			(serverStore.isPicoServer || (!serverStore.props && !serverStore.error))
	);

	function connectDashboard() {
		const dashboard = frame?.contentWindow;

		if (!dashboard || serverStore.dashboardAvailable !== true) return;

		try {
			if (dashboard.location.href !== new URL(dashboardUrl, window.location.href).href) return;

			dashboard.postMessage(
				{ token: apiKey, type: 'pico:dashboard-connect' },
				window.location.origin
			);
		} catch {
			// The frame may have navigated away before this load event.
		}
	}
</script>

<svelte:head>
	<title>{t('pico.dashboard.title')} - {APP_NAME}</title>
</svelte:head>

<main class="h-dvh min-w-0 pt-16 md:pt-0">
	{#if serverStore.dashboardAvailable === true}
		{#key apiKey}
			<iframe
				bind:this={frame}
				class="block h-full w-full border-0"
				onload={connectDashboard}
				referrerpolicy="no-referrer"
				src={dashboardUrl}
				title={t('pico.dashboard.title')}
			></iframe>
		{/key}
	{:else if checkingAccess}
		<ServerLoadingSplash />
	{:else}
		<div class="flex h-full items-center justify-center px-4 text-center">
			<h1 class="text-base font-semibold">{t('pico.dashboard.unavailable')}</h1>
		</div>
	{/if}
</main>
