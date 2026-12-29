<script lang="ts">
	import { deliveryQuestion } from './quote-evidence';
	import { compareQuotes, downloadQuote, type Exchange, suppliers } from './example-library';
	import { deadlineQuestion, examplePrompts, nextQuestion, noteQuestion } from './explore-pico';
	import { ArrowUp, FileDown, X } from '@lucide/svelte';
	import picoLogo from '$lib/assets/pico-logo.svg';
	import { ModelsSelector } from '$lib/components/app';
	import { serverStore } from '$lib/stores';
	import { onDestroy, tick, untrack } from 'svelte';

	let {
		fromSetup = false,
		model,
		onclose,
		oncomplete,
		onown
	}: {
		fromSetup?: boolean;
		oncomplete?: () => void;
		onown: () => boolean;
		model: string | null | undefined;
		onclose: () => void;
	} = $props();
	let draft = $state<string>(untrack(() => (fromSetup ? deliveryQuestion : examplePrompts.quotes)));
	let turns = $state<Exchange[]>([]);
	let pending = $state('');
	let stream = $state('');
	let evidence = $state<{ lines: string[]; summary: string }>();
	let reading = $state(false);
	let error = $state('');
	let pdfError = $state('');
	let active = $state.raw<AbortController>();
	let conflict = $state(false);
	const suggestion = $derived.by(() => {
		if (active || error || draft || turns[0]?.question !== examplePrompts.quotes) return;

		if (!nextQuestion('quotes', turns[0].answer)) return;

		if (turns.length === 1) return deadlineQuestion;

		if (
			turns.length === 2 &&
			turns[1].question === deadlineQuestion &&
			nextQuestion('quotes', turns[1].answer)
		)
			return noteQuestion;
	});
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
		reading = true;
		pending = question;
		error = '';
		void bottom();
		try {
			const answer = await compareQuotes(
				question,
				turns,
				model,
				request.signal,
				(chunk) => {
					if (active !== request) return;

					const follow =
						transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop < 52;

					stream += chunk;

					if (follow) void bottom();
				},
				(lines) => {
					if (active === request) {
						evidence = lines;
						reading = false;
						void bottom();
					}
				}
			);

			if (active !== request) return;

			if (
				!turns.length &&
				(question === examplePrompts.quotes || question === deliveryQuestion) &&
				answer.trim()
			)
				oncomplete?.();

			turns.push({ answer, question });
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
		<h1 class="flex items-center gap-2 text-base font-semibold min-[450px]:text-xl">
			<img alt="" class="hidden min-[450px]:block" src={picoLogo} width="31" />Example Library
		</h1>

		<button
			class="ml-auto min-h-11 text-sm font-medium underline underline-offset-4 disabled:opacity-50"
			disabled={!!active}
			onclick={() => (conflict = !onown())}
			type="button">Use my files</button
		>

		<button
			aria-label="Close"
			class="flex size-11 shrink-0 items-center justify-center gap-1 rounded-full bg-muted text-sm min-[450px]:w-auto min-[450px]:px-3"
			onclick={onclose}
			type="button"><span class="hidden min-[450px]:inline">Close</span> <X size={15} /></button
		>
	</div>

	<div bind:this={transcript} class="min-h-0 overflow-y-auto">
		<div class="rounded-2xl bg-muted p-4">
			<h2 class="font-semibold">Northstar Coffee · 3 sample PDFs</h2>

			<p class="mt-1 text-sm text-muted-foreground">
				This temporary chat uses only the sample quotes. Close it to return to your draft.
			</p>

			<div class="mt-3 flex flex-wrap gap-2">
				{#each suppliers as supplier (supplier)}
					<button
						aria-label={'Download ' + supplier + ' PDF'}
						class="flex items-center gap-1.5 rounded-full bg-background px-3 py-2 text-sm"
						onclick={() => download(supplier)}
						type="button"><FileDown size={15} />{supplier}</button
					>
				{/each}
			</div>

			{#if pdfError}<p role="alert">{pdfError}</p>{/if}
		</div>

		{#if evidence}
			<p class="mt-3 text-sm font-semibold" role="status">{evidence.summary}</p>

			<details class="my-3 rounded-xl border p-3 text-sm" open={turns.length === 0}>
				<summary class="cursor-pointer font-medium">Check prices and delivery dates</summary>

				<p class="my-2 text-xs text-muted-foreground">
					Machine + installation + service. Confirm installation separately.
				</p>

				{#each evidence.lines as line (line)}<p class="mt-1 tabular-nums">{line}</p>{/each}
			</details>
		{/if}

		{#each turns as turn (turn)}
			{@render exchange(turn.question, turn.answer)}
		{/each}

		{#if active}{@render exchange(
				pending,
				stream || (reading ? 'Checking the quotes…' : 'Writing the answer…')
			)}{/if}
	</div>

	{#if conflict}<p class="text-sm" role="status">
			Close this example to return to your draft. Clear the message and attachments first to use the
			comparison prompt.
		</p>{/if}

	{#if suggestion}
		<button
			class="self-start rounded-2xl border px-3 py-2 text-left text-sm hover:bg-muted"
			onclick={() => {
				draft = suggestion ?? '';
				input.focus();
			}}
			type="button">{suggestion}</button
		>
	{/if}

	{#if error}<p class="text-sm text-destructive" role="alert">{error}</p>{/if}

	{#if serverStore.supportsModelSelection}
		<div class="flex shrink-0 items-center justify-end gap-2 text-sm">
			{#if !model}<span role="status">Choose a model to start.</span>{/if}

			<ModelsSelector disabled={!!active} forceForegroundText useGlobalSelection />
		</div>
	{:else if !model}
		<p role="status">A default model is required on the server.</p>
	{/if}

	<form
		class="flex shrink-0 items-end gap-2 rounded-3xl border p-3 shadow-sm"
		onsubmit={(event) => {
			event.preventDefault();
			void send();
		}}
	>
		<textarea
			bind:this={input}
			bind:value={draft}
			aria-label="Ask about the sample quotes"
			class="max-h-44 min-w-0 flex-1 resize-none border-none bg-transparent p-1 [field-sizing:content]"
			disabled={!!active}
			onkeydown={(event) => {
				if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
					event.preventDefault();
					void send();
				}
			}}
			placeholder="Ask a follow-up…"
			rows="3"
		></textarea>

		{#if active}<button class="rounded-full bg-muted p-3" onclick={stop} type="button">Stop</button>
		{:else}<button
				aria-label="Send"
				class="rounded-full bg-primary p-3 text-primary-foreground disabled:opacity-40"
				disabled={!draft.trim() || !model}
				type="submit"><ArrowUp size={18} /></button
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
		<img alt="" src={picoLogo} width="24" />Pico
	</div>

	<p class="pb-3 whitespace-pre-wrap wrap-anywhere">{answer}</p>
{/snippet}
