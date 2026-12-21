<script lang="ts">
	import { Globe } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button';
	import { Textarea } from '$lib/components/ui/textarea';
	import type { SearchConfirmation, SearchDecision } from '$lib/types/pico-document-search';
	import { validPublicQuery } from '$lib/utils/pico-search-confirmation';
	import { untrack } from 'svelte';

	const field = $props.id();
	let {
		confirmation,
		onDecision
	}: {
		confirmation: SearchConfirmation;
		onDecision: (decision: SearchDecision) => void;
	} = $props();

	let query = $state(untrack(() => confirmation.suggested_query ?? ''));
	const valid = $derived(validPublicQuery(query));
	const invalid = $derived(!!query.trim() && !valid);
</script>

<div
	class="mt-3 grid w-full max-w-xl gap-2 rounded-xl border border-border bg-muted/20 p-3 text-sm"
>
	<label class="inline-flex items-center gap-2 font-medium" for={field}>
		<Globe aria-hidden="true" class="size-4" />
		Search the web for this?
	</label>

	<Textarea
		bind:value={query}
		aria-describedby={field + '-hint'}
		aria-invalid={invalid}
		autocomplete="off"
		class="min-h-10 resize-none bg-background"
		dir="auto"
		id={field}
		placeholder="Enter a public search query"
		spellcheck={false}
	/>

	<div class="text-xs leading-5 text-muted-foreground" id={field + '-hint'}>
		Only this query goes to the web search provider. Remove any private details before searching.
		{#if invalid}
			<p class="text-destructive" role="alert">
				Use a single line of visible text up to 180 bytes.
			</p>
		{/if}
	</div>

	<div class="flex flex-wrap gap-2">
		<Button
			class="min-h-11 md:min-h-9"
			disabled={!valid}
			onclick={() => onDecision({ action: 'search', id: confirmation.id, query: query.trim() })}
			>Search and continue</Button
		>

		<Button
			class="min-h-11 md:min-h-9"
			onclick={() => onDecision({ action: 'documents_only', id: confirmation.id })}
			variant="outline">Documents only</Button
		>
	</div>
</div>
