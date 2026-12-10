<script lang="ts">
	import { boundedNumber, displayValue, tint } from './catalog-values';

	let { line, props }: { props: Record<string, unknown>; line: boolean } = $props();
	let clientWidth = $state(0);
	let width = $derived(Math.max(120, clientWidth || 360));
	let height = $derived(boundedNumber(props.height, 180, 100, 320));
	let title = $derived(typeof props.title === 'string' ? props.title : '');
	let points = $derived.by(() => {
		const xKey = typeof props.xKey === 'string' ? props.xKey : 'x';
		const yKey = typeof props.yKey === 'string' ? props.yKey : 'y';
		const rows: unknown[] = Array.isArray(props.data) ? props.data : [];

		return rows.flatMap((row, index) => {
			if (!row || typeof row !== 'object' || Array.isArray(row)) return [];

			const record = row as Record<string, unknown>;
			const y = Object.hasOwn(record, yKey) ? record[yKey] : undefined;
			const numeric = typeof y === 'string' ? y.replace(/[^0-9.-]/g, '') : y;
			const value =
				typeof numeric === 'number' || (typeof numeric === 'string' && numeric.length)
					? Number(numeric)
					: NaN;

			return Number.isFinite(value)
				? [{ label: displayValue(Object.hasOwn(record, xKey) ? record[xKey] : index + 1), value }]
				: [];
		});
	});

	const compact = new Intl.NumberFormat(undefined, {
		maximumSignificantDigits: 3,
		notation: 'compact'
	});
	const scientific = new Intl.NumberFormat(undefined, {
		maximumSignificantDigits: 2,
		notation: 'scientific'
	});
	const tickLabel = (value: number) =>
		(value !== 0 && Math.abs(value) < 0.001 ? scientific : compact).format(value);
	const shortLabel = (value: string) => {
		const characters = Array.from(value);

		return characters.length > 8 ? characters.slice(0, 7).join('') + '…' : value;
	};
	let low = $derived(Math.min(0, ...points.map((p) => p.value)));
	let high = $derived(Math.max(0, ...points.map((p) => p.value)));
	let domainHigh = $derived(low === high ? 1 : high);
	let left = $derived(
		Math.max(47, 8 + Math.max(tickLabel(low).length, tickLabel(domainHigh).length) * 8)
	);
	let innerWidth = $derived(width - left - 11);
	let slot = $derived(innerWidth / Math.max(1, points.length));
	let labelStride = $derived(Math.max(1, Math.ceil(55 / slot)));
	const x = (index: number) => left + (index + 0.5) * slot;
	const y = (value: number) => 10 + ((domainHigh - value) / (domainHigh - low)) * (height - 40);
	// Always label the baseline. Omit near-zero endpoints if their labels would overlap it.
	let axisTicks = $derived([low, domainHigh].filter((tick) => Math.abs(y(tick) - y(0)) > 15));
	let path = $derived(points.map((p, i) => x(i) + ',' + y(p.value)).join(' '));
</script>

<figure bind:clientWidth>
	{#if title}<figcaption>{title}</figcaption>{/if}

	{#if points.length}
		<svg
			style:--mark={tint(props.tint)}
			aria-label={title || (line ? 'Line chart' : 'Bar chart')}
			{height}
			role="img"
			viewBox={'0 0 ' + width + ' ' + height}
			{width}
		>
			{#each [0, ...axisTicks] as tick (tick)}
				<line class="gridline" x1={left - 4} x2={width - 10} y1={y(tick)} y2={y(tick)} />

				<text text-anchor="end" x={left - 7} y={y(tick) + 4}>{tickLabel(tick)}</text>
			{/each}

			{#if line}<polyline fill="none" points={path} stroke="var(--mark)" stroke-width="2" />{/if}

			{#each points as p, i (i)}
				<g>
					<title>{p.label} — {p.value}</title>

					{#if line}
						<circle cx={x(i)} cy={y(p.value)} fill="var(--mark)" r="4" />
					{:else}
						<rect
							fill="var(--mark)"
							height={Math.abs(y(0) - y(p.value))}
							width={slot * 0.6}
							x={x(i) - slot * 0.3}
							y={Math.min(y(0), y(p.value))}
						/>
					{/if}

					<rect fill="transparent" height={height - 30} width={slot} x={x(i) - slot * 0.5} y="5" />

					{#if i % labelStride === 0}
						<text text-anchor="middle" x={x(i)} y={height - 8}>{shortLabel(p.label)}</text>
					{/if}
				</g>
			{/each}
		</svg>

		<details>
			<summary>Chart data</summary>

			<table>
				<thead
					><tr
						><th scope="col">{typeof props.xKey === 'string' ? props.xKey : 'Label'}</th>

						<th scope="col">{typeof props.yKey === 'string' ? props.yKey : 'Value'}</th></tr
					></thead
				>

				<tbody
					>{#each points as point, i (i)}<tr
							><th scope="row">{point.label}</th><td>{point.value}</td></tr
						>{/each}</tbody
				>
			</table>
		</details>
	{:else}
		<span>No chart data</span>
	{/if}
</figure>

<style>
	figure {
		margin: 0;
		width: 100%;
		min-width: 0;
	}
	figcaption {
		font-weight: 600;
	}
	svg {
		display: block;
		max-width: 100%;
	}
	text,
	details,
	span {
		font-size: 0.775rem;
		color: var(--muted-foreground);
	}
	text {
		fill: currentColor;
		font-family: inherit;
	}
	.gridline {
		stroke: var(--border);
	}
	summary {
		cursor: pointer;
	}
	th,
	td {
		padding: 0.15rem 0.5rem;
		text-align: start;
	}
</style>
