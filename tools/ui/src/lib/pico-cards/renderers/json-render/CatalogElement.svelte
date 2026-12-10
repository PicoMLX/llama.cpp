<script lang="ts">
	import { boundedNumber, displayValue, rasterSource, spacing, tint } from './catalog-values';
	import CatalogChart from './CatalogChart.svelte';
	import CatalogIcon from './CatalogIcon.svelte';
	import { type ComponentRenderer, getStateContext } from '@json-render/svelte';
	import { type ComponentProps, getContext } from 'svelte';

	let { bindings, children, element, emit }: ComponentProps<ComponentRenderer> = $props();
	const stateContext = getStateContext();
	const getSender =
		getContext<() => ((message: string) => void) | undefined>('pico-json-render-sender');
	const resolveImage =
		getContext<(source: string) => string | undefined>('pico-json-render-images');
	let kind = $derived(element.type);
	let p = $derived(element.props);
	let localChecked = $state<boolean | undefined>();
	let failedImage = $state<string>();
	let horizontal = $derived(kind === 'Row' || (kind === 'Stack' && p.direction === 'horizontal'));
	let heading = $derived(p.level === 'h1' || p.level === 'h3' || p.level === 'h4' ? p.level : 'h2');
	let checked = $derived(
		bindings?.checked ? p.checked === true : (localChecked ?? p.checked === true)
	);
	let image = $derived(
		rasterSource(p.src) ??
			(typeof p.src === 'string' ? rasterSource(resolveImage(p.src)) : undefined)
	);
	let imageHeight = $derived(boundedNumber(p.height, 160, 1, 320) + 'px');
	let maximum = $derived(Math.max(0.0001, boundedNumber(p.max, 100, 0.0001, Number.MAX_VALUE)));
	let percentage = $derived(Math.round((boundedNumber(p.value, 0, 0, maximum) / maximum) * 100));
	const string = (value: unknown) => (typeof value === 'string' ? value : '');

	function changeSwitch(value: boolean) {
		if (bindings?.checked) stateContext.set(bindings.checked, value);
		else localChecked = value;
	}
</script>

