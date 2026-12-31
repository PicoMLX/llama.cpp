/**
 * sharedChatsStore - Chats shared between accounts on Pico Server
 *
 * Holds the chats others share with this account and who can read its own.
 * chatSyncStore passes on the server's notices while Pico Server keeps the
 * account's chats; follow() reads them while this browser does. The list is
 * also read again when the window comes back.
 */

import { goto } from '$app/navigation';
import { API_CONVERSATIONS, CONVERSATION_EVENTS, HEADERS } from '$lib/constants';
import { ConversationEventType } from '$lib/enums';
import { RouterService } from '$lib/services/router.service';
import { watchConversationEvents } from '$lib/services/server-chat-store';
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

	/** Whether the account's first list arrived; what it holds is not news. */
	private listed = false;

	/** The request the list came from; an answer to an older one is out of date. */
	private listRequest = 0;

	private reloadTimer: ReturnType<typeof setTimeout> | null = null;

	/** Counts requests, in the order they started. */
	private requests = 0;

	/** The account everything here belongs to. */
	private scope: string | null = null;

	/** Like {@link listRequest}, for each chat in `sharing`. */
	private sharingRequests = new Map<string, number>();

	async changeSharing(
		conversationId: string,
		change: Parameters<typeof changeSharing>[1]
	): Promise<void> {
		const changed = await changeSharing(conversationId, change);

		// whatever was read before the change landed is out of date
		this.sharingRequests.set(conversationId, ++this.requests);
		this.sharing[conversationId] = changed;
		this.handleChange();
	}

	/**
	 * Reads the notices about shared chats as the account of `apiKey`.
	 *
	 * @returns Stops reading
	 */
	follow(apiKey: string): () => void {
		const stream = new AbortController();

		void watchConversationEvents(
			API_CONVERSATIONS.EVENTS,
			{ [HEADERS.AUTHORIZATION]: `${HEADERS.BEARER}${apiKey}` },
			stream.signal,
			(event) => {
				if (event.event === ConversationEventType.SHARED_CHAT_CHANGED) this.handleChange();
			},
			// nothing is replayed, so anything may have changed before the stream opened
			() => this.handleChange()
		);

		return () => stream.abort();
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

			// before the first account there is nothing to forget, and an open share menu may have filled it in
			if (this.scope) this.sharing = {};

			this.scope = scope;
			this.listed = false;
		}

		if (!scope) return;

		const request = ++this.requests;

		try {
			const { data: chats, shared_by_me: mine } = await listSharedChats();

			if (scope !== this.currentScope() || request < this.listRequest) return;

			this.listRequest = request;

			const known = new Set(this.chats.map((chat) => chat.id));
			const added = this.listed ? chats.filter((chat) => !known.has(chat.id)) : [];

			this.chats = chats;
			this.sharedByMe = Object.fromEntries(mine.map((chat) => [chat.id, chat]));
			this.listed = true;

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
		const request = ++this.requests;
		const read = await readSharing(conversationId);

		if (request < (this.sharingRequests.get(conversationId) ?? 0)) return;

		this.sharingRequests.set(conversationId, request);
		this.sharing[conversationId] = read;
	}

	private currentScope(): string | null {
		const apiKey = settingsStore.config.apiKey?.toString().trim();

		return serverStore.props?.conversation_storage === true && apiKey
			? picoAccountScope(apiKey)
			: null;
	}
}

export const sharedChatsStore = new SharedChatsStore();
