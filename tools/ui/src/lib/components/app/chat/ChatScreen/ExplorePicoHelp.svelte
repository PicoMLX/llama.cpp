<script lang="ts">
	import { picoHelpTopics } from './explore-pico-help';
	import { ArrowUpRight, ChevronLeft, ChevronRight, Search } from '@lucide/svelte';
	import { tick } from 'svelte';

	interface Props {
		view: 'home' | 'guide' | 'topic';
		onprompt: (prompt: string) => void;
		mapsAvailable: boolean;
	}

	let { mapsAvailable, onprompt, view = $bindable() }: Props = $props();
	const uid = $props.id();
	let expanded = $state('');
	let selected = $state('');
	let query = $state('');
	let previous: 'guide' | 'home' = 'home';
	let container: HTMLDivElement;
	let search: HTMLInputElement | undefined = $state();
	let back: HTMLButtonElement | undefined = $state();
	const topics = $derived(picoHelpTopics(mapsAvailable));
	const current = $derived(topics.find((topic) => topic.id === selected));
	const visibleTopics = $derived.by(() => {
		if (view === 'home') return topics.slice(0, 3);

		const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

		return topics.filter((topic) => {
			const content = [topic.question, topic.keywords, topic.answer, ...topic.steps]
				.join(' ')
				.toLowerCase();

			return words.every((word) => content.includes(word));
		});
	});

	$effect(() => {
		if (view === 'guide') search?.focus({ preventScroll: true });
	});

	async function selectQuestion(id: string) {
		if (view === 'guide') return showTopic(id);

		expanded = expanded === id ? '' : id;

		if (expanded) {
			await tick();
			document.getElementById(uid + '-' + id + '-answer')?.scrollIntoView({ block: 'nearest' });
		}
	}

	async function showTopic(id: string) {
		previous = view === 'guide' ? 'guide' : 'home';
		selected = id;
		view = 'topic';
		await tick();
		back?.focus();
	}

	async function goBack() {
		const fromTopic = view === 'topic';

		view = fromTopic ? previous : 'home';

		if (view === 'home') query = '';

		await tick();

		if (fromTopic) {
			document.getElementById(uid + '-' + selected)?.focus();
		} else {
			container?.parentElement
				?.querySelector<HTMLButtonElement>('button[aria-label="Pico Help"]')
				?.focus();
		}
	}

	function insert(prompt: string) {
		query = '';
		expanded = '';
		view = 'home';
		onprompt(prompt);
	}

	function handleSearch(event: KeyboardEvent) {
		if (event.isComposing) return;

		if (event.key === 'Enter' && query.trim() && visibleTopics.length) {
			event.preventDefault();
			void showTopic(visibleTopics[0].id);
		} else if (event.key === 'Escape' && !query) {
			event.preventDefault();
			event.stopPropagation();
			void goBack();
		}
	}
</script>

