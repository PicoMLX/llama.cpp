/**
 * sharedChatsStore - Chats shared between accounts on Pico Server
 *
 * Holds the chats others share with this account and who can read its own.
 * chatSyncStore
 * passes on the server's notices; the list is also read again when the window
 * comes back, as a browser that keeps its own chats follows no notices.
 */

import { goto } from '$app/navigation';
import { CONVERSATION_EVENTS } from '$lib/constants';
import { RouterService } from '$lib/services/router.service';
import {
	changeSharing,
	type ChatSharing,
	listSharedChats,
	readSharing,
	type SharedByMe,
	type SharedChatSummary
} from '$lib/services/shared-chats';
// direct imports between stores, not via the barrel, to avoid circular deps
import { serverStore } from '$lib/stores/server.svelte';
import { settingsStore } from '$lib/stores/settings/index.svelte';
import { picoAccountScope } from '$lib/utils/pico-account';
import { toast } from 'svelte-sonner';

class SharedChatsStore {
	/** The chats other accounts share with this one, most recently modified first. */
	chats = $state.raw<SharedChatSummary[]>([]);

	/** Counts the times a shared chat may have changed, so an open one reads itself again. */
	revision = $state(0);

	/** The account's own chats that someone else can read, by chat id. */
	sharedByMe = $state.raw<Record<string, SharedByMe>>({});

	/** Who can and could read a chat, by chat id, once the share menu asked. */
	sharing = $state<Record<string, ChatSharing>>({});

	private reloadTimer: ReturnType<typeof setTimeout> | null = null;

	/** The account `chats` belongs to, null before its first list arrived. */
	private scope: string | null = null;

	async changeSharing(
		conversationId: string,
		change: Parameters<typeof changeSharing>[1]
	): Promise<void> {
		this.sharing[conversationId] = await changeSharing(conversationId, change);
		this.handleChange();
	}

	/** Something shared, or who can read it, may have changed. */
	handleChange(): void {
		this.revision++;

		if (this.reloadTimer) clearTimeout(this.reloadTimer);

		this.reloadTimer = setTimeout(() => void this.load(), CONVERSATION_EVENTS.RELOAD_DEBOUNCE_MS);
	}

	/** Reads the list, and says so when someone shared a chat since the last read. */
	async load(): Promise<void> {
		const scope = this.currentScope();

		if (scope !== this.scope) {
			this.chats = [];
			this.sharedByMe = {};
			this.sharing = {};
			this.scope = null;
		}

		if (!scope) return;

		try {
			const { data: chats, shared_by_me: mine } = await listSharedChats();

			if (scope !== this.currentScope()) return;

			const known = new Set(this.chats.map((chat) => chat.id));
			const added = this.scope === scope ? chats.filter((chat) => !known.has(chat.id)) : [];

			this.chats = chats;
			this.sharedByMe = Object.fromEntries(mine.map((chat) => [chat.id, chat]));
			this.scope = scope;

			for (const chat of added) {
				toast.info(`${chat.owner_name} shared "${chat.name || 'Untitled chat'}" with you`, {
					action: { label: 'Open', onClick: () => void goto(RouterService.sharedChat(chat.id)) }
				});
			}
		} catch {
			// an older server has no sharing, and any other failure is tried again at the next change
		}
	}

	async loadSharing(conversationId: string): Promise<void> {
		this.sharing[conversationId] = await readSharing(conversationId);
	}

	private currentScope(): string | null {
		const apiKey = settingsStore.config.apiKey?.toString().trim();

		return serverStore.props?.conversation_storage === true && apiKey
			? picoAccountScope(apiKey)
			: null;
	}
}

export const sharedChatsStore = new SharedChatsStore();
