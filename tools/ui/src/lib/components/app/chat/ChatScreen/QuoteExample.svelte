<script lang="ts">
	import { parseSlides, presentationRequest } from './example-library';
	import { deadlineQuestion, examplePrompts, nextQuestion } from './explore-pico';
	import { suppliers } from './quote-evidence';
	import QuoteSlides from './QuoteSlides.svelte';
	import { Presentation } from '@lucide/svelte';
	import { AttachmentType, MessageRole } from '$lib/enums';
	import { chatStore, conversationsStore } from '$lib/stores';
	import type { DatabaseMessageExtra } from '$lib/types';
	import {
		isMcpCallRunning,
		splitStoredToolCalls,
		unansweredApprovalRequests
	} from '$lib/utils/pico-tools';

	let { choose, custom }: { choose: (text: string) => void; custom: () => void } = $props();
	const choices = [
		{
			label: 'Within two weeks',
			text: 'I need delivery within two weeks. What would you recommend?'
		},
		{ label: 'Within three weeks', text: deadlineQuestion },
		{ label: 'I’m flexible', text: 'I’m flexible on delivery. Which quote offers the best value?' }
	];
	// Only offer shortcuts on the original branch of this example. A different
	// request, including an off-script follow-up, needs no special chat state.
	const turns = $derived(conversationsStore.activeMessages);
	const first = $derived(turns.find((m) => m.role === MessageRole.USER));
	const last = $derived(turns.at(-1));
	// A browser tool inserts extra turns. Server MCP calls stay on the final answer.
	const question = $derived(turns.findLast((m) => m.role === MessageRole.USER)?.content);
	const tools = $derived(splitStoredToolCalls(last?.toolCalls));
	const isExample = $derived(
		first?.role === MessageRole.USER &&
			first.content === examplePrompts.quotes &&
			first.extra?.length === suppliers.length &&
			suppliers.every((supplier) =>
				first.extra?.some(
					(file: DatabaseMessageExtra) =>
						file.type === AttachmentType.PDF && file.name === 'Northstar-' + supplier + '.pdf'
				)
			)
	);
	const answered = $derived(
		isExample &&
			last?.role === MessageRole.ASSISTANT &&
			last.content.trim() &&
			!tools.toolCalls.length &&
			!unansweredApprovalRequests(tools.mcpItems).length &&
			!tools.mcpItems.some((item) => item.type === 'mcp_call' && isMcpCallRunning(item)) &&
			!chatStore.getResponseError(last.convId)
	);
	const firstAnswer = $derived(
		answered &&
			question === examplePrompts.quotes &&
			!!last &&
			!!nextQuestion('quotes', last.content) &&
			!last.content.includes('```openui')
	);
	const guided = $derived(
		answered &&
			!!last &&
			!!nextQuestion('quotes', last.content) &&
			choices.some((choice) => choice.text === question)
	);
	const presenting = $derived(answered && question === presentationRequest);
	const slides = $derived.by(() => {
		if (!presenting || last?.finishReason !== 'stop') return;

		try {
			return parseSlides(last.content);
		} catch {
			return;
		}
	});
	let preview = $state(false);
</script>

{#if firstAnswer || guided || presenting}
	<div
		class="pointer-events-auto mx-auto mb-2 flex max-w-3xl flex-wrap items-center justify-center gap-2 text-sm"
	>
		{#if firstAnswer}
			{#each choices as choice (choice.label)}
				<button
					class="rounded-full border bg-background px-3 py-2 hover:bg-muted"
					onclick={() => choose(choice.text)}
					type="button">{choice.label}</button
				>
			{/each}

			<button
				class="rounded-full border bg-background px-3 py-2 hover:bg-muted"
				onclick={custom}
				type="button">Other…</button
			>
		{/if}

		{#if guided}
			<button
				class="rounded-full border bg-background px-3 py-2 hover:bg-muted"
				onclick={() =>
					choose(
						'Draft a short email to the supplier asking them to confirm delivery and installation. Leave it as a draft here.'
					)}
				type="button">Draft an email</button
			>
		{/if}

		{#if slides}
			<button
				class="flex items-center gap-2 rounded-full border bg-background px-3 py-2 hover:bg-muted"
				onclick={() => (preview = true)}
				type="button"><Presentation size={15} />View presentation</button
			>

			{#if preview}
				<QuoteSlides onclose={() => (preview = false)} {slides} />
			{/if}
		{:else}
			{#if presenting}<span>The reply couldn’t be formatted as slides.</span>{/if}

			<button
				class="flex items-center gap-2 rounded-full border bg-background px-3 py-2 hover:bg-muted"
				onclick={() => choose(presentationRequest)}
				type="button"
				><Presentation size={15} />{presenting ? 'Try again' : 'Create presentation'}</button
			>
		{/if}
	</div>
{/if}
