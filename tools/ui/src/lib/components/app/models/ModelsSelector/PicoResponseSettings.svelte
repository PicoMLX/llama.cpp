<script lang="ts">
	import { Files, Globe, Lightbulb, LightbulbOff, Search } from '@lucide/svelte';
	import { REASONING_EFFORT_LABELS } from '$lib/constants';
	import { ReasoningEffort } from '$lib/enums';
	import type { UseReasoningMenuReturn } from '$lib/hooks/use-reasoning-menu.svelte';
	import { conversationsStore } from '$lib/stores';
	import type { SearchDepth } from '$lib/types/pico-document-search';
	import { toast } from 'svelte-sonner';

	interface Props {
		reasoning: UseReasoningMenuReturn;
		documents: boolean;
		web: boolean;
		summaryId: string;
		summary?: boolean;
	}

	let { documents, reasoning, summary = false, summaryId, web }: Props = $props();
	const searchEnabled = $derived(documents || web);
	const searchLabel = $derived(
		documents && web ? 'Search' : web ? 'Web search' : 'Document search'
	);
	const SearchIcon = $derived(documents && web ? Search : web ? Globe : Files);

	const auto = {
		bothHint: 'Adapt document searches and use the standard web search.',
		hint: 'Search further when the first matches leave gaps.',
		label: 'Auto',
		value: 'auto',
		webHint: 'Use the standard web search for this question.'
	} as const;
	const modes = [
		auto,
		{
			bothHint: 'Check the closest document matches and fewer web pages.',
			hint: 'Check only the closest matches.',
			label: 'Quick',
			value: 'quick',
			webHint: 'Use one search and read fewer pages.'
		},
		{
			bothHint: 'Check more passages and web pages. This may take longer.',
			hint: 'Check more passages and follow references. This may take longer.',
			label: 'Thorough',
			value: 'thorough',
			webHint: 'Check more web pages and compare sources when available.'
		}
	] satisfies {
		hint: string;
		webHint: string;
		bothHint: string;
		label: string;
		value: SearchDepth;
	}[];
	const preference = $derived(conversationsStore.preferences.getSearchDepth());
	const mode = $derived(modes.find((item) => item.value === preference) ?? auto);
	const defaultEffort = $derived(reasoning.currentEffort === ReasoningEffort.DEFAULT);

	async function selectSearch(value: SearchDepth) {
		if (value === preference) return;

		try {
			await conversationsStore.preferences.setSearchDepth(value);
		} catch {
			toast.error('Could not save the search setting.');
		}
	}

	// Keep the model menu's typeahead and arrow handling out of these controls.
	function handleKeyDown(event: KeyboardEvent) {
		if (event.key !== 'Escape') event.stopPropagation();
	}
</script>

{#if summary}
	<span class="flex shrink-0 items-center gap-1 text-muted-foreground" id={summaryId}>
		{#if reasoning.modelSupportsThinking}
			{#if !defaultEffort || !searchEnabled}
				{#if reasoning.isOff}
					<LightbulbOff class="size-3.5" />
				{:else}
					<Lightbulb class="size-3.5" />
				{/if}
			{/if}

			<span class={searchEnabled || !defaultEffort ? 'sr-only' : ''}>Thinking</span>

			<span class={searchEnabled || defaultEffort ? 'sr-only' : ''}>
				{REASONING_EFFORT_LABELS[reasoning.currentEffort]}
			</span>
		{/if}

		{#if searchEnabled}
			<span aria-hidden="true">&middot;</span>

			<span>{mode.label} <span class="max-sm:sr-only">search</span></span>
		{/if}
	</span>
{:else}
	<div class="space-y-2 p-3 text-sm">
		{#if reasoning.modelSupportsThinking}
			<label class="flex items-center justify-between gap-2">
				<span class="flex items-center gap-2">
					<Lightbulb class="size-4 text-muted-foreground" />
					Thinking
				</span>

				<select
					aria-label="Thinking"
					class="min-h-8 cursor-pointer rounded-md border-none bg-muted py-1 pr-8 pl-2 text-sm focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 max-md:text-base"
					onchange={(event) => {
						const level = reasoning.levels.find(({ value }) => value === event.currentTarget.value);

						if (level) reasoning.select(level);
					}}
					onkeydown={handleKeyDown}
					value={reasoning.currentEffort}
				>
					{#each reasoning.levels as level (level.value)}
						<option value={level.value}>
							{level.value === ReasoningEffort.DEFAULT ? 'Model default' : level.label}
						</option>
					{/each}
				</select>
			</label>
		{/if}

		{#if searchEnabled}
			<div class="flex flex-wrap items-center justify-between gap-2">
				<span class="flex items-center gap-2">
					<SearchIcon class="size-4 text-muted-foreground" />
					{searchLabel}
				</span>

				<div
					aria-label={searchLabel}
					class="grid grid-cols-3 rounded-lg bg-muted p-1 max-md:w-full"
					role="group"
				>
					{#each modes as item (item.value)}
						<button
							aria-pressed={mode.value === item.value}
							class="min-h-7 cursor-pointer rounded-md px-2 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm max-md:min-h-11 max-md:text-sm"
							onclick={() => selectSearch(item.value)}
							onkeydown={handleKeyDown}
							type="button">{item.label}</button
						>
					{/each}
				</div>
			</div>

			<p aria-live="polite" class="text-xs text-muted-foreground">
				{documents && web ? mode.bothHint : web ? mode.webHint : mode.hint}
			</p>
		{/if}
	</div>
{/if}
