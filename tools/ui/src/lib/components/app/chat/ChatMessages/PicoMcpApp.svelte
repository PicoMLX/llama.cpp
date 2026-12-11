<script lang="ts">
	import PicoCalendarFrame from './PicoCalendarFrame.svelte';
	import { ToolSource } from '$lib/enums';
	import { callPicoAppTool, readPicoApp } from '$lib/services/pico-app.service';
	import { conversationsStore, settingsStore, toolsStore } from '$lib/stores';
	import type { ResponsesMcpCallItem } from '$lib/types';
	import { picoAccountScope } from '$lib/utils/pico-account';
	import { type AppDisplayContext, mountPicoApp } from '$lib/utils/pico-app-frame';
	import { DBNGIN_APP, dbnginBrowser } from '$lib/utils/pico-apps';
	import { untrack } from 'svelte';

	let { call, conversationId }: { call: ResponsesMcpCallItem; conversationId: string } = $props();
	let host = $state<HTMLDivElement>();
	let failed = $state(false);
	let calendar = $state<ReturnType<typeof PicoCalendarFrame>>();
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
	const browseTool = $derived.by(() => {
		if (uri !== DBNGIN_APP) return;

		const browser = dbnginBrowser(call.name, call.pico_connector_app);

		if (!browser || !enabled(browser.name)) return;

		const target = toolsStore.getPicoTool(browser.name);

		if (
			target?.app?.connectorKey === browser.connectorKey &&
			target.app.callable &&
			target.readOnly &&
			!target.approvalRequired
		)
			return browser.name;
	});
	const storedOutput = $derived(call.output);
	const storedArguments = $derived(call.arguments);

	$effect(() => {
		const listed = untrack(() => $state.snapshot(tool));
		const element = host;
		const browser = browseTool;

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
			connectorKey: completed.pico_connector_app,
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

					const calendarFrame = uri === 'ui://pico/calendar' ? calendar : undefined;

					notifyDisplay =
						mountPicoApp(element, {
							browseTool: browser,
							call: completed,
							display: calendarFrame
								? {
										context: calendarFrame.displayContext,
										request: calendarFrame.requestDisplayMode
									}
								: undefined,
							enabled: () => scope.enabled(completed.name),
							failed: () => {
								failed = true;
							},
							html,
							invoke: (name, args) => callPicoAppTool(scope, name, args),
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
	{#if uri === 'ui://pico/calendar'}
		<PicoCalendarFrame bind:this={calendar} onDisplayChange={(context) => notifyDisplay?.(context)}>
			<div bind:this={host} class="mcp-app"></div>
		</PicoCalendarFrame>
	{:else}
		<div bind:this={host} class="mcp-app standard-app"></div>
	{/if}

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

	@container pico-app-row (min-width: 0px) {
		.standard-app {
			--app-width: min(100cqi, 64rem);
			width: var(--app-width);
			margin-inline: calc((100% - var(--app-width)) / 2);
		}
	}
</style>
