<script lang="ts">
	import { ToolSource } from '$lib/enums';
	import { callPicoAppTool, readPicoApp } from '$lib/services/pico-app.service';
	import { conversationsStore, settingsStore, toolsStore } from '$lib/stores';
	import type { ResponsesMcpCallItem } from '$lib/types';
	import { picoAccountScope } from '$lib/utils/pico-account';
	import { mountPicoApp } from '$lib/utils/pico-app-frame';
	import { untrack } from 'svelte';

	let { call, conversationId }: { call: ResponsesMcpCallItem; conversationId: string } = $props();
	let host = $state<HTMLDivElement>();
	let failed = $state(false);

	function enabled(name: string) {
		const prefs = conversationsStore.preferences;

		return (
			toolsStore.hasListedPicoTools &&
			call.pico_app_scope === picoAccountScope(settingsStore.config.apiKey?.toString() ?? '') &&
			conversationsStore.activeConversation?.id === conversationId &&
			!prefs.getDisabledToolCategories().includes(ToolSource.PICO) &&
			!prefs.getDisabledTools().includes(toolsStore.getPicoToolKey(name))
		);
	}
	const tool = $derived(enabled(call.name) ? toolsStore.getPicoTool(call.name) : null);
	const uri = $derived(
		tool?.app?.serverLabel === call.server_label ? tool?.app?.resourceUri : undefined
	);
	const storedOutput = $derived(call.output);
	const storedArguments = $derived(call.arguments);

	$effect(() => {
		const listed = untrack(() => $state.snapshot(tool));
		const element = host;

		if (!uri || !listed || !element || storedOutput == null) return;

		const key = settingsStore.config.apiKey;
		// Snapshot once so the saved result is never rerun as a consequence of mounting.
		const completed = {
			...untrack(() => $state.snapshot(call)),
			arguments: storedArguments,
			output: storedOutput
		};
		const controller = new AbortController();
		const { signal } = controller;
		const scope = {
			enabled: (name: string) => settingsStore.config.apiKey === key && enabled(name),
			signal,
			source: completed.name,
			uri
		};

		failed = false;
		untrack(() => {
			void readPicoApp(scope)
				.then((html) => {
					if (signal.aborted || !scope.enabled(completed.name)) return;

					mountPicoApp(element, {
						call: completed,
						enabled: () => scope.enabled(completed.name),
						failed: () => {
							failed = true;
						},
						html,
						invoke: (name, args) => callPicoAppTool(scope, name, args),
						signal,
						tool: listed
					});
				})
				.catch(() => {
					if (!signal.aborted) failed = true;
				});
		});

		return () => controller.abort();
	});
</script>

{#if uri}
	<div bind:this={host} class:calendar-app={uri === 'ui://pico/calendar'}></div>

	{#if failed}
		<p class="text-sm text-muted-foreground">
			Interactive view unavailable. Expand the tool details to see the saved result.
		</p>
	{/if}
{/if}

<style>
	/* The row spans the chat pane. Its assistant content is a centered reading column. */
	:global(.chat-message):has(.calendar-app) {
		container: pico-calendar-row / inline-size;
	}

	@container pico-calendar-row (min-width: 0px) {
		.calendar-app {
			width: 100cqi;
			margin-inline: calc((100% - 100cqi) / 2);
		}
	}
</style>
