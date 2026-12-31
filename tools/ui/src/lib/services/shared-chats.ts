/**
 * Read-only chat sharing on Pico Server.
 *
 * An owner shares a chat with accounts on the server, by a link that needs no
 * account, or both. Readers get the live chat in the server's reduced form,
 * never the owner's own records.
 */

import { API_CONVERSATIONS, API_SHARED_CHATS } from '$lib/constants';
import type { PicoToolFile } from '$lib/types';
import type { DatabaseMessageExtra } from '$lib/types/database';
import type { Citation } from '$lib/types/pico-document-search';
import { apiFetch, apiPost } from '$lib/utils/api-fetch';

/** Who can read one of the account's own chats, and who could. */
export interface ChatSharing {
	people: { id: string; name: string; email?: string; has_access: boolean }[];
	link_token?: string;
	links_allowed: boolean;
	/** The server's address for other devices, absent while only this Mac can reach it. */
	lan_url?: string;
}

export interface SharedMessage {
	id: string;
	role: 'user' | 'assistant';
	text: string;
	timestamp_ms: number;
	annotations: Citation[];
	attachments: DatabaseMessageExtra[];
	files: PicoToolFile[];
}

export interface SharedChatSummary {
	id: string;
	name: string;
	owner_name: string;
	last_modified_ms: number;
}

/** Who can read one of the account's own chats, as the chat list shows it. */
export interface SharedByMe {
	id: string;
	people: { id: string; name: string }[];
	has_link: boolean;
}

export interface SharedChatContent extends SharedChatSummary {
	messages: SharedMessage[];
}

function sharingPath(conversationId: string): string {
	return `${API_CONVERSATIONS.CONVERSATIONS}/${encodeURIComponent(conversationId)}/sharing`;
}

export function readSharing(conversationId: string): Promise<ChatSharing> {
	return apiFetch(sharingPath(conversationId), { cache: 'no-store' });
}

/** `viewer_ids` replaces everyone who has access; an omitted field stays as it is. */
export function changeSharing(
	conversationId: string,
	change: { viewer_ids?: string[]; link?: boolean }
): Promise<ChatSharing> {
	return apiPost(sharingPath(conversationId), change);
}

/** The chats others share with the account, and who can read its own. */
export function listSharedChats(): Promise<{
	data: SharedChatSummary[];
	shared_by_me: SharedByMe[];
}> {
	return apiFetch(API_SHARED_CHATS.CHATS, { cache: 'no-store' });
}

/** The API path of a chat another account shares with this one. */
export function sharedChatPath(conversationId: string): string {
	return `${API_SHARED_CHATS.CHATS}/${encodeURIComponent(conversationId)}`;
}

/** The API path of the chat a share link opens. */
export function shareLinkPath(token: string): string {
	return `${API_SHARED_CHATS.LINKS}/${encodeURIComponent(token)}`;
}

export function readSharedChat(path: string, signal: AbortSignal): Promise<SharedChatContent> {
	return apiFetch(path, { cache: 'no-store', signal });
}
