<script lang="ts">
	import DiagnosticIssues from './DiagnosticIssues.svelte';
	import { examplePrompts } from './explore-pico';
	import ExplorePicoHelp from './ExplorePicoHelp.svelte';
	import {
		ArrowUpRight,
		BookOpen,
		ChartNoAxesColumn,
		ChevronLeft,
		ChevronRight,
		ListChecks,
		Map as MapIcon
	} from '@lucide/svelte';
	import picoLogo from '$lib/assets/pico-logo.svg';
	import { ModelCapability, ToolSource } from '$lib/enums';
	import { conversationsStore, modelsStore, toolsStore } from '$lib/stores';

	let { onprompt }: { onprompt: (prompt: string) => void } = $props();

	const examples = [
		{ icon: MapIcon, id: 'maps', label: 'Maps', title: 'Plan a scenic walk' },
		{ icon: ChartNoAxesColumn, id: 'steps', label: 'Charts', title: 'Chart my steps' },
		{ icon: ListChecks, id: 'notes', label: 'Writing', title: 'Organize my notes' }
	] as const;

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
			tool.modelVisible !== false &&
			prefs.isCategoryEnabled(ToolSource.PICO) &&
			prefs.isToolEnabled(toolsStore.getPicoToolKey(tool.name))
		);
	});
	const available = $derived(examples.filter((item) => item.id !== 'maps' || mapsAvailable));
	let view = $state<'home' | 'guide' | 'topic'>('home');
	let selected = $state<keyof typeof examplePrompts>();
	const current = $derived(available.find((item) => item.id === selected) ?? available[0]);

	function advance(direction: number) {
		const index = available.indexOf(current);

		selected = available[(index + direction + available.length) % available.length].id;
	}

	let start: Touch | undefined;

	function endSwipe(event: TouchEvent) {
		if (!start) return;

		const dx = event.changedTouches[0].clientX - start.clientX;
		const dy = event.changedTouches[0].clientY - start.clientY;

		start = undefined;

		if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) advance(dx < 0 ? 1 : -1);
	}
</script>

<section aria-label="Explore Pico" class="explore-pico">
	{#if view === 'home'}
		<div class="heading">
			<h1><img alt="" height="36" src={picoLogo} width="36" />Explore Pico</h1>

			<button aria-label="Pico Help" class="help" onclick={() => (view = 'guide')} type="button">
				<BookOpen size={17} /> <span>Pico Help</span>
			</button>
		</div>

		<DiagnosticIssues />

		<div
			aria-label="Featured examples"
			class="featured"
			data-scene={current.id}
			ontouchend={endSwipe}
			ontouchstart={(event) => (start = event.touches.length === 1 ? event.touches[0] : undefined)}
			role="group"
		>
			<div class="copy">
				<div aria-atomic="true" aria-live="polite">
					<span class="category"><current.icon size={16} />{current.label}</span>

					<h2>{current.title}</h2>

					<p>{examplePrompts[current.id]}</p>
				</div>

				<button class="try" onclick={() => onprompt(examplePrompts[current.id])} type="button">
					Try in Chat <ArrowUpRight size={15} strokeWidth={2.35} />
				</button>
			</div>

			<div class="controls">
				<button aria-label="Previous example" onclick={() => advance(-1)} type="button">
					<ChevronLeft size={17} strokeWidth={2.5} />
				</button>

				<button aria-label="Next example" onclick={() => advance(1)} type="button">
					<ChevronRight size={17} strokeWidth={2.5} />
				</button>
			</div>
		</div>
	{/if}

	<ExplorePicoHelp bind:view {mapsAvailable} {onprompt} />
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
	.controls {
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
		touch-action: pan-y;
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

	[data-scene='steps'] {
		--wash: light-dark(#e9f9f3, #122e30);
		--label: light-dark(#006c5a, #89ead7);
		--tint: light-dark(#ade9df, #1e5f5d);
		--art: url('$lib/assets/explore-pico/steps-light.webp?no-inline');
		color: light-dark(#113a37, #eefefd);
	}

	:global(.dark) [data-scene='steps'] {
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

	h2 {
		font-size: 22px;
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
		color: white;
		background: var(--ep-blue);
		margin-top: 17px;
		padding: 7px 15px;
		min-height: 35px;
		font-weight: 590;
	}

	.controls {
		position: absolute;
		right: 8px;
		bottom: 6px;
		color: var(--ep-ink);
	}

	.controls::before {
		content: '';
		position: absolute;
		inset: 5px 4px;
		border-radius: 25px;
		background: light-dark(#ffffffd9, #1b2331d9);
		box-shadow:
			inset 0 0 0 0.65px #ffffff74,
			0 1px 4px #0001;
		backdrop-filter: blur(14px);
	}

	.controls button {
		width: 44px;
		height: 44px;
	}

	.controls::after {
		content: '';
		position: absolute;
		left: 50%;
		width: 1px;
		height: 15px;
		pointer-events: none;
		background: light-dark(#1c1c1e2f, #ffffff47);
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
		p {
			font-size: 14px;
			line-height: 1.33;
			max-width: 335px;
		}
		h2 {
			font-size: 20px;
			margin-bottom: 4px;
		}
		.try {
			margin-top: 14px;
		}
		.controls {
			bottom: 11px;
			right: 10px;
		}
	}

	@container (max-width: 254px) {
		.help span {
			display: none;
		}
	}
</style>
