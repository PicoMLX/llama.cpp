/**
 * RouterService - Builds app route paths
 *
 * Returns chat route strings from a single source of truth (ROUTES). No state.
 */

import { ROUTES } from '$lib/constants';

export class RouterService {
	static chat(id: string): string {
		return `${ROUTES.CHAT}/${id}`;
	}

	static citedMessage(hash: string): string | undefined {
		return hash.split('#message-')[1] || undefined;
	}

	static sharedChat(id: string): string {
		return `${ROUTES.SHARED_CHAT}/${id}`;
	}
}
