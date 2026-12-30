<script lang="ts">
	import DiagnosticIssues from './DiagnosticIssues.svelte';
	import { eligibleExamples, type ExampleID, examplePrompts, visibilityKey } from './explore-pico';
	import ExplorePicoHelp from './ExplorePicoHelp.svelte';
	import {
		chooseWelcome,
		finishWelcome,
		hideWelcome,
		progressKey,
		readWelcome,
		recentChat,
		shownThisVisit,
		showOnce,
		type Welcome
	} from './welcome';
	import { ArrowUp, ArrowUpRight, BookOpen, EyeOff } from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import picoLogo from '$lib/assets/pico-logo.svg';
	import { ModelCapability, ToolSource } from '$lib/enums';
	import { RouterService } from '$lib/services/router.service';
	import {
		chatStorageStore,
		conversationsStore,
		modelsStore,
		recordingNoticeStore,
		serverStore,
		settingsStore,
		toolsStore
	} from '$lib/stores';

	let {
		attachments = [],
		busy = false,
		name,
		offline = false,
		onattach,
		onexample,
		onown,
		onprompt,
		onquotes,
		sampleQuotesAttached = false
	}: {
		name?: string;
		busy?: boolean;
		offline?: boolean;
		sampleQuotesAttached?: boolean;
		attachments?: string[];
		onattach?: () => void;
		onprompt: (prompt: string, pdf?: boolean) => boolean | void;
		onquotes: () => void;
		onown?: () => boolean;
		onexample: (id: ExampleID) => boolean;
	} = $props();
	// The authenticated list is scoped to the current account. Check the chat's
	// own switches too, even before it has a saved conversation.
	const mapsAvailable = $derived.by(() => {
		const tool = toolsStore.getPicoTool('maps_directions');
		const prefs = conversationsStore.preferences;
		const active = modelsStore.activeModelId;
		const model = active && modelsStore.findModelByName(active);

		return !!(
			model &&
			(!model.capabilities.length || model.capabilities.includes(ModelCapability.TOOL_USE)) &&
			tool?.app?.resourceUri === 'ui://pico/maps' &&
			tool.app.callable &&
			tool.app.serverLabel === 'pico' &&
			!tool.app.connectorKey &&
			tool.modelVisible !== false &&
			prefs.isCategoryEnabled(ToolSource.PICO) &&
			prefs.isToolEnabled(toolsStore.getPicoToolKey(tool.name))
		);
	});

	const available = $derived(
		eligibleExamples(
			serverStore.isPicoServer && serverStore.props?.example_library === 'quotes-v1',
			mapsAvailable
		)
	);
	let view = $state<'home' | 'guide'>('home');
	let settingsOpen = $state(false);
	let selected = $state<ExampleID>();
	let conflict = $state(false);
	const storageKey = $derived(visibilityKey(String(settingsStore.config.apiKey ?? '')));
	let auto = $state.raw<Welcome>();
	// Never let a sync or deletion retarget an already visible action.
	let offered = $state<string>();
	let manual = $state(false);
	let optedOut = $derived(readWelcome(storageKey).hidden);
	const ready = $derived(
		conversationsStore.isInitialized &&
			!chatStorageStore.pending &&
			!recordingNoticeStore.notice &&
			!serverStore.loading &&
			!!(modelsStore.activeModelId || serverStore.isModelMode)
	);
	const target = $derived(
		chatStorageStore.currentServerAccount && !offline && ready
			? recentChat(conversationsStore.conversations, Date.now())
			: undefined
	);
	const hasHistory = $derived(
		conversationsStore.conversations.some((row) => !row.archived && !!row.currNode)
	);
	const returning = $derived(hasHistory || readWelcome(storageKey).sessions > 0);
	const greeting = $derived.by(() => {
		if (sampleQuotesAttached)
			return name ? `Let's compare quotes, ${name}.` : 'Compare the three quotes';

		if (attachments.length)
			return attachments.length === 1 ? 'Ask about your file' : 'Ask about your files';

		if (busy || conversationsStore.newChatRevision) return 'How can I help?';

		if (returning) return name ? 'Welcome back, ' + name + '.' : 'Welcome back.';

		return name ? 'Hi, ' + name + '.' : 'How can I help?';
	});
	const preferred = $derived(auto?.kind === 'example' ? auto.id : undefined);
	const current = $derived(
		available.find((item) => item.id === (selected ?? preferred)) ?? available[0]
	);
	const hidden = $derived(
		!manual && (!preferred || busy || !ready || !available.some((item) => item.id === preferred))
	);
	const resume = $derived(
		auto?.kind === 'resume' &&
			!manual &&
			!busy &&
			target &&
			target.id === offered &&
			!conversationsStore.newChatRevision
	);
	$effect(() => {
		if (auto || !ready || busy || offline || view !== 'home' || manual) return;

		const now = Date.now();
		const choice = chooseWelcome(
			{
				blocked: busy,
				examples: available.map((item) => item.id),
				explicit: !!(conversationsStore.newChatRevision || conversationsStore.activeConversation),
				hasHistory,
				now,
				recent: !!target,
				recovery: offline,
				shown: shownThisVisit(storageKey)
			},
			readWelcome(storageKey)
		);
		const tip =
			choice.kind === 'example' ? choice.id : choice.kind === 'resume' ? 'resume' : undefined;

		if (choice.kind === 'resume') offered = target?.id;

		auto = tip && !showOnce(storageKey, tip, now) ? { kind: 'start' } : choice;
	});
	export function hasOpenSettings() {
		return settingsOpen;
	}
	function sync(event: StorageEvent) {
		if (event.key && event.key !== storageKey && event.key !== progressKey(storageKey)) return;

		const progress = readWelcome(storageKey);

		optedOut = progress.hidden;
		const tip = auto?.kind === 'resume' ? 'resume' : preferred;

		if (
			!event.key ||
			optedOut ||
			(preferred && progress.sessions >= 2) ||
			(tip && progress.tips[tip]?.retired)
		)
			auto = { kind: 'start' };
	}
	function toggle() {
		conflict = false;

		if (hidden) {
			manual = true;

			return;
		}

		if (!manual) {
			optedOut = true;
			hideWelcome(storageKey, true);
		}

		selected = undefined;
		auto = { kind: 'start' };
		manual = false;
	}
	function dismissResume() {
		finishWelcome(storageKey, 'resume');
		auto = { kind: 'start' };
	}
	function reopen() {
		if (!resume || !target || !chatStorageStore.currentServerAccount) return;

		const latest = recentChat(conversationsStore.conversations, Date.now());

		if (latest?.id !== target.id) return;

		dismissResume();
		void goto(RouterService.chat(latest.id));
	}
	function start() {
		conflict = false;

		if (current.id === 'quotes') {
			if (busy) conflict = true;
			else onquotes();
		} else conflict = !onexample(current.id);
	}