{#if kind === 'Card'}
	<section class="panel">
		{#if string(p.title)}<strong class="with-icon"
				><CatalogIcon color={p.tint} name={p.icon} />{string(p.title)}</strong
			>{/if}

		{#if string(p.description)}<small>{string(p.description)}</small>{/if}

		{@render children?.()}
	</section>
{:else if kind === 'Stack' || kind === 'Row' || kind === 'Column'}
	<div
		class:horizontal
		style:gap={spacing(p.gap ?? p.spacing) + 'px'}
		class="stack"
		data-align={string(p.align)}
		data-justify={string(p.justify)}
	>
		{@render children?.()}
	</div>
{:else if kind === 'Grid'}
	<div
		style:--columns={Math.trunc(boundedNumber(p.columns, 2, 1, 6))}
		style:--gap={spacing(p.gap) + 'px'}
		class="grid"
	>
		{@render children?.()}
	</div>
{:else if kind === 'Heading'}
	<svelte:element this={heading} class="heading">{string(p.text)}</svelte:element>
{:else if kind === 'Text'}
	<p class="text" data-variant={string(p.variant)}>{string(p.text)}</p>
{:else if kind === 'Badge'}
	<span class="badge" data-variant={string(p.variant)}>{string(p.text)}</span>
{:else if kind === 'Alert'}
	<div class="alert" data-variant={string(p.type)}>
		<strong>{string(p.title)}</strong>

		{#if string(p.message)}<span>{string(p.message)}</span>{/if}
	</div>
{:else if kind === 'Metric'}
	<div class="metric">
		<small class="with-icon"><CatalogIcon color={p.tint} name={p.icon} />{string(p.label)}</small
		><strong>{displayValue(p.value)}</strong>

		{#if string(p.detail)}
			<small>{p.trend === 'up' ? 'Up ' : p.trend === 'down' ? 'Down ' : ''}{string(p.detail)}</small
			>
		{/if}
	</div>
{:else if kind === 'List'}
	<div>
		{#if string(p.title)}<strong>{string(p.title)}</strong>{/if}

		<div aria-label={string(p.title) || undefined} role="list">{@render children?.()}</div>
	</div>
{:else if kind === 'ListItem'}
	<div class="item" role="listitem">
		<CatalogIcon color={p.tint} name={p.icon} /><span class="leading"
			>{string(p.title)}
			{#if string(p.subtitle)}<small>{string(p.subtitle)}</small>{/if}
		</span>

		{#if string(p.trailing)}<span>{string(p.trailing)}</span>{/if}

		{@render children?.()}
	</div>
{:else if kind === 'Progress'}
	<label class="progress">
		<span
			>{string(p.label)}{#if string(p.label)}
				<small>{percentage}%</small>{/if}</span
		>

		<progress
			style:accent-color={tint(p.tint)}
			aria-label={string(p.label) || undefined}
			max="100"
			value={percentage}
		></progress>
	</label>
{:else if kind === 'Image'}
	{#if image && failedImage !== image}
		<img
			style:height={imageHeight}
			alt={string(p.alt)}
			onerror={() => (failedImage = image)}
			src={image}
		/>
	{:else}
		<span
			style:height={imageHeight}
			aria-label={string(p.alt) || 'Image unavailable'}
			class="image-fallback"
			role="img">{string(p.alt) || 'Image unavailable'}</span
		>
	{/if}
{:else if kind === 'Button'}
	<button
		data-variant={string(p.variant)}
		disabled={!element.on?.press || p.disabled === true || !getSender()}
		onclick={(event) => {
			if (event.isTrusted) emit('press');
		}}
		type="button"><CatalogIcon name={p.icon} />{string(p.label) || string(p.text)}</button
	>
{:else if kind === 'Switch' || kind === 'Toggle'}
	<label class="item">
		<span class="leading"
			>{string(p.label)}
			{#if string(p.description)}<small>{string(p.description)}</small>{/if}
		</span>

		<input
			aria-label={string(p.label)}
			{checked}
			onchange={(event) => changeSwitch(event.currentTarget.checked)}
			role="switch"
			type="checkbox"
		/>
	</label>
{:else if kind === 'BarChart' || kind === 'LineChart'}
	<CatalogChart line={kind === 'LineChart'} props={p} />
{:else if kind === 'Separator' || kind === 'Divider'}
	<hr />
{/if}

<style>
	.panel,
	.metric,
	.alert {
		display: grid;
		gap: 0.5rem;
		padding: 0.85rem;
		border: 1px solid var(--border);
		border-radius: 0.6rem;
	}
	.stack {
		display: flex;
		flex-direction: column;
		align-items: stretch;
	}
	.stack.horizontal {
		flex-direction: row;
		flex-wrap: wrap;
		align-items: center;
	}
	.stack[data-align='start'] {
		align-items: flex-start;
	}
	.stack[data-align='center'] {
		align-items: center;
	}
	.stack[data-align='end'] {
		align-items: flex-end;
	}
	.stack[data-justify='between'] {
		justify-content: space-between;
	}
	.stack[data-justify='center'] {
		justify-content: center;
	}
	.stack[data-justify='end'] {
		justify-content: flex-end;
	}
	.grid {
		display: grid;
		gap: var(--gap);
		grid-template-columns: repeat(
			auto-fit,
			minmax(min(100%, max(140px, calc((100% + var(--gap)) / var(--columns) - var(--gap)))), 1fr)
		);
	}
	.heading,
	.text,
	hr {
		margin: 0;
	}
	.heading {
		font-weight: 650;
	}
	h1.heading {
		font-size: 1.65em;
	}
	h2.heading {
		font-size: 1.35em;
	}
	h3.heading {
		font-size: 1.15em;
	}
	.text {
		white-space: pre-wrap;
	}
	.text[data-variant='code'] {
		font-family: var(--font-mono, monospace);
	}
	.text[data-variant='lead'] {
		font-size: 1.15em;
	}
	.text[data-variant='caption'],
	small {
		font-size: 0.85em;
		color: var(--muted-foreground);
	}
	.text[data-variant='muted'] {
		color: var(--muted-foreground);
	}
	.metric strong {
		font-size: 1.6em;
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
	}
	.badge,
	button {
		width: fit-content;
		border: 1px solid var(--border);
		background: var(--muted);
		color: var(--foreground);
	}
	.badge {
		padding: 0.1rem 0.5rem;
		border-radius: 1rem;
		font-size: 0.85em;
	}
	.badge[data-variant='outline'] {
		background: none;
	}
	.badge[data-variant='warning'],
	.alert[data-variant='warning'] {
		border-color: #b36a27;
	}
	.badge[data-variant='success'],
	.alert[data-variant='success'] {
		border-color: #398359;
	}
	.badge[data-variant='destructive'],
	.alert[data-variant='error'],
	button[data-variant='danger'] {
		border-color: var(--destructive);
	}
	.with-icon,
	button {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
	}
	button {
		border-radius: 0.375rem;
		padding: 0.35rem 0.8rem;
		cursor: pointer;
	}
	button[data-variant='primary'] {
		background: var(--primary);
		color: var(--primary-foreground);
	}
	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	input,
	button:focus-visible {
		outline-color: var(--ring);
	}
	.progress,
	.leading {
		display: flex;
		flex-direction: column;
	}
	.leading {
		flex: 1;
	}
	.item {
		display: flex;
		gap: 0.6rem;
		align-items: center;
		padding-block: 0.35rem;
	}
	.item input {
		appearance: auto;
	}
	progress,
	img {
		width: 100%;
	}
	img {
		object-fit: cover;
		border-radius: 0.5rem;
	}
	.image-fallback {
		display: grid;
		place-items: center;
		border-radius: 0.5rem;
		overflow: hidden;
		padding: 0.6rem;
		color: var(--muted-foreground);
		background: var(--muted);
	}
	hr {
		border: 0;
		border-top: 1px solid var(--border);
	}
</style>
