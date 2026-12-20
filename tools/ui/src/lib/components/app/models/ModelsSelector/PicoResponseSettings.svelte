<script lang="ts">
	import { Files, Lightbulb, LightbulbOff } from '@lucide/svelte';
	import { REASONING_EFFORT_LABELS } from '$lib/constants';
	import { ReasoningEffort } from '$lib/enums';
	import type { UseReasoningMenuReturn } from '$lib/hooks/use-reasoning-menu.svelte';
	import { conversationsStore } from '$lib/stores';
	import type { SearchDepth } from '$lib/types/pico-document-search';
	import { toast } from 'svelte-sonner';

	interface Props {
		reasoning: UseReasoningMenuReturn;
		searchEnabled: boolean;
		summaryId: string;
		summary?: boolean;
	}

	let { reasoning, searchEnabled, summary = false, summaryId }: Props = $props();

	const auto = {
		hint: 'Search further when the first matches leave gaps.',
		label: 'Auto',
		value: 'auto'
	} as const;
	const modes = [
		auto,
		{ hint: 'Check only the closest matches.', label: 'Quick', value: 'quick' },
		{
			hint: 'Check more passages and follow references. This may take longer.',
			label: 'Thorough',
			value: 'thorough'
		}
	] satisfies { hint: string; label: string; value: SearchDepth }[];
	const preference = $derived(conversationsStore.preferences.getSearchDepth());
	const mode = $derived(modes.find((item) => item.value === preference) ?? auto);
	const defaultEffort = $derived(reasoning.currentEffort === ReasoningEffort.DEFAULT);

	async function selectSearch(value: SearchDepth) {
		if (value === preference) return;

		try {
			await conversationsStore.preferences.setSearchDepth(value);
		} catch {
			toast.error('Could not save the document search setting.');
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
					<Files class="size-4 text-muted-foreground" />
					Document search
				</span>

				<div
					aria-label="Document search"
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

			<p aria-live="polite" class="text-xs text-muted-foreground">{mode.hint}</p>
		{/if}
	</div>
{/if}
