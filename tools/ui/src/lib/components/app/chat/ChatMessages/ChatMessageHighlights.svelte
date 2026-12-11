<script lang="ts">
	import { Highlighter, MessageSquareQuote, Trash2 } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button';
	import { HIGHLIGHTS } from '$lib/constants/highlights.constants';
	import { conversationsStore, heldHighlightsStore } from '$lib/stores';
	import type { DatabaseMessage } from '$lib/types';
	import {
		collectHighlightText,
		createHighlight,
		HighlightMarks,
		highlightQuoteMarkdown,
		highlightRegions,
		type HighlightSelection,
		plainHighlights,
		resolveHighlightSelection
	} from '$lib/utils';
	import { tick, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';

	interface Props {
		/** The message list; marks are drawn in the tagged text inside it */
		root?: HTMLElement;
		messages: DatabaseMessage[];
		/** Gets a highlight's quote as Markdown, for the composer */
		onAsk?: (quote: string) => void;
	}

	let { messages, onAsk, root }: Props = $props();

	const REGION_SELECTOR = `[${HIGHLIGHTS.REGION_ATTR}]`;
	const MARK_SELECTOR = `mark[${HIGHLIGHTS.MARK_ATTR}]`;
	const POPOVER_HEIGHT = 44;
	const POPOVER_EDGE = 96;

	const messageById = $derived(new Map(messages.map((message) => [message.id, message])));

	let pending = $state<{ selection: HighlightSelection; x: number; y: number } | null>(null);
	let menu = $state<{
		highlightId: string;
		messageId: string;
		mark: HTMLElement;
		x: number;
		y: number;
	} | null>(null);
	let menuEl = $state<HTMLElement>();
	let marks: HighlightMarks | null = null;
	let selecting = false;

	/** Saved highlights with the changes held while the answer streams */
	function shownHighlights(messageId: string) {
		return heldHighlightsStore.shown(messageId, messageById.get(messageId)?.highlights);
	}

	function regionId(element: Element | null | undefined): string | null {
		return element?.closest(REGION_SELECTOR)?.getAttribute(HIGHLIGHTS.REGION_ATTR) ?? null;
	}

	function popoverPosition(rect: DOMRect): { x: number; y: number } {
		const x = Math.min(
			Math.max(rect.left + rect.width / 2, POPOVER_EDGE),
			innerWidth - POPOVER_EDGE
		);
		const below = rect.bottom + 8;

		return { x, y: below + POPOVER_HEIGHT > innerHeight ? rect.top - 8 - POPOVER_HEIGHT : below };
	}

	function updatePending() {
		const selection = document.getSelection();

		if (!root || !selection || selection.rangeCount === 0 || selection.isCollapsed) {
			pending = null;

			return;
		}

		const range = selection.getRangeAt(0);
		const resolved = resolveHighlightSelection(range, root);

		if (!resolved || !messageById.has(resolved.messageId)) {
			pending = null;

			return;
		}

		const rects = range.getClientRects();

		pending = {
			selection: resolved,
			...popoverPosition(rects[rects.length - 1] ?? range.getBoundingClientRect())
		};
	}

	async function addHighlight() {
		const current = pending?.selection;

		pending = null;

		if (!root || !current) return;

		const message = messageById.get(current.messageId);

		if (!message) return;

		const text = collectHighlightText(highlightRegions(root, message.id)).text;

		// the text changed since the selection was made
		if (text.slice(current.start, current.end) !== current.quote) return;

		document.getSelection()?.removeAllRanges();

		if (
			shownHighlights(message.id)?.some(
				(h) => h.start === current.start && h.quote === current.quote
			)
		)
			return;

		const highlight = createHighlight(text, current.start, current.end);

		// the stream is the only writer of a message while it runs
		if (heldHighlightsStore.isHeld(message, messages)) {
			heldHighlightsStore.add(message, highlight);

			return;
		}

		try {
			await conversationsStore.setMessageHighlights(message.id, [
				...plainHighlights(message.highlights),
				highlight
			]);
		} catch {
			toast.error('Could not save the highlight.');
		}
	}

	async function openMenu(mark: HTMLElement, focusFirst: boolean) {
		const messageId = regionId(mark);
		const highlightId = mark.getAttribute(HIGHLIGHTS.MARK_ATTR);

		if (!messageId || !highlightId) return;

		pending = null;
		menu = { highlightId, mark, messageId, ...popoverPosition(mark.getBoundingClientRect()) };

		if (focusFirst) {
			await tick();
			menuEl?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
		}
	}

	function closeMenu(restoreFocus = false) {
		const mark = menu?.mark;

		menu = null;

		if (restoreFocus && mark?.isConnected) mark.focus();
	}

	function menuHighlight() {
		if (!menu) return null;

		const message = messageById.get(menu.messageId);
		const highlight = shownHighlights(menu.messageId)?.find((h) => h.id === menu?.highlightId);

		return message && highlight ? { highlight, message } : null;
	}

	function askAbout() {
		const found = menuHighlight();

		closeMenu();

		if (found) onAsk?.(highlightQuoteMarkdown(found.highlight.quote));
	}

	async function removeHighlight() {
		const found = menuHighlight();

		closeMenu();

		if (!found) return;

		if (heldHighlightsStore.isHeld(found.message, messages)) {
			heldHighlightsStore.remove(found.message, found.highlight.id);

			return;
		}

		try {
			await conversationsStore.setMessageHighlights(
				found.message.id,
				plainHighlights(found.message.highlights).filter((h) => h.id !== found.highlight.id)
			);
		} catch {
			toast.error('Could not remove the highlight.');
		}
	}

	// Draw marks in the list, and again when they or the text change
	$effect(() => {
		const element = root;

		if (!element) return;

		const current = new HighlightMarks(element, shownHighlights);
		const onClick = (event: MouseEvent) => {
			const mark = (event.target as Element | null)?.closest?.<HTMLElement>(MARK_SELECTOR);
			const selection = document.getSelection();

			// a click with Cmd, Ctrl or Shift still follows a link under the mark
			if (!mark || event.metaKey || event.ctrlKey || event.shiftKey) return;

			// a mark on link text opens its menu, not the link
			event.preventDefault();

			if (selection && !selection.isCollapsed) return;

			openMenu(mark, false);
		};
		const onKeydown = (event: KeyboardEvent) => {
			const mark = (event.target as Element | null)?.closest?.<HTMLElement>(MARK_SELECTOR);

			if (!mark || (event.key !== 'Enter' && event.key !== ' ')) return;

			event.preventDefault();
			openMenu(mark, true);
		};

		marks = current;
		untrack(() => current.sync(messages));
		element.addEventListener('click', onClick);
		element.addEventListener('keydown', onKeydown);

		return () => {
			element.removeEventListener('click', onClick);
			element.removeEventListener('keydown', onKeydown);
			current.destroy();
			marks = null;
		};
	});

	// Reads every message's highlights, held ones too, so a change to any of them redraws its marks
	$effect(() => {
		const highlights = messages.map((message) => ({
			highlights: shownHighlights(message.id),
			id: message.id
		}));

		untrack(() => marks?.sync(highlights));
	});

	function handlePointerDown(event: PointerEvent) {
		const target = event.target as Node | null;

		if (menu && !menuEl?.contains(target)) closeMenu();

		if (root?.contains(target)) selecting = true;
	}

	function handlePointerUp() {
		if (!selecting) return;

		selecting = false;
		// the click that ends a drag may still collapse the selection
		setTimeout(updatePending, 0);
	}

	function handleSelectionChange() {
		if (!selecting) updatePending();
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;

		if (menu) closeMenu(true);
		else pending = null;
	}

	function handleScroll() {
		if (menu) closeMenu();

		if (pending) updatePending();
	}
</script>

<svelte:window
	onkeydown={handleKeydown}
	onpointercancel={() => (selecting = false)}
	onpointerdown={handlePointerDown}
	onpointerup={handlePointerUp}
	onresize={handleScroll}
	onscrollcapture={handleScroll}
/>

<svelte:document onselectionchange={handleSelectionChange} />

{#if pending}
	<div
		style:left="{pending.x}px"
		style:top="{pending.y}px"
		class="fixed z-[60] flex -translate-x-1/2 gap-0.5 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
		role="toolbar"
	>
		<Button
			class="min-h-[36px]"
			onclick={addHighlight}
			onmousedown={(event: MouseEvent) => event.preventDefault()}
			size="sm"
			variant="ghost"
		>
			<Highlighter />
			Highlight
		</Button>
	</div>
{/if}

{#if menu}
	<div
		bind:this={menuEl}
		style:left="{menu.x}px"
		style:top="{menu.y}px"
		aria-label="Highlight"
		class="fixed z-[60] flex -translate-x-1/2 gap-0.5 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
		role="menu"
	>
		<Button class="min-h-[36px]" onclick={askAbout} role="menuitem" size="sm" variant="ghost">
			<MessageSquareQuote />
			Ask about this
		</Button>

		<Button
			class="min-h-[36px]"
			onclick={removeHighlight}
			role="menuitem"
			size="sm"
			variant="ghost"
		>
			<Trash2 />
			Remove
		</Button>
	</div>
{/if}

<style>
	:global(mark.chat-highlight) {
		border-radius: 0.125rem;
		background-color: rgb(250 204 21 / 0.35);
		color: inherit;
		cursor: pointer;
	}

	:global(mark.chat-highlight:focus-visible) {
		outline: 2px solid var(--ring);
		outline-offset: 1px;
	}
</style>
