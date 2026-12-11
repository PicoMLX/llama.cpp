/**
 * Highlight changes made on a message while its answer streams (Pico build).
 * The stream is the only writer of its message, so these changes stay in this page and show at once.
 * When the stream finishes or is stopped, they are saved with the versioned write, each quote found again in the final text.
 * A stream error or a reload drops them.
 */

import { renderMarkdownText } from '$lib/components/app/content/MarkdownContent/markdown-text';
import { MessageRole } from '$lib/enums';
import { DatabaseService } from '$lib/services/database.service';
// direct imports between stores, not via the barrel, to avoid circular deps
import { agenticStore } from '$lib/stores/agentic/index.svelte';
import { chatStore } from '$lib/stores/chat/index.svelte';
import { conversationsStore } from '$lib/stores/conversations/index.svelte';
import type { DatabaseMessage, DatabaseMessageHighlight, ErrorDialogState } from '$lib/types';
import { messageTextRuns, plainHighlights, rebaseHighlights } from '$lib/utils';
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { toast } from 'svelte-sonner';

interface HeldChanges {
	convId: string;
	/** Highlights made while the message streamed */
	added: DatabaseMessageHighlight[];
	/** Ids of saved highlights removed while it streamed */
	removed: string[];
}

interface ChatWatch {
	/** The chat's error row when the first change was held: only a new one means the stream failed */
	error: ErrorDialogState | null;
	stop: () => void;
}

/** Whether a chat's answer is still being written, between agentic turns too. */
function isStreaming(convId: string): boolean {
	return chatStore.isChatLoadingInternal(convId) || agenticStore.isRunning(convId);
}

class HeldHighlightsStore {
	private changes = new SvelteMap<string, HeldChanges>();
	private settling = new Map<string, Promise<void>>();
	/** The last list shown() made per message, so an unchanged one keeps its identity */
	private shownLists = new Map<
		string,
		{ changes: HeldChanges; saved: unknown; shown: DatabaseMessageHighlight[] }
	>();
	private watches = new Map<string, ChatWatch>();

	/** Holds a highlight made on a streaming message. */
	add(message: DatabaseMessage, highlight: DatabaseMessageHighlight): void {
		const changes = this.changesOf(message);

		this.update(message.id, { ...changes, added: [...changes.added, highlight] });
	}

	/** Whether a highlight change on `message` is held instead of saved. */
	isHeld(message: DatabaseMessage, messages: readonly DatabaseMessage[]): boolean {
		if (this.changes.has(message.id)) return true;

		if (!isStreaming(message.convId)) return false;

		const streamingId = chatStore.getChatStreaming(message.convId)?.messageId;

		if (streamingId === message.id) return true;

		const lastPrompt = messages.findLastIndex((m) => m.role === MessageRole.USER);
		const streamingIndex = messages.findIndex((m) => m.id === streamingId);

		// a Continue of a response before the last prompt writes only that response
		if (streamingIndex !== -1 && streamingIndex < lastPrompt) return false;

		// else the stream writes the answer to the last prompt, in one or more messages
		return messages.findIndex((m) => m.id === message.id) > lastPrompt;
	}

	/** Whether the store still watches a chat's stream to save its held changes. */
	isWatching(convId: string): boolean {
		return this.watches.has(convId);
	}

	/** Removes a highlight of a streaming message: a held one is dropped, a saved one is removed later. */
	remove(message: DatabaseMessage, highlightId: string): void {
		const changes = this.changesOf(message);
		const added = changes.added.filter((h) => h.id !== highlightId);
		const removed =
			added.length === changes.added.length ? [...changes.removed, highlightId] : changes.removed;

		this.update(message.id, { ...changes, added, removed });
	}

	/** A message's highlights as the page shows them: the saved ones with the held changes applied. */
	shown(
		messageId: string,
		saved: readonly DatabaseMessageHighlight[] | undefined
	): readonly DatabaseMessageHighlight[] | undefined {
		const changes = this.changes.get(messageId);

		if (!changes) return saved;

		const last = this.shownLists.get(messageId);

		if (last?.changes === changes && last.saved === saved) return last.shown;

		const shown = [
			...(saved ?? []).filter((h) => !changes.removed.includes(h.id)),
			...changes.added
		];

		this.shownLists.set(messageId, { changes, saved, shown });

		return shown;
	}

