<script lang="ts">
	import { ArrowLeft, ChevronRight, Copy } from '@lucide/svelte';
	import { base } from '$app/paths';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { modelsStore, settingsStore } from '$lib/stores';
	import { apiFetch } from '$lib/utils/api-fetch';
	import { copyToClipboard } from '$lib/utils/clipboard';

	interface Guide {
		name: string;
		instructions: string;
		note?: string;
		endpoint?: string;
		configuration?: string;
		key_hint?: string;
	}
	interface Directory {
		accounts: boolean;
		apps: Guide[];
		phone_qr?: string;
	}

	let directory = $state.raw<Directory>();
	let failed = $state(false);
	let attempt = $state(0);
	let query = $state('');
	let selected = $state<Guide>();
	let choice = $state('');
	const url = new URL(base + '/v1', window.location.origin).href;
	const https = window.location.protocol === 'https:';
	const models = $derived(modelsStore.getVisibleModels().map((option) => option.model));
	const model = $derived(
		[choice, modelsStore.activeModelId, ...models].find((id) => id && models.includes(id)) ?? ''
	);
	const matches = $derived(
		directory?.apps.filter((app) =>
			[app.name, app.note].some((value) =>
				value?.toLowerCase().includes(query.trim().toLowerCase())
			)
		)
	);

	// Pico emits only quoted scalar placeholders in JSON and YAML. Replace in
	// one pass so punctuation or placeholder text inside a model ID stays literal.
	const configuration = $derived(
		model &&
			selected?.configuration?.replace(/__PICO_(URL|MODEL)__/g, (token) =>
				JSON.stringify(token === '__PICO_URL__' ? url : model).slice(1, -1)
			)
	);

	$effect(() => {
		void attempt;
		const controller = new AbortController();

		failed = false;
		void apiFetch<Directory>('/v1/pico/apps', { cache: 'no-store', signal: controller.signal })
			.then((result) => {
				if (
					!Array.isArray(result?.apps) ||
					!result.apps.length ||
					typeof result.accounts !== 'boolean'
				)
					throw new Error();

				if (!controller.signal.aborted) directory = result;
			})
			.catch(() => {
				if (!controller.signal.aborted) failed = true;
			});

		return () => controller.abort();
	});
</script>

{#snippet copy(label: string, value: string)}
	<Button
		aria-label={'Copy ' + label}
		onclick={() => copyToClipboard(value)}
		size="sm"
		variant="ghost"
	>
		<Copy size={15} /> Copy
	</Button>
{/snippet}

<section class="min-w-0 space-y-4">
	{#if failed}
		<p role="alert">Couldn’t load the app directory. Check your connection to Pico.</p>

		<Button onclick={() => attempt++} variant="outline">Try again</Button>
	{:else if !directory}
		<p role="status">Loading apps…</p>
	{:else if !selected}
		<div class="space-y-1">
			<h2 class="text-lg font-semibold">Connect your apps</h2>

			<p class="text-sm text-muted-foreground">
				Use Pico models in your apps or connect their tools to Pico.
			</p>
		</div>

		{#if directory.phone_qr}
			<div class="flex items-center gap-3 rounded-xl border p-3">
				<img
					alt="QR code for Web Chat"
					class="size-24 shrink-0 rounded-md bg-white"
					height="96"
					src={'data:image/png;base64,' + directory.phone_qr}
					width="96"
				/>

				<div class="min-w-0 text-sm">
					<h3 class="font-medium">Open Pico on your phone</h3>

					<p class="text-muted-foreground">
						Scan on the same network.{directory.accounts ? ' Sign in with your own key.' : ''}
					</p>

					{#if https}
						<p class="mt-1 text-muted-foreground">
							If your phone shows a certificate warning, stop and check with the server owner before
							signing in.
						</p>
					{/if}
				</div>
			</div>
		{/if}

		<Input bind:value={query} aria-label="Search apps" placeholder="Search apps" type="search" />

		<div class="grid gap-2 sm:grid-cols-2">
			{#each matches ?? [] as app (app.name)}
				<button
					class="flex items-center justify-between gap-2 rounded-xl border px-4 py-3 text-left text-sm font-medium hover:bg-muted"
					onclick={() => (selected = app)}
					type="button"
					>{app.name}<ChevronRight class="shrink-0 text-muted-foreground" size={16} /></button
				>
			{:else}
				<p class="col-span-full text-sm text-muted-foreground" role="status">
					No matching apps. Try a different name.
				</p>
			{/each}
		</div>
	{:else}
		<Button onclick={() => (selected = undefined)} size="sm" variant="ghost"
			><ArrowLeft size={16} /> All apps</Button
		>

		<h2 class="text-lg font-semibold">{selected.name}</h2>

		<p class="text-sm">{selected.instructions}</p>

		{#if selected.note}<p class="text-sm text-muted-foreground">{selected.note}</p>{/if}

		{#if selected.endpoint}
			<div class="flex items-center justify-between gap-3 rounded-xl border p-3 text-sm">
				<div class="min-w-0">
					<p class="font-medium">MCP address</p>

					<code class="text-xs wrap-anywhere">{selected.endpoint}</code>
				</div>

				{@render copy('MCP address', selected.endpoint)}
			</div>
		{:else}
			<div class="divide-y rounded-xl border px-3 text-sm">
				<div class="flex items-center justify-between gap-3 py-3">
					<div class="min-w-0">
						<p class="font-medium">Base URL</p>

						<code class="text-xs wrap-anywhere">{url}</code>
					</div>

					{@render copy('base URL', url)}
				</div>

				{#if model}
					<div class="flex items-center justify-between gap-3 py-3">
						<label class="grid min-w-0 flex-1 gap-1 font-medium"
							>Model ID
							<select
								class="w-full truncate rounded-md border bg-background p-2 text-xs"
								onchange={(event) => (choice = event.currentTarget.value)}
								value={model}
							>
								{#each models as id (id)}<option value={id}>{id}</option>{/each}
							</select>
						</label>

						{@render copy('model ID', model)}
					</div>
				{:else}
					<p class="py-3">
						No chat model is available yet. Ask the server administrator to add one.
					</p>
				{/if}

				<div class="flex items-center justify-between gap-3 py-3">
					{#if !directory.accounts}
						<p>Accounts are off. Enter “local” if the app requires a key.</p>
					{:else if settingsStore.config.apiKey}
						<p>Your API key</p>

						{@render copy('API key', String(settingsStore.config.apiKey).trim())}
					{:else}
						<p>Ask the server administrator for your API key.</p>
					{/if}
				</div>
			</div>

			{#if https}
				<p class="text-sm text-muted-foreground">
					If the app doesn’t trust Pico, ask the server owner for the root certificate. Verify its
					fingerprint with them before trusting it. Keep certificate checks on.
				</p>
			{:else if !window.isSecureContext}
				<p class="text-sm text-muted-foreground">
					HTTP traffic is unencrypted. Only use this address on a trusted network.
				</p>
			{/if}

			{#if configuration}
				<div class="flex items-center justify-between">
					<h3 class="text-sm font-medium">Provider configuration</h3>

					{@render copy('configuration', configuration)}
				</div>

				{#if selected.key_hint}<p class="text-sm text-muted-foreground">{selected.key_hint}</p>{/if}

				<pre class="overflow-x-auto rounded-xl bg-muted p-3 text-xs"><code>{configuration}</code
					></pre>
			{/if}
		{/if}
	{/if}
</section>
