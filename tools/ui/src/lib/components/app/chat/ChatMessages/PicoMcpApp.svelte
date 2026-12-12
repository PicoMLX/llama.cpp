<script lang="ts">
	import PicoAppFrame from './PicoAppFrame.svelte';
	import { ToolSource } from '$lib/enums';
	import { callPicoAppTool, readPicoApp } from '$lib/services/pico-app.service';
	import { conversationsStore, settingsStore, toolsStore } from '$lib/stores';
	import type { ResponsesMcpCallItem } from '$lib/types';
	import { picoAccountScope } from '$lib/utils/pico-account';
	import { type AppDisplayContext, mountPicoApp } from '$lib/utils/pico-app-frame';
	import { untrack } from 'svelte';

	let { call, conversationId }: { call: ResponsesMcpCallItem; conversationId: string } = $props();
	let host = $state<HTMLDivElement>();
	let failed = $state(false);
	let frame = $state<ReturnType<typeof PicoAppFrame>>();
	let notifyDisplay: ((context: AppDisplayContext) => void) | undefined;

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
		tool?.app &&
			tool.app.serverLabel === call.server_label &&
			tool.app.connectorKey === call.pico_connector_app
			? tool.app.resourceUri
			: undefined
	);
	// Capabilities are negotiated at initialization. Reconnect only when the
	// available actions change, not on every catalog refresh.
	const actionKey = $derived(JSON.stringify(tool?.app?.actions?.filter(enabled) ?? []));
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
			call: completed,
			connectorKey: completed.pico_connector_app,
			enabled: (name: string) => settingsStore.config.apiKey === key && enabled(name),
			signal,
			source: completed.name,
			uri
		};

		failed = false;
		untrack(() => {
			void readPicoApp(scope)
				.then(({ actions, html, links }) => {
					if (signal.aborted || !scope.enabled(completed.name)) return;

					const displayFrame = frame;

					notifyDisplay =
						mountPicoApp(element, {
							actions,
							call: completed,
							display: displayFrame
								? {
										context: displayFrame.displayContext,
										request: displayFrame.requestDisplayMode
									}
								: undefined,
							enabled: () => scope.enabled(completed.name),
							failed: () => {
								failed = true;
							},
							html,
							invoke: (name, args) => callPicoAppTool(scope, name, args),
							links,
							signal,
							tool: listed
						}) ?? undefined;
				})
				.catch(() => {
					if (!signal.aborted) failed = true;
				});
		});

		return () => controller.abort();
	});
</script>

{#if uri}
	<PicoAppFrame
		bind:this={frame}
		label={tool?.title || call.name}
		onDisplayChange={(context) => notifyDisplay?.(context)}
		preferredWidth={tool?.app?.preferredWidth}
	>
		{#key actionKey}
			<div bind:this={host} class="mcp-app"></div>
		{/key}
	</PicoAppFrame>

	{#if failed}
		<p class="text-sm text-muted-foreground">
			Interactive view unavailable. Expand the tool details to see the saved result.
		</p>
	{/if}
{/if}

<style>
	/* Apps can use the chat pane while the surrounding conversation keeps its reading width. */
	:global(.chat-message):has(.mcp-app) {
		container: pico-app-row / inline-size;
	}
</style>