	private changesOf(message: DatabaseMessage): HeldChanges {
		return this.changes.get(message.id) ?? { added: [], convId: message.convId, removed: [] };
	}

	/** The message as the stream left it: from the open chat, else from storage. */
	private async finalMessage(
		convId: string,
		messageId: string
	): Promise<DatabaseMessage | undefined> {
		if (conversationsStore.activeConversation?.id === convId) {
			const index = conversationsStore.findMessageIndex(messageId);

			if (index !== -1) return conversationsStore.activeMessages[index];
		}

		return (await DatabaseService.getConversationMessages(convId)).find((m) => m.id === messageId);
	}

	private forget(messageId: string): void {
		this.changes.delete(messageId);
		this.shownLists.delete(messageId);
	}

	private heldIn(convId: string): string[] {
		return [...this.changes].filter(([, changes]) => changes.convId === convId).map(([id]) => id);
	}

	/** Saves a message's held changes, found again in its final text. */
	private async save(convId: string, messageId: string): Promise<void> {
		const message = await this.finalMessage(convId, messageId);
		const text = message ? await renderMarkdownText(messageTextRuns(message)) : '';
		const changes = this.changes.get(messageId);

		// another stream started meanwhile; its end saves them
		if (!changes || isStreaming(convId)) return;

		this.forget(messageId);

		if (!message) return;

		const index =
			conversationsStore.activeConversation?.id === convId
				? conversationsStore.findMessageIndex(messageId)
				: -1;
		const saved = plainHighlights(
			index === -1 ? message.highlights : conversationsStore.activeMessages[index].highlights
		);
		const kept = saved.filter((h) => !changes.removed.includes(h.id));
		const added = rebaseHighlights(changes.added, text).filter(
			(h) => !kept.some((k) => k.start === h.start && k.quote === h.quote)
		);

		if (added.length === 0 && kept.length === saved.length) return;

		const next = [...kept, ...added];

		if (index !== -1) {
			await conversationsStore.setMessageHighlights(messageId, next);

			return;
		}

		const ifVersion = await DatabaseService.versionForEdit(message);

		await DatabaseService.updateMessage(
			messageId,
			{ highlights: next.length > 0 ? next : undefined },
			{ ifVersion }
		);
	}

	/** Saves or drops a chat's held changes once its stream has ended. */
	private settle(convId: string): void {
		const run = async () => {
			const watch = this.watches.get(convId);
			const error = chatStore.getResponseError(convId);

			// a new error row means the stream failed
			if (error && error !== watch?.error) {
				for (const id of this.heldIn(convId)) this.forget(id);
			}

			for (const id of this.heldIn(convId)) {
				if (isStreaming(convId)) return;

				try {
					await this.save(convId, id);
				} catch (failure) {
					console.error('Failed to save held highlights:', failure);
					toast.error('Could not save the highlight.');
				}
			}

			if (this.heldIn(convId).length === 0) this.unwatch(convId);
		};
		const next = (this.settling.get(convId) ?? Promise.resolve()).then(run);

		this.settling.set(convId, next);
		void next.finally(() => {
			if (this.settling.get(convId) === next) this.settling.delete(convId);
		});
	}

	private unwatch(convId: string): void {
		this.watches.get(convId)?.stop();
		this.watches.delete(convId);
	}

	private update(messageId: string, changes: HeldChanges): void {
		if (changes.added.length === 0 && changes.removed.length === 0) this.forget(messageId);
		else this.changes.set(messageId, changes);

		// a chat with nothing held left needs no watch
		if (this.heldIn(changes.convId).length > 0) this.watch(changes.convId);
		else this.unwatch(changes.convId);
	}

	/** Settles the chat's held changes whenever its stream is not running. */
	private watch(convId: string): void {
		if (this.watches.has(convId)) return;

		const error = chatStore.getResponseError(convId);
		const stop = $effect.root(() => {
			$effect(() => {
				if (isStreaming(convId) || this.heldIn(convId).length === 0) return;

				untrack(() => this.settle(convId));
			});
		});

		this.watches.set(convId, { error, stop });
	}
}

export const heldHighlightsStore = new HeldHighlightsStore();
