import { ChatStorageLocation } from '$lib/enums';
import { chatStorageStore, settingsStore, sharedChatsStore } from '$lib/stores';
import { untrack } from 'svelte';

/**
 * Follows the server's notices about shared chats while the account's own
 * chats stay in this browser; chatSyncStore passes them on otherwise. During
 * a switch both follow for a moment, so no notice falls in between.
 *
 * @param ready - Whether the stores have started and the page shows the app
 */
export function useSharedChatNotices(ready: () => boolean): void {
	const apiKey = $derived(
		ready() &&
			chatStorageStore.available &&
			[chatStorageStore.location, chatStorageStore.pending].includes(ChatStorageLocation.BROWSER)
			? settingsStore.config.apiKey?.toString().trim()
			: undefined
	);

	$effect(() => {
		const key = apiKey;

		if (key) return untrack(() => sharedChatsStore.follow(key));
	});
}