</script>

<svelte:window onstorage={sync} />
<section aria-label="Explore Pico" class="explore-pico">
	{#if view === 'home'}
		<div class="heading">
			{#if offline}<h1>Pico is unavailable</h1>{:else}<h1>
					<img alt="" height="36" src={picoLogo} width="36" />{hidden ||
					(name && current.id === 'quotes')
						? greeting
						: 'Explore Pico'}
				</h1>{/if}

			{#if !offline}<button
					aria-label={hidden ? 'Explore examples' : manual ? 'Close examples' : 'Hide examples'}
					class="toggle"
					onclick={toggle}
					type="button"
				>
					{#if hidden}Explore examples{:else if manual}Close examples{:else}<EyeOff
							size={16}
						/><span>Hide examples</span>{/if}
				</button>
			{/if}<button
				aria-label="Pico Help"
				class="help"
				onclick={() => (view = 'guide')}
				type="button"><BookOpen size={17} /><span>Pico Help</span></button
			>
		</div>

		{#if offline}<p role="status">
				Check the connection to your server. You can still browse Pico Help.
			</p>{:else}<DiagnosticIssues />{/if}

		{#if resume}
			<div class="flex flex-wrap items-center justify-between gap-2 py-2">
				<button class="try" onclick={reopen} type="button"
					>Pick up where you left off? <ArrowUpRight size={15} /></button
				>

				<button class="min-h-11 px-2 text-sm" onclick={dismissResume} type="button">Dismiss</button>
			</div>
		{/if}

		{#if hidden && !resume && !offline && !busy && ready && !attachments.length}
			<div class="alternatives starters">
				{#if onattach}<button onclick={onattach} type="button"
						>Add a file <ArrowUpRight size={14} /></button
					>{/if}

				<button
					onclick={() =>
						(conflict =
							onprompt(
								'Turn these notes into a short action list with owners and deadlines. Flag anything missing.\n\n'
							) === false)}
					type="button"
				>
					Organize notes <ArrowUpRight size={14} />
				</button>

				<button
					onclick={() =>
						(conflict =
							onprompt(
								'Help me draft a reply to this email. Ask me about anything you need before writing it.\n\n'
							) === false)}
					type="button"
				>
					Draft a reply <ArrowUpRight size={14} />
				</button>
			</div>
		{/if}

		{#if !hidden && !offline}
			{#if manual && optedOut}<button
					class="min-h-11 text-sm underline"
					onclick={() => {
						optedOut = false;
						hideWelcome(storageKey, false);
					}}
					type="button">Suggest examples again on future visits</button
				>{/if}

			<div class="featured" data-scene={current.id}>
				<div class="copy">
					<div aria-atomic="true" aria-live="polite">
						<span class="category">
							{#if current.id === 'quotes'}<span class="example-label">Example</span
								>{:else}<current.icon size={16} />{/if}
							{current.label}
						</span>

						<h2>
							{#if current.id === 'quotes'}Which quote should <em>I choose?</em
								>{:else}{current.title}{/if}
						</h2>

						<p>
							{current.id === 'quotes'
								? 'Compare three sample quotes for a new espresso machine at Northstar Coffee.'
								: examplePrompts[current.id]}
						</p>
					</div>

					<div class="mt-4 flex flex-wrap items-center gap-x-3">
						<button class="try" onclick={start} type="button"
							>{#if current.id === 'quotes'}Compare quotes <ArrowUp size={15} />{:else}Try in Chat <ArrowUpRight
									size={15}
								/>{/if}</button
						>

						{#if current.id === 'quotes' && onown}<button
								class="py-2 text-sm font-medium underline underline-offset-4"
								onclick={() => (conflict = !onown?.())}
								type="button">Use my files</button
							>{/if}
					</div>
				</div>
			</div>

			<div class="alternatives">
				{#each available.filter((item) => item !== current) as option (option.id)}
					<button
						onclick={() => {
							selected = option.id;
							conflict = false;
						}}
						type="button"><option.icon size={16} />{option.title}</button
					>
				{/each}
			</div>

			{#if conflict}<p class="alert" role="status">
					Your draft is safe. Start a new chat or clear the message and attachments to try this
					example.
				</p>{/if}
		{/if}
	{/if}

	<ExplorePicoHelp
		bind:settingsOpen
		bind:view
		{attachments}
		{mapsAvailable}
		{offline}
		{onattach}
		{onprompt}
		topicId={offline
			? 'diagnostics'
			: hidden
				? attachments.length
					? 'pdf'
					: busy
						? 'passage'
						: resume
							? 'chats'
							: 'pdf'
				: current.id === 'quotes' || attachments.length
					? 'pdf'
					: current.id === 'maps'
						? 'tools'
						: 'chats'}
	/>
</section>

<style>
	.explore-pico {
		color-scheme: light;
		--ep-surface: light-dark(#fff, #1c1c1e);
		--ep-ink: light-dark(#1c1c1e, #f5f5f7);
		--ep-sub: light-dark(#5c5c63, #b8b8bf);
		--ep-accent: light-dark(#0064d8, #62acff);
		--ep-blue: light-dark(#006ae5, #0969dc);
		--ep-hair: light-dark(#e0e0e4, #3a3a3c);
		--ep-fill: light-dark(#f3f3f7, #2c2c2e);
		container-type: inline-size;
		margin: auto auto 0;
		min-height: 0;
		overflow-y: auto;
		scrollbar-width: thin;
		width: 100%;
		max-width: 646px;
		padding: 17px clamp(14px, 3vw, 21px) 9px;
		border: 1px solid light-dark(#d9d9df, #454549);
		border-radius: 21px;
		box-shadow:
			0 6px 24px #11142508,
			0 2px 5px #11142505;
		background: var(--ep-surface);
		color: var(--ep-ink);
		font:
			400 15px/1.4 -apple-system,
			BlinkMacSystemFont,
			'Helvetica Neue',
			sans-serif;
		letter-spacing: -0.22px;
	}

	:global(.dark) .explore-pico {
		color-scheme: dark;
	}

	.heading,
	h1,
	button,
	.category,
	.alternatives {
		display: flex;
		align-items: center;
	}

	.heading {
		min-height: 42px;
		justify-content: space-between;
		gap: 6px;
		margin-bottom: 15px;
	}

	h1 {
		overflow-wrap: anywhere;
		gap: 11px;
		font-size: 24px;
		line-height: 1.17;
		letter-spacing: -0.84px;
		font-weight: 700;
	}

	button {
		position: relative;
		justify-content: center;
		gap: 6px;
		border-radius: 22px;
		font-size: 14px;
		touch-action: manipulation;
	}

	button:hover {
		filter: brightness(0.94);
	}
	button:active {
		opacity: 0.72;
	}

	.help {
		background: var(--ep-fill);
		font-weight: 520;
		padding: 0 13px;
		height: 34px;
	}

	.help::after,
	.try::after {
		content: '';
		position: absolute;
		inset: -5px 0;
	}

	.featured {
		position: relative;
		isolation: isolate;
		display: flex;
		align-items: center;
		min-height: 211px;
		border-radius: 16px;
		overflow: hidden;

		background: var(--wash);
	}

	[data-scene='maps'] {
		--wash: light-dark(#ebf5ff, #182f45);
		--label: light-dark(#135f9e, #a4d9ff);
		--art: url('$lib/assets/explore-pico/maps-light.webp?no-inline');
		color: light-dark(#102e4a, #f6fbff);
	}

	:global(.dark) [data-scene='maps'] {
		--art: url('$lib/assets/explore-pico/maps-dark.webp?no-inline');
	}

	[data-scene='sales'] {
		--wash: light-dark(#e9f9f3, #122e30);
		--label: light-dark(#006c5a, #89ead7);
		--tint: light-dark(#ade9df, #1e5f5d);
		--art: url('$lib/assets/explore-pico/steps-light.webp?no-inline');
		color: light-dark(#113a37, #eefefd);
	}

	:global(.dark) [data-scene='sales'] {
		--art: url('$lib/assets/explore-pico/steps-dark.webp?no-inline');
	}

	[data-scene='notes'] {
		--wash: light-dark(#fff5e4, #382a21);
		--label: light-dark(#94510a, #ffc98c);
		--tint: light-dark(#ffd79b, #845133);
		--art: url('$lib/assets/explore-pico/notes.webp?no-inline');
		color: light-dark(#472914, #fff8ed);
	}

	.featured::before {
		content: '';
		position: absolute;
		inset: 0 0 0 29%;
		z-index: -1;
		background:
			var(--art) right 16% center / auto 100% no-repeat,
			linear-gradient(to top right, var(--wash), var(--tint, var(--wash)));
		mask-image: linear-gradient(to right, transparent, #0002 21%, black 52%);
	}

	[data-scene='maps']::before {
		background: var(--art) 66% center / cover;
	}

	.copy {
		padding: 20px 0 20px 21px;
		width: 49%;
	}

	.category {
		color: var(--label);
		font-size: 13px;
		font-weight: 600;
		letter-spacing: -0.08px;
		gap: 6px;
	}

	.example-label {
		display: inline-block;
		padding: 2px 7px;
		border: 1px solid currentColor;
		border-radius: 6px;
		font-size: 11px;
		line-height: 1.2;
		font-weight: 650;
		letter-spacing: 0.03em;
	}

	h2 {
		font-size: 22px;
		text-wrap: balance;
		line-height: 1.17;
		letter-spacing: -0.65px;
		font-weight: 680;
		margin: 7px 0 5px;
	}

	p {
		font-size: 14.5px;
		line-height: 1.38;
		max-width: 255px;
		letter-spacing: -0.15px;
		text-wrap: pretty;
	}

	.try {
		color: var(--ep-surface);
		background: var(--ep-ink);
		padding: 7px 15px;
		min-height: 35px;
		font-weight: 590;
	}

	@container (max-width: 540px) {
		.copy {
			padding-left: 17px;
			width: 55%;
		}
		h2 {
			font-size: 21px;
		}
		.featured::before {
			background-position: right center;
			mask-image: linear-gradient(to right, transparent 8%, #0001 30%, black 60%);
		}
	}

	@container (max-width: 446px) {
		.heading {
			min-height: 36px;
			margin-bottom: 11px;
		}
		h1 {
			gap: 8px;
			font-size: 21px;
			letter-spacing: -0.66px;
		}
		h1 img {
			width: 31px;
			height: 31px;
		}
		.help {
			font-size: 13px;
			gap: 5px;
			padding: 0 10px;
		}
		.featured {
			min-height: 253px;
			align-items: end;
		}
		.featured::before {
			inset: 0 0 auto;
			height: 124px;
			background-position: center top;
			mask-image: linear-gradient(to bottom, black 60%, transparent);
		}
		.copy {
			width: 100%;
			padding: 101px 15px 16px;
		}
		.category {
			display: none;
		}
		[data-scene='quotes'] .category {
			display: flex;
			flex-wrap: wrap;
			font-size: 12px;
		}
		p {
			font-size: 14px;
			line-height: 1.33;
			max-width: 335px;
		}
		h2 {
			font-size: 20px;
			margin-bottom: 4px;
		}
	}

	@container (max-width: 414px) {
		h1 {
			flex-basis: 100%;
			font-size: 21px;
		}
		.toggle {
			margin-left: 0;
		}
		.toggle span {
			display: none;
		}
		.toggle {
			min-width: 40px;
		}
	}
	@container (max-width: 325px) {
		.help span {
			display: none;
		}
	}
	.featured .try {
		color: #171814;
		background: light-dark(#c5f62d, #c9ff00);
		padding: 8px 16px;
	}
	[data-scene='quotes'] {
		--label: light-dark(#565e53, #d1d2d7);
		background: radial-gradient(
			ellipse 64% 135% at 77% 55%,
			light-dark(#e3edbc, #41424c),
			light-dark(#f5f6f2, #212228) 93%
		);
		min-height: 228px;
		box-shadow: inset 0 0 0 1px #8080800b;
	}
	[data-scene='quotes']::after {
		content: '';
		position: absolute;
		inset: 0;
		z-index: -2;
		background: radial-gradient(light-dark(#656f422b, #ffffff26) 0.76px, transparent 1px) 0 0 / 12px
			12px;
		mask-image: linear-gradient(to right, transparent 10%, black);
	}
	[data-scene='quotes']::before {
		inset: 0 2% 0 53%;
		height: auto;
		mask-image: none;
		background: url('$lib/assets/explore-pico/coffee.webp?no-inline') center / contain no-repeat;
		filter: drop-shadow(0 10px 8px #25250520);
	}
	[data-scene='quotes'] .copy {
		width: 53%;
		padding: 22px 0 22px 22px;
	}
	[data-scene='quotes'] h2 {
		font-size: 25px;
		letter-spacing: -0.95px;
		line-height: 1.1;
		margin: 9px 0 7px;
	}
	h2 em {
		font-style: normal;
		color: light-dark(#466000, #c9ff00);
	}
	[data-scene='quotes'] .category {
		display: flex;
	}
	@container (max-width:490px) {
		[data-scene='quotes'] .copy {
			width: 60%;
			padding: 17px 0 17px 13px;
		}
		[data-scene='quotes'] h2 {
			font-size: 20px;
			letter-spacing: -0.7px;
		}
		[data-scene='quotes']::before {
			inset: 0 1% 0 60%;
		}
		[data-scene='quotes'] {
			align-items: center;
			min-height: 212px;
		}
		[data-scene='quotes'] .category {
			font-size: 11.5px;
		}
		[data-scene='quotes'] button {
			font-size: 13px;
		}
		.heading h1 {
			flex-basis: auto;
			font-size: 20px;
			gap: 6px;
		}
		.heading .toggle {
			margin-left: auto;
		}
		.help span,
		.toggle span {
			display: none;
		}
	}
	.alternatives {
		flex-wrap: wrap;
		gap: 4px 16px;
		margin-top: 8px;
	}
	.alternatives button,
	.toggle {
		font-size: 13px;
		min-height: 42px;
		color: var(--ep-sub);
		text-align: left;
	}
	.alternatives button:hover,
	.toggle:hover {
		text-decoration: underline;
	}
	.starters button {
		background: var(--ep-fill);
		border-radius: 12px;
		color: var(--ep-ink);
		padding: 0 12px;
		font-weight: 520;
	}
	.starters {
		gap: 8px;
	}
	.toggle {
		margin-left: auto;
	}
	.heading {
		flex-wrap: wrap;
	}
	.alert {
		max-width: none;
		color: var(--ep-sub);
		padding: 8px 0;
	}
</style>
