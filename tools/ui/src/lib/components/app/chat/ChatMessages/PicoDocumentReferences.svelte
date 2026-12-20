<script lang="ts">
	import { FileText, Globe, Search } from '@lucide/svelte';
	import type { DocumentReferences } from '$lib/utils/pico-document-search';

	interface Props {
		search: DocumentReferences;
		onSearchDeeper?: () => void;
		busy: boolean;
	}

	let { busy, onSearchDeeper, search }: Props = $props();
	let expanded = $state(false);
	const limit = 3;
	const visible = $derived(expanded ? search.sources : search.sources.slice(0, limit));
</script>

<div class="mt-3 flex flex-col items-start gap-1 text-sm text-muted-foreground">
	{#if visible.length}
		<ul
			aria-label={search.sources.some((source) => source.url) ? 'Sources cited' : 'Documents cited'}
			class="flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5"
		>
			{#each visible as source (source.key)}
				<li class="flex min-w-0 items-start gap-1.5">
					{#if source.url}
						<Globe aria-hidden="true" class="mt-0.5 size-3.5 shrink-0" />
					{:else}
						<FileText aria-hidden="true" class="mt-0.5 size-3.5 shrink-0" />
					{/if}

					<span class="min-w-0 wrap-anywhere">
						{#if source.url}
							<a
								class="underline underline-offset-2 hover:text-foreground"
								href={source.url}
								rel="noopener noreferrer"
								target="_blank"><bdi>{source.title}</bdi> ({new URL(source.url).hostname})</a
							>
						{:else}
							<bdi>{source.title}</bdi>{#if source.page}<span class="whitespace-nowrap"
									>{' · p. ' + source.page}</span
								>{/if}{#if source.section}<bdi>{' · ' + source.section}</bdi>{/if}
						{/if}

						{#if source.count > 1}
							<span>({source.count} citations)</span>
						{/if}
					</span>
				</li>
			{/each}
		</ul>
	{/if}

	{#if search.sources.length > limit}
		<button
			aria-expanded={expanded}
			class="min-h-9 text-xs font-medium hover:text-foreground hover:underline"
			onclick={() => (expanded = !expanded)}
			type="button"
		>
			{expanded ? 'Show fewer sources' : 'Show ' + (search.sources.length - limit) + ' more'}
		</button>
	{/if}

	{#if search.retrySource && onSearchDeeper}
		<button
			class="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 md:min-h-8"
			disabled={busy}
			onclick={onSearchDeeper}
			type="button"
		>
			<Search aria-hidden="true" class="size-4" />
			Search deeper
		</button>
	{:else if search.mode === 'thorough' && !search.webLimit}
		<span class="text-xs leading-5">Thorough search</span>
	{/if}

	{#if search.webLimit}
		<span class="text-xs leading-5">
			{search.webLimit === 'thorough'
				? 'Thorough web search was limited.'
				: 'Web search was limited.'}
		</span>
	{/if}
</div>
