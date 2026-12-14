<script lang="ts">
	import { CircleAlert } from '@lucide/svelte';
	import * as Dialog from '$lib/components/ui/dialog';
	import { API_PICO_DIAGNOSTIC_ISSUES, PICO_MCP } from '$lib/constants';
	import { ToolSource } from '$lib/enums';
	import { readPicoApp } from '$lib/services/pico-app.service';
	import { conversationsStore, serverStore, settingsStore, toolsStore } from '$lib/stores';
	import { ApiError, apiFetch } from '$lib/utils/api-fetch';
	import { mountPicoApp } from '$lib/utils/pico-app-frame';

	type Counts = { startup: number; requests: number };
	type Summary = { own: Counts; all?: Counts };
	type Scope = keyof Summary;

	const name = 'pico_diagnostics';
	const uri = 'ui://pico/diagnostics';
	const tool = $derived.by(() => {
		const listed = toolsStore.getPicoTool(name);
		const prefs = conversationsStore.preferences;

		return listed?.app?.resourceUri === uri &&
			listed.app.serverLabel === PICO_MCP.SERVER_LABEL &&
			!listed.app.connectorKey &&
			listed.app.callable &&
			listed.readOnly &&
			!listed.approvalRequired &&
			prefs.isCategoryEnabled(ToolSource.PICO) &&
			prefs.isToolEnabled(toolsStore.getPicoToolKey(name))
			? listed
			: null;
	});

	let summary = $state<Summary>();
	let scope = $state<Scope>('own');
	let open = $state(false);
	let refresh = $state(0);
	let failed = $state(false);
	let loading = $state(false);
	let host = $state<HTMLDivElement>();
	const personal = $derived(count(summary?.own));
	const server = $derived(count(summary?.all));

	function count(value?: Counts) {
		if (
			!value ||
			!Number.isSafeInteger(value.startup) ||
			!Number.isSafeInteger(value.requests) ||
			value.startup < 0 ||
			value.requests < 0
		)
			return 0;

		return value.startup + value.requests;
	}

	function label(counts: Counts) {
		if (!counts.startup)
			return counts.requests === 1
				? '1 cluster request failed'
				: counts.requests + ' cluster requests failed';

		if (counts.requests) return count(counts) + ' Mac Cluster issues';

		return counts.startup === 1
			? "Mac Cluster couldn't start"
			: "Mac Cluster couldn't start (" + counts.startup + ' attempts)';
	}

	// A new catalog can reflect a role change even when the API key stays the same.
	$effect(() => {
		void refresh;
		summary = undefined;
		open = false;

		if (!tool || !settingsStore.config.apiKey?.trim() || !serverStore.props?.server_name) return;

		const controller = new AbortController();
		const { signal } = controller;

		void apiFetch<Summary>(API_PICO_DIAGNOSTIC_ISSUES, {
			cache: 'no-store',
			redirect: 'error',
			signal
		})
			.then((result) => {
				if (!signal.aborted) summary = result;
			})
			.catch(() => {
				/* Optional on older servers and when history is unavailable. */
			});

		return () => controller.abort();
	});

	$effect(() => {
		const element = host;
		const listed = tool;
		const selected = scope;
		const key = settingsStore.config.apiKey;

		if (!open || !element || !listed || !key || (selected === 'all' && !server)) return;

		const controller = new AbortController();
		const { signal } = controller;
		const enabled = () => !signal.aborted && tool === listed && settingsStore.config.apiKey === key;
		const fail = (error?: unknown) => {
			if (!enabled()) return;

			loading = false;

			if (error instanceof ApiError && [401, 403].includes(error.status)) {
				summary = undefined;
				open = false;

				return;
			}

			failed = true;
		};

		failed = false;
		loading = true;
		void Promise.all([
			apiFetch<{ section: string; scope: Scope; issues: unknown[] }>(
				API_PICO_DIAGNOSTIC_ISSUES + '/' + selected,
				{ cache: 'no-store', redirect: 'error', signal }
			),
			readPicoApp({ enabled, signal, source: name, uri })
		])
			.then(([report, { html, links }]) => {
				if (!enabled()) return;

				loading = false;

				if (
					report.section !== 'issues' ||
					report.scope !== selected ||
					!Array.isArray(report.issues)
				)
					return fail();

				// This transient result grants no tools and never enters a conversation.
				mountPicoApp(element, {
					call: {
						arguments: JSON.stringify({ scope: selected, section: 'issues' }),
						id: 'welcome-issues',
						name,
						output: JSON.stringify(report),
						server_label: PICO_MCP.SERVER_LABEL,
						status: 'completed',
						type: 'mcp_call'
					},
					enabled,
					failed: fail,
					html,
					invoke: async () => {
						throw new Error('Read-only review');
					},
					links,
					signal,
					tool: listed
				});
			})
			.catch(fail);

		return () => controller.abort();
	});
</script>

{#if tool && summary && (personal || server)}
	<Dialog.Root
		onOpenChange={(value) => {
			scope = personal ? 'own' : 'all';
			open = value;

			if (!value) refresh++;
		}}
		{open}
	>
		<Dialog.Trigger
			class="-mt-2 mb-2 flex min-h-11 w-full items-center gap-2 rounded-lg text-start text-sm text-[var(--ep-sub)] hover:text-[var(--ep-ink)]"
		>
			<CircleAlert aria-hidden="true" class="shrink-0" size={16} />

			<span class="flex-1">{label(personal ? summary.own : summary.all!)}</span>

			<span class="font-medium text-[var(--ep-accent)]"
				>{personal ? 'Review' : 'Review server issues'}</span
			>
		</Dialog.Trigger>

		<Dialog.Content class="w-[min(38rem,calc(100vw-1rem))] gap-3 p-4 sm:max-w-xl md:w-xl">
			<Dialog.Header>
				<Dialog.Title>Recent issues</Dialog.Title>

				<Dialog.Description class="sr-only">Mac Cluster in the last 24 hours</Dialog.Description>
			</Dialog.Header>

			{#if personal && server}
				<button
					class="justify-self-start text-sm font-medium text-primary underline-offset-4 hover:underline"
					onclick={() => (scope = scope === 'own' ? 'all' : 'own')}
					type="button"
				>
					{scope === 'own' ? 'Review server issues' : 'Review my issues'}
				</button>
			{/if}

			{#if loading}
				<p class="text-sm text-muted-foreground" role="status">Checking recent issues...</p>
			{:else if failed}
				<p class="text-sm text-muted-foreground" role="status">
					Pico couldn't load these issues. Close and try again.
				</p>
			{/if}

			<div bind:this={host} class="min-w-0"></div>
		</Dialog.Content>
	</Dialog.Root>
{/if}