{#snippet badge(topic: (typeof topics)[number])}
	<span
		aria-hidden="true"
		class="grid size-[29px] shrink-0 place-items-center rounded-[8px] bg-linear-to-br {topic.tint} text-white"
	>
		<topic.icon size={18} strokeWidth={2.1} />
	</span>
{/snippet}

<div bind:this={container} class="help">
	{#if view !== 'home'}
		<div class="guide-bar">
			<button bind:this={back} class="link -ms-1" onclick={goBack} type="button">
				<ChevronLeft aria-hidden="true" class="rtl:rotate-180" size={20} /> Back
			</button>

			<h2>Pico Help</h2>
		</div>
	{/if}

	{#if view === 'topic' && current}
		<div class="pt-2 pb-4">
			{@render badge(current)}

			<h3 class="my-3 text-[23px] leading-tight font-bold tracking-tight">{current.question}</h3>

			<p>{current.answer}</p>

			<ol>
				{#each current.steps as step (step)}
					<li>{step}</li>
				{/each}
			</ol>

			<button class="action" onclick={() => insert(current.prompt)} type="button">
				{current.action}
				<ArrowUpRight aria-hidden="true" size={15} strokeWidth={2.35} />
			</button>
		</div>
	{:else}
		{#if view === 'guide'}
			<label class="search">
				<Search aria-hidden="true" size={18} />

				<input
					bind:this={search}
					bind:value={query}
					aria-label="Search Pico Help"
					autocomplete="off"
					onkeydown={handleSearch}
					placeholder="Search Pico Help"
					type="search"
				/>
			</label>
		{/if}

		<h3 class="group-title">{view === 'home' ? 'About This Chat' : 'Help Topics'}</h3>

		<div class:results={view === 'guide'} style:--count={topics.length}>
			{#each visibleTopics as topic (topic.id)}
				{@const id = uid + '-' + topic.id}
				{@const open = expanded === topic.id}
				<div class="row">
					<button
						aria-controls={view === 'home' ? id + '-answer' : undefined}
						aria-expanded={view === 'home' ? open : undefined}
						class="question"
						{id}
						onclick={() => selectQuestion(topic.id)}
						type="button"
					>
						{@render badge(topic)}

						<span class="flex-1">{topic.question}</span>

						<ChevronRight aria-hidden="true" class="chevron" size={16} strokeWidth={2.5} />
					</button>

					{#if view === 'home'}
						<div class="answer" hidden={!open} id={id + '-answer'}>
							{#if open}
								<p>{topic.answer}</p>

								<button class="link" onclick={() => showTopic(topic.id)} type="button">
									View guide <ChevronRight aria-hidden="true" class="rtl:rotate-180" size={14} />
								</button>
							{/if}
						</div>
					{/if}
				</div>
			{:else}
				<p class="py-3 text-[var(--ep-sub)]" role="status">
					No matching topics. Try “PDF”, “models” or “chats”.
				</p>

				<button class="link" onclick={() => insert(query.trim())} type="button">
					Ask Pico in Chat <ArrowUpRight aria-hidden="true" size={15} />
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.help {
		--inset: 42px;
		--question-height: 52px;
		color: var(--ep-ink);
		font-size: 15px;
		line-height: 1.48;
		letter-spacing: -0.22px;
	}

	button {
		display: flex;
		cursor: pointer;
		align-items: center;
		text-align: start;
	}

	.guide-bar {
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
		min-height: 57px;
		padding-bottom: 13px;
	}

	h2,
	.group-title {
		font-size: 17px;
		font-weight: 640;
		line-height: 1.3;
		letter-spacing: -0.42px;
	}

	.group-title {
		margin: 21px 1px 6px;
		font-size: 18px;
	}

	.search {
		display: flex;
		align-items: center;
		gap: 8px;
		padding-inline: 11px;
		border-radius: 12px;
		color: var(--ep-sub);
		background: var(--ep-fill);
	}

	.search:focus-within {
		outline: 2px solid var(--ep-accent);
		outline-offset: 1px;
	}

	.search input:focus {
		outline: none;
		box-shadow: none;
	}

	.search input {
		width: 100%;
		min-width: 0;
		min-height: 42px;
		border: 0;
		padding: 0;
		font: inherit;
		font-size: 16px;
		background: transparent;
		color: var(--ep-ink);
	}

	/* Keep the search field in place as the list filters in the centered chat. */
	.results {
		min-height: calc((var(--question-height) + 1px) * var(--count) - 1px);
	}

	.row + .row::before {
		content: '';
		display: block;
		height: 1px;
		background: var(--ep-hair);
		margin-inline-start: var(--inset);
	}

	.question {
		width: 100%;
		gap: calc(var(--inset) - 30px);
		min-height: var(--question-height);
		padding: 8px 1px;
		font-weight: 460;
	}

	.question :global(.chevron) {
		color: var(--ep-sub);
		opacity: 0.68;
	}

	.question:dir(rtl) :global(.chevron) {
		transform: rotate(180deg);
	}

	.question[aria-expanded='true'] :global(.chevron) {
		transform: rotate(90deg);
	}

	.answer {
		scroll-margin-block: 8px;
		padding-inline: var(--inset) 24px;
		padding-bottom: 7px;
		font-size: 14px;
		color: var(--ep-sub);
	}

	.link {
		width: fit-content;
		min-height: 44px;
		gap: 3px;
		font-weight: 500;
		color: var(--ep-accent);
	}

	ol {
		margin-block: 18px 22px;
		counter-reset: step;
	}

	li {
		display: flex;
		gap: 11px;
		align-items: baseline;
		margin-block: 11px;
	}

	li::before {
		counter-increment: step;
		content: counter(step);
		flex: 0 0 24px;
		border-radius: 50%;
		font-size: 13px;
		font-weight: 600;
		line-height: 24px;
		text-align: center;
		background: var(--ep-fill);
		color: var(--ep-sub);
	}

	.action {
		gap: 6px;
		padding: 7px 15px;
		min-height: 36px;
		border-radius: 24px;
		font-size: 14px;
		font-weight: 590;
		background: var(--ep-blue);
		color: white;
	}

	@media (pointer: coarse) {
		.action {
			min-height: 44px;
		}
	}

	@media (hover: hover) {
		.question:hover {
			color: var(--ep-accent);
		}
		.link:hover,
		.action:hover {
			opacity: 0.8;
		}
	}

	@container (max-width: 446px) {
		.help {
			--inset: 40px;
			font-size: 14.5px;
		}

		.group-title {
			margin: 17px 1px 5px;
		}
		.answer {
			padding-inline-end: 8px;
		}
		.guide-bar {
			grid-template-columns: 1fr auto;
			min-height: 47px;
			padding-bottom: 3px;
		}
	}
</style>
