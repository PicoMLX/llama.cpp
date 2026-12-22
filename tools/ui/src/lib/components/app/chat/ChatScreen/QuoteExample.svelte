<script lang="ts">
	import { compareQuotes, downloadQuote, suppliers, type Exchange } from './example-library';
	import { examplePrompts } from './explore-pico';
	import { ArrowUp, FileDown, X } from '@lucide/svelte';
	import { onDestroy, tick } from 'svelte';
	import picoLogo from '$lib/assets/pico-logo.svg';

	let { model, onclose }: { model: string | null | undefined; onclose: () => void } = $props();
	let draft = $state<string>(examplePrompts.quotes);
	let turns = $state<Exchange[]>([]);
	let pending = $state('');
	let stream = $state('');
	let error = $state('');
	let pdfError = $state('');
	let active = $state.raw<AbortController>();
	const files = new AbortController();
	let input: HTMLTextAreaElement;
	let transcript: HTMLDivElement;
	async function bottom() {
		await tick();
		if (transcript) transcript.scrollTop = transcript.scrollHeight;
	}
	function stop() {
		active?.abort();
		active = undefined;
		pending = '';
		stream = '';
	}
	onDestroy(() => {
		active?.abort();
		files.abort();
	});
	async function send() {
		const question = draft.trim();
		if (!model || !question || active) return;
		const request = new AbortController();
		active = request;
		pending = question;
		error = '';
		void bottom();
		try {
			const answer = await compareQuotes(question, turns, model, request.signal, (chunk) => {
				if (active !== request) return;
				const follow =
					transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop < 52;
				stream += chunk;
				if (follow) void bottom();
			});
			if (active !== request) return;
			turns.push({ question, answer });
			draft = '';
		} catch {
			if (active === request)
				error =
					'Pico couldn’t finish this comparison. Check your model and the Example Library, then try again.';
		} finally {
			if (active === request) {
				stop();
				await bottom();
				input?.focus();
			}
		}
	}
	async function download(supplier: (typeof suppliers)[number]) {
		pdfError = '';
		try {
			await downloadQuote(supplier, files.signal);
		} catch {
			if (!files.signal.aborted) pdfError = 'Couldn’t open that PDF. Please try again.';
		}
	}
</script>

<section
	aria-label="Example Library"
	class="mx-auto my-auto flex min-h-0 w-full max-w-[646px] flex-col gap-3 pt-3"
>
	<div class="flex items-center justify-between gap-2">
		<h1 class="flex items-center gap-2 text-xl font-semibold">
			<img src={picoLogo} width="31" alt="" />Example Library
		</h1>
		<button
			type="button"
			class="flex items-center gap-1 rounded-full bg-muted px-3 py-2 text-sm"
			onclick={onclose}>Close <X size={15} /></button
		>
	</div>
	<div class="min-h-0 overflow-y-auto" bind:this={transcript}>
		<div class="rounded-2xl bg-muted p-4">
			<h2 class="font-semibold">Northstar Coffee · 3 sample PDFs</h2>
			<p class="mt-1 text-sm text-muted-foreground">
				This temporary chat uses only the sample quotes. Close it to return to your draft.
			</p>
			<div class="mt-3 flex flex-wrap gap-2">
				{#each suppliers as supplier}
					<button
						type="button"
						aria-label={'Download ' + supplier + ' PDF'}
						class="flex items-center gap-1.5 rounded-full bg-background px-3 py-2 text-sm"
						onclick={() => download(supplier)}><FileDown size={15} />{supplier}</button
					>
				{/each}
			</div>
			{#if pdfError}<p role="alert">{pdfError}</p>{/if}
		</div>
		{#each turns as turn}
			{@render exchange(turn.question, turn.answer)}
		{/each}
		{#if active}{@render exchange(pending, stream || 'Checking the quotes…')}{/if}
	</div>
	{#if error}<p role="alert" class="text-sm text-destructive">{error}</p>{/if}
	{#if !model}<p role="status">Choose a model to start.</p>{/if}
	<form
		class="flex shrink-0 items-end gap-2 rounded-3xl border p-3 shadow-sm"
		onsubmit={(event) => {
			event.preventDefault();
			void send();
		}}
	>
		<textarea
			aria-label="Ask about the sample quotes"
			bind:this={input}
			bind:value={draft}
			disabled={!!active}
			rows="3"
			placeholder="Ask a follow-up…"
			class="min-w-0 flex-1 resize-none bg-transparent p-1"
			onkeydown={(event) => {
				if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
					event.preventDefault();
					void send();
				}
			}}
		></textarea>
		{#if active}<button type="button" class="rounded-full bg-muted p-3" onclick={stop}>Stop</button>
		{:else}<button
				type="submit"
				aria-label="Send"
				class="rounded-full bg-primary p-3 text-primary-foreground disabled:opacity-40"
				disabled={!draft.trim() || !model}><ArrowUp size={18} /></button
			>{/if}
	</form>
</section>

{#snippet exchange(question: string, answer: string)}
	<div
		class="my-4 ml-auto w-fit max-w-[90%] rounded-2xl bg-muted px-4 py-3 whitespace-pre-wrap wrap-anywhere"
	>
		{question}
	</div>
	<div class="mb-2 flex items-center gap-2 font-medium">
		<img src={picoLogo} width="24" alt="" />Pico
	</div>
	<p class="pb-3 whitespace-pre-wrap wrap-anywhere">{answer}</p>
{/snippet}
