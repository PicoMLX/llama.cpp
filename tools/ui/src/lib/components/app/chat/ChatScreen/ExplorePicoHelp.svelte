<script lang="ts">
	import { type HelpDestination, helpDestinations, picoHelpTopics } from './explore-pico-help';
	import { ArrowUpRight, ChevronDown, CircleHelp, Search, X } from '@lucide/svelte';
	import { DialogSettingsChat } from '$lib/components/app';
	import { tick } from 'svelte';

	interface Props {
		view: 'home' | 'guide';
		onprompt: (prompt: string, pdf?: boolean) => boolean | void;
		mapsAvailable: boolean;
		topicId?: string;
		settingsOpen?: boolean;
		offline?: boolean;
		attachments?: string[];
		onattach?: () => void;
	}

	let {
		attachments = [],
		mapsAvailable,
		offline = false,
		onattach,
		onprompt,
		settingsOpen = $bindable(false),
		topicId,
		view = $bindable()
	}: Props = $props();
	const uid = $props.id();
	let expanded = $state('');
	let query = $state('');
	let conflict = $state(false);
	let container: HTMLDivElement;
	let search: HTMLInputElement | undefined = $state();
	let destination = $state<HelpDestination>();
	let returnTo: HTMLButtonElement | undefined;

	const topics = $derived(picoHelpTopics(mapsAvailable, offline));
	const visibleTopics = $derived.by(() => {
		if (view === 'home') return topics.filter((topic) => topic.id === topicId);

		const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

		return topics.filter((topic) => {
			const content = [topic.question, topic.keywords, topic.answer, ...topic.steps]
				.join(' ')
				.toLowerCase();

			return words.every((word) => content.includes(word));
		});
	});
	$effect(() => {
		if (view === 'guide') search?.focus();
	});
	$effect(() => {
		if (!settingsOpen && returnTo) {
			const button = returnTo;

			returnTo = undefined;
			void tick().then(() => button.focus());
		}
	});
	function openSettings(target: HelpDestination, button: HTMLButtonElement) {
		returnTo = button;
		destination = target;
		settingsOpen = true;
	}
	async function select(id: string, keyboard = false) {
		expanded = expanded === id && !keyboard ? '' : id;
		conflict = false;
		await tick();

		if (keyboard) document.getElementById(uid + id)?.focus();

		if (expanded)
			document.getElementById(uid + id + '-answer')?.scrollIntoView({ block: 'nearest' });
	}
	async function close() {
		view = 'home';
		expanded = '';
		conflict = false;
		await tick();
		container?.parentElement
			?.querySelector<HTMLButtonElement>('button[aria-label="Pico Help"]')
			?.focus();
	}
	function insert(prompt: string, pdf = false) {
		const accepted = pdf ? onprompt(prompt, true) : onprompt(prompt);

		conflict = accepted === false;

		if (!conflict) {
			expanded = '';
			view = 'home';
		}
	}
	function handleKey(event: KeyboardEvent) {
		if (
			event.isComposing ||
			settingsOpen ||
			view !== 'guide' ||
			!container.contains(event.target as Node)
		)
			return;

		if (event.key === 'Enter' && event.target === search && query.trim() && visibleTopics.length) {
			event.preventDefault();
			void select(visibleTopics[0].id, true);
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();

			if (expanded) {
				const id = expanded;

				expanded = '';
				document.getElementById(uid + id)?.focus();
			} else if (query) {
				query = '';
				search?.focus();
			} else void close();
		}
	}
</script>

<svelte:window onkeydown={handleKey} />
<div bind:this={container} class="text-[15px] leading-relaxed">
	{#if view === 'guide'}
		<div class="mb-3 flex items-center justify-between">
			<h2 class="text-xl font-semibold tracking-tight">Pico Help</h2>

			<button class="flex min-h-11 items-center gap-1 text-sm" onclick={close} type="button"
				>Close <X size={16} /></button
			>
		</div>

		<label
			class="mb-2 flex items-center gap-2 rounded-xl bg-[var(--ep-fill)] px-3 focus-within:ring-2"
		>
			<Search size={17} />

			<input
				bind:this={search}
				bind:value={query}
				aria-label="Search Pico Help"
				autocomplete="off"
				class="min-h-11 w-full min-w-0 bg-transparent text-base focus:outline-none"
				oninput={() => {
					expanded = '';
					conflict = false;
				}}
				placeholder="Search Pico Help"
				type="search"
			/>
		</label>
	{/if}

	<div class:results={view === 'guide'}>
		{#each visibleTopics as topic (topic.id)}
			{@const id = uid + topic.id}
			{@const open = expanded === topic.id}
			{@const destinationLink =
				topic.id === 'pdf' || topic.id === 'chats' ? helpDestinations[topic.id] : undefined}
			<button
				aria-controls={id + '-answer'}
				aria-expanded={open}
				class="flex min-h-11 w-full items-center gap-2 py-2 text-left font-medium hover:text-[var(--ep-accent)]"
				{id}
				onclick={() => select(topic.id)}
				type="button"
			>
				{#if view === 'guide'}<topic.icon size={17} />{:else}<CircleHelp
						aria-hidden="true"
						size={16}
					/>{/if}

				<span class="flex-1">{topic.question}</span>

				<ChevronDown aria-hidden="true" class={open ? 'rotate-180' : ''} size={16} />
			</button>

			<div hidden={!open} id={id + '-answer'}>
				{#if open}
					<div class="mb-3 rounded-2xl bg-[var(--ep-fill)] px-4 py-3 text-sm">
						<div class="mb-1 font-semibold">Pico Help</div>

						<p>{topic.answer}</p>

						{#if topic.id === 'pdf'}
							<p class="mt-2 wrap-anywhere">
								{attachments.length
									? 'Attached here · ' + attachments.join(', ')
									: 'No files attached here.'}
							</p>
						{/if}

						{#if view === 'guide'}
							<ol class="mt-2 list-decimal space-y-1 ps-5">
								{#each topic.steps as step (step)}<li>{step}</li>{/each}
							</ol>
						{/if}

						<div class="mt-1 flex flex-wrap gap-x-4 font-medium text-[var(--ep-accent)]">
							{#if !offline && topic.id === 'pdf' && onattach}
								<button class="min-h-11" onclick={onattach} type="button">Add files</button>
							{/if}

							{#if !offline && topic.prompt}
								<button
									class="flex min-h-11 items-center gap-1"
									onclick={() => insert(topic.prompt, topic.id === 'pdf')}
									type="button">{topic.action}<ArrowUpRight aria-hidden="true" size={15} /></button
								>
							{/if}

							{#if destinationLink}
								<button
									class="min-h-11"
									onclick={(event) => openSettings(destinationLink, event.currentTarget)}
									type="button">{destinationLink.label}</button
								>
							{/if}
						</div>

						{#if conflict}<p role="status">
								Your draft is safe. Finish it or clear the message and attachments first.
							</p>{/if}
					</div>
				{/if}
			</div>
		{:else}
			{#if view === 'guide'}<p class="py-3" role="status">
					No matching topics. Try “PDF”, “models” or “chats”.
				</p>{/if}
		{/each}
	</div>
</div>

{#if destination}
	<DialogSettingsChat bind:open={settingsOpen} initialSection={destination.section} />
{/if}

<style>
	.results {
		min-height: 280px;
	}
	button {
		cursor: pointer;
	}
</style>
