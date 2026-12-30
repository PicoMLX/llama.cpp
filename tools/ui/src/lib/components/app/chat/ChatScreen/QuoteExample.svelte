<script lang="ts">
	import {
		compareQuotes,
		createPresentation,
		downloadQuote,
		type Exchange,
		type Slide,
		suppliers
	} from './example-library';
	import {
		deadlineQuestion,
		examplePrompts,
		nextQuestion,
		noteQuestion,
		priceQuestion
	} from './explore-pico';
	import { deliveryQuestion, type quoteEvidence, usd } from './quote-evidence';
	import QuoteSlides from './QuoteSlides.svelte';
	import { ArrowUp, ChevronDown, FileText, Paperclip, Presentation, X } from '@lucide/svelte';
	import picoLogo from '$lib/assets/pico-logo.svg';
	import { ChatFormInputFileInputInvisible, ModelsSelector } from '$lib/components/app';
	import { serverStore } from '$lib/stores';
	import { onDestroy, onMount, tick } from 'svelte';

	let {
		composerTop,
		fromSetup = false,
		model,
		onclose,
		oncomplete,
		onown
	}: {
		fromSetup?: boolean;
		composerTop?: number;
		oncomplete?: () => void;
		onown: (files?: File[]) => boolean;
		model: string | null | undefined;
		onclose: () => void;
	} = $props();
	let draft = $state<string>(deliveryQuestion);
	type Evidence = ReturnType<typeof quoteEvidence>;
	let turns = $state<(Exchange & { facts?: Evidence })[]>([]);
	let composer: HTMLFormElement;
	onMount(() => {
		// Only an explicit Ask Pico click can submit. Opening a setup URL only stages it.
		if (fromSetup) return;

		if (composerTop !== undefined && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
			const offset = composerTop - composer.getBoundingClientRect().top;

			composer.animate([{ transform: 'translateY(' + offset + 'px)' }, { transform: 'none' }], {
				duration: 330,
				easing: 'cubic-bezier(.2,.75,.25,1)'
			});
		}

		void send();
	});
	let pending = $state('');
	let stream = $state('');
	let evidence = $state<Evidence>();
	let reading = $state(false);
	let error = $state('');
	let pdfError = $state('');
	let active = $state.raw<AbortController>();
	let conflict = $state(false);
	let picker: ChatFormInputFileInputInvisible;
	let slides = $state.raw<Slide[]>();
	let generating = $state(false);
	let deckError = $state('');

	function streamText(request: AbortController): (chunk: string) => void {
		return (chunk) => {
			if (active !== request) return;

			const follow = transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop < 52;

			stream += chunk;

			if (follow) void bottom();
		};
	}

	async function present() {
		const facts = turns.at(-1)?.facts;

		if (!model || !facts || active) return;

		const request = new AbortController();

		active = request;
		generating = true;
		deckError = '';
		void bottom();
		try {
			const result = await createPresentation(
				facts,
				turns,
				model,
				request.signal,
				streamText(request)
			);

			if (active === request) slides = result;
		} catch (cause) {
			if (active !== request) return;

			deckError =
				cause instanceof Error && cause.name === 'insufficient_memory'
					? cause.message
					: 'The model couldn’t finish a usable presentation. Try again or choose another model.';
			void bottom();
		} finally {
			if (active === request) stop();
		}
	}
	const suggestions = $derived.by(() => {
		if (
			active ||
			error ||
			draft ||
			turns[0]?.question !== deliveryQuestion ||
			!nextQuestion('quotes', turns[0].answer)
		)
			return [];

		if (turns.length === 1)
			return [
				{ label: 'How much extra?', prompt: priceQuestion },
				{ label: 'Can we open in three weeks?', prompt: deadlineQuestion }
			];

		if (
			turns.length === 2 &&
			[deadlineQuestion, priceQuestion].includes(turns[1].question) &&
			nextQuestion('quotes', turns[1].answer)
		)
			return [{ label: 'Draft an email', prompt: noteQuestion }];

		return [];
	});
	const files = new AbortController();
	let input: HTMLTextAreaElement;
	let transcript: HTMLDivElement;
	async function bottom() {
		await tick();

		if (transcript) transcript.scrollTop = transcript.scrollHeight;
	}
	function stop() {
		generating = false;
		active?.abort();
		active = undefined;

		if (pending) draft = pending;

		pending = '';
		stream = '';
	}
	onDestroy(() => {
		active?.abort();
		active = undefined;
		files.abort();
	});
	async function send(prompt = draft) {
		const question = prompt.trim();

		if (!model || !question || active) return;

		const request = new AbortController();

		active = request;
		draft = '';
		evidence = undefined;
		conflict = false;
		reading = true;
		pending = question;
		deckError = '';
		error = '';
		void bottom();
		try {
			const answer = await compareQuotes(
				question,
				turns,
				model,
				request.signal,
				streamText(request),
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

			turns.push({ answer, facts: evidence, question });
			pending = '';
		} catch (cause) {
			if (active === request) {
				error =
					cause instanceof Error && cause.name === 'insufficient_memory'
						? cause.message
						: evidence
							? 'The model couldn’t finish its reply. Try again or choose another model.'
							: 'Pico couldn’t read the sample PDFs. Check the Example Library and try again.';
			}
		} finally {
			if (active === request) {
				stop();
				await bottom();

				if (matchMedia('(pointer:fine)').matches) input?.focus({ preventScroll: true });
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
	class="mx-auto flex min-h-0 w-full max-w-[646px] grow flex-col gap-2 pt-2"
>
	<div class="flex shrink-0 items-center justify-between gap-1 text-xs text-muted-foreground">
		<span>Northstar Coffee · 3 sample PDFs · Temporary chat</span>

		<button
			aria-label="Close"
			class="flex size-9 shrink-0 items-center justify-center rounded-full hover:bg-muted"
			onclick={onclose}
			title="Return to your draft"
			type="button"><X size={18} /></button
		>
	</div>

	<div bind:this={transcript} class="min-h-0 grow overflow-y-auto pb-3">
		{#each turns as turn (turn)}
			{@render exchange(turn.question, turn.answer)}

			{#if turn.facts}{@render sources(turn.facts)}{/if}
		{/each}

		{#if generating}
			<p class="py-4 text-sm text-muted-foreground" role="status">
				Writing slides from the quotes and this conversation…
			</p>

			{#if stream}
				<div class="space-y-2 pb-4 text-sm wrap-anywhere">
					{#each stream.split('\n').filter(Boolean) as line, index (index)}
						{#if line.startsWith('#')}
							<p class="pt-3 text-lg font-semibold">{line.replace(/^#+\s*/, '')}</p>
						{:else}
							<p>{line.replace(/^[-*] /, '• ')}</p>
						{/if}
					{/each}
				</div>
			{/if}
		{:else if active}
			{@render exchange(
				pending,
				stream || (reading ? 'Checking the quotes…' : 'Writing the answer…')
			)}

			{#if evidence}{@render sources(evidence)}{/if}
		{:else if error}
			<p class="text-sm text-destructive" role="alert">{error}</p>

			{#if evidence}
				{@render sources(evidence)}
			{/if}
		{/if}

		{#if deckError}<p class="text-sm text-destructive" role="alert">{deckError}</p>{/if}

		{#if pdfError}<p role="alert">{pdfError}</p>{/if}
	</div>

	{#if conflict}<p class="text-sm" role="status">
			Close this example to return to your draft. Clear the message and attachments first to use the
			comparison prompt.
		</p>{/if}

	<ChatFormInputFileInputInvisible
		bind:this={picker}
		onFileSelect={(files) => {
			conflict = !onown(files);
		}}
	/>

	{#if slides}
		<QuoteSlides onclose={() => (slides = undefined)} {slides} />
	{/if}

	{#if !active && turns.length}
		<div
			class="flex shrink-0 flex-wrap items-center gap-2 text-[13px] max-[480px]:gap-1 max-[480px]:text-xs"
		>
			{#each suggestions as suggestion (suggestion.prompt)}
				<button
					class="rounded-xl border px-3 py-2 hover:bg-muted"
					onclick={() => void send(suggestion.prompt)}
					type="button">{suggestion.label}</button
				>
			{/each}

			{#if !error && model}
				<button
					class="flex items-center gap-1.5 rounded-xl border px-3 py-2 hover:bg-muted"
					onclick={() => void present()}
					type="button"><Presentation size={15} />Create presentation</button
				>
			{/if}

			<button
				class="flex items-center gap-1.5 rounded-xl border px-3 py-2 hover:bg-muted"
				onclick={() => {
					conflict = !onown();

					if (!conflict) picker.click();
				}}
				type="button"><Paperclip size={15} />Use my files</button
			>
		</div>
	{/if}

	{#if !model}<span role="status"
			>{serverStore.supportsModelSelection
				? 'Choose a model to start.'
				: 'A default model is required on the server.'}</span
		>{/if}

	<form
		bind:this={composer}
		class="flex shrink-0 flex-col gap-2 rounded-3xl border bg-muted/40 p-3 shadow-sm focus-within:ring-1 focus-within:ring-foreground/35"
		onsubmit={(event) => {
			event.preventDefault();
			void send();
		}}
	>
		<textarea
			bind:this={input}
			bind:value={draft}
			aria-label="Ask about the sample quotes"
			class="max-h-36 min-h-12 w-full resize-none bg-transparent p-1 [field-sizing:content] focus:outline-none"
			disabled={!!active}
			onkeydown={(event) => {
				if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
					event.preventDefault();
					void send();
				}
			}}
			placeholder="Ask a follow-up…"
			rows="2"
		></textarea>

		<div class="flex items-center justify-end gap-2 text-sm">
			{#if serverStore.supportsModelSelection}<ModelsSelector
					disabled={!!active}
					forceForegroundText
					useGlobalSelection
				/>{/if}

			{#if active}<button class="rounded-full bg-muted px-3 py-2" onclick={stop} type="button"
					>Stop</button
				>
			{:else}<button
					aria-label="Send"
					class="rounded-full bg-primary p-2.5 text-primary-foreground disabled:opacity-40"
					disabled={!draft.trim() || !model}
					type="submit"><ArrowUp size={18} /></button
				>{/if}
		</div>
	</form>
</section>
{#snippet sources(facts: Evidence)}
	<div class="mb-5 divide-y rounded-2xl border px-4 text-sm">
		{#each facts.sources as source (source.supplier)}
			<details>
				<summary class="flex cursor-pointer items-center gap-2 py-3">
					<FileText size={16} /><span class="font-medium">{source.supplier}.pdf</span>

					<span class="ml-auto text-muted-foreground">First year · {usd(source.total)}</span
					><ChevronDown size={14} />
				</summary>

				<p class="text-sm text-muted-foreground">{source.line}</p>

				{#each source.pages as page (page.page)}
					<p class="mt-3 text-xs whitespace-pre-wrap">{page.text}</p>
				{/each}

				<button
					class="my-2 underline underline-offset-4"
					onclick={() => download(source.supplier)}
					type="button">Download {source.supplier} PDF</button
				>
			</details>
		{/each}
	</div>
{/snippet}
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
