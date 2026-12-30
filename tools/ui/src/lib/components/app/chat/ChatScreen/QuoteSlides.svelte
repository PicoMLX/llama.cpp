<script lang="ts">
	import type { Slide } from './example-library';
	import { ChevronLeft, ChevronRight, Download, Printer, X } from '@lucide/svelte';
	import { portalToBody } from '$lib/utils/portal-to-body';
	import { onMount } from 'svelte';

	let { onclose, slides }: { slides: Slide[]; onclose: () => void } = $props();
	const caption = 'Northstar Coffee · Sample PDFs';
	let exporting = $state(false);
	let exportError = $state(false);

	async function download() {
		if (exporting) return;

		exporting = true;
		exportError = false;
		try {
			const { downloadPresentation } = await import('./presentation-download');

			await downloadPresentation(slides, caption);
		} catch {
			exportError = true;
		} finally {
			exporting = false;
		}
	}

	let slide = $state(0);
	let dialog: HTMLDialogElement;
	function move(by: number) {
		slide = Math.max(0, Math.min(slides.length - 1, slide + by));
	}
	function navigate(event: KeyboardEvent) {
		if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
			event.preventDefault();
			move(event.key === 'ArrowRight' ? 1 : -1);
		}
	}
	onMount(() => {
		dialog.showModal();
	});
</script>

<svelte:window onkeydown={navigate} />
<dialog bind:this={dialog} aria-label={slides[0].title} class="quote-deck" {onclose}>
	{@render pages()}

	{#if exportError}
		<p class="px-3 py-2 text-sm" role="alert">
			Couldn’t export PowerPoint. Try again or save a PDF.
		</p>
	{/if}

	<nav aria-label="Presentation controls">
		<button aria-label="Previous slide" disabled={!slide} onclick={() => move(-1)} type="button"
			><ChevronLeft size={19} /></button
		>

		<span aria-live="polite">{slide + 1} / {slides.length}</span>

		<button
			aria-label="Next slide"
			disabled={slide === slides.length - 1}
			onclick={() => move(1)}
			type="button"><ChevronRight size={19} /></button
		>

		<button
			aria-label="Download PowerPoint"
			class="download"
			disabled={exporting}
			onclick={download}
			title="Download editable PowerPoint (.pptx)"
			type="button"><Download size={16} />{exporting ? 'Saving…' : 'PowerPoint'}</button
		>

		<button
			aria-label="Print or save PDF"
			onclick={() => window.print()}
			title="Print or save PDF"
			type="button"><Printer size={16} /><span class="print-label">Print or save PDF</span></button
		>

		<button aria-label="Close presentation" onclick={() => dialog.close()} type="button"
			><X size={19} /></button
		>
	</nav>
</dialog>
<!-- A modal lives in the browser's top layer and cannot reliably paginate.
     Print only the slides in normal document flow, outside the chat. -->
<div hidden>
	<div use:portalToBody aria-hidden="true" class="quote-print">{@render pages()}</div>
</div>
{#snippet pages()}
	{#each slides as page, index (index)}
		<section class:current={index === slide}>
			<small
				>{caption}
				<span>{String(index + 1).padStart(2, '0')} / {String(slides.length).padStart(2, '0')}</span
				></small
			>

			<div
				class:dense={page.points.length > 3 ||
					page.points.some((p) => p.length > 120) ||
					page.title.length > 65}
				class="content"
			>
				<h2>{page.title}</h2>

				<ul>
					{#each page.points as point, n (n)}
						<li>{point}</li>
					{/each}
				</ul>
			</div>
		</section>
	{/each}
{/snippet}

<style>
	dialog {
		margin: auto;
		padding: 0;
		border: 0;
		border-radius: 18px;
		width: min(96vw, calc((100dvh - 88px) * 16 / 9), 1200px);
		max-width: none;
		max-height: none;
		background: #202125;
		color: #fff;
		container-type: inline-size;
	}
	dialog::backdrop {
		background: #000b;
	}
	section {
		position: relative;
		width: 100%;
		aspect-ratio: 16/9;
		padding: 4.5cqw 6cqw;
		display: none;
		background: radial-gradient(ellipse 72% 135% at 81% 48%, #393a42, #1c1d21);
		letter-spacing: -0.06cqw;
		overflow: hidden;
	}
	.current {
		display: block;
	}
	small {
		display: flex;
		justify-content: space-between;
		font-size: 1.65cqw;
		color: #d2d3d6;
		letter-spacing: 0;
	}
	small span {
		color: #c9ff00;
		font-variant-numeric: tabular-nums;
	}
	.content {
		display: flex;
		flex-direction: column;
		justify-content: center;
		height: 94%;
		overflow-wrap: anywhere;
	}
	h2 {
		font-weight: 600;
		font-size: 5.4cqw;
		letter-spacing: -0.22cqw;
		line-height: 1.08;
		text-wrap: balance;
		margin: 0 0 3cqw;
	}
	li {
		font-size: 2.45cqw;
		line-height: 1.28;
		letter-spacing: -0.025cqw;
		padding: 1.25cqw 0;
		border-top: 1px solid #ffffff38;
	}
	.dense h2 {
		font-size: 4cqw;
		margin-bottom: 1.5cqw;
	}
	.dense li {
		font-size: 1.9cqw;
		padding: 0.65cqw 0;
	}
	li:first-child {
		color: #c9ff00;
	}
	nav,
	button {
		display: flex;
		align-items: center;
		gap: 5px;
		font-size: 13px;
	}
	nav {
		padding: 7px 10px;
	}
	button {
		justify-content: center;
		min-width: 35px;
		min-height: 38px;
		cursor: pointer;
		border-radius: 12px;
	}
	button:hover {
		background: #ffffff14;
	}
	button:disabled {
		opacity: 0.4;
	}
	.download {
		margin-left: auto;
		padding: 0 8px;
	}
	@container (max-width: 500px) {
		.print-label {
			display: none;
		}
		nav {
			gap: 2px;
			padding-inline: 4px;
			font-size: 12px;
		}
		.download {
			padding-inline: 4px;
		}
	}
	@container (max-width: 320px) {
		nav {
			flex-wrap: wrap;
		}
	}
	.quote-print {
		display: none;
	}
	@media print {
		@page northstar {
			size: 12in 6.75in;
			margin: 0;
		}
		:global(body:has(> .quote-print) > :not(.quote-print)) {
			display: none !important;
		}
		:global(html:has(.quote-print)),
		:global(body:has(.quote-print)) {
			page: northstar;
			overflow: visible !important;
			height: auto !important;
			margin: 0 !important;
			padding: 0 !important;
		}
		.quote-print {
			display: block;
			container-type: inline-size;
			color: #fff;
			width: 100%;
			margin: 0;
			border-radius: 0;
			overflow: visible;
			print-color-adjust: exact;
			-webkit-print-color-adjust: exact;
		}
		dialog[open],
		dialog::backdrop,
		nav {
			display: none;
		}
		section {
			display: block;
			break-after: page;
		}
		section:last-of-type {
			break-after: auto;
		}
	}
</style>
