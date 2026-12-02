// direct imports, not via the barrel, to avoid circular deps
import { chatStorageStore } from './chat-storage.svelte';
import { chatSyncStore } from './chat-sync.svelte';
import { conversationsStore } from './conversations/index.svelte';
import { groupsStore } from './groups.svelte';
import { permissionsStore } from './permissions.svelte';
import { settingsStore } from './settings/index.svelte';
import { tabsStore } from './tabs.svelte';
import { toolsStore } from './tools.svelte';
import { versionStore } from './version.svelte';
import { browser } from '$app/environment';
import { IS_PICO_BUILD, SETTINGS_KEYS } from '$lib/constants';
import { MigrationService } from '$lib/services/migration.service';
import { validateApiKey } from '$lib/utils/api-key-validation';
import { consumeInviteApiKeyFromUrl } from '$lib/utils/invite-api-key';
import { redeemPicoSetupTicket } from '$lib/utils/pico-setup-sign-in';

let startup: Promise<void> | null = null;

/** Ask the browser not to evict conversations and settings under storage pressure, best effort. */
async function requestPersistentStorage(): Promise<void> {
	try {
		if (!navigator.storage?.persist || (await navigator.storage.persisted())) return;

		await navigator.storage.persist();
	} catch {
		// unsupported or denied, storage stays best-effort
	}
}

export function initStores(): Promise<void> {
	if (!browser) return Promise.resolve();

	startup ??= (async () => {
		await MigrationService.runAllMigrations();

		void requestPersistentStorage();

		settingsStore.initialize();
		const inviteApiKey = consumeInviteApiKeyFromUrl();

		if (inviteApiKey) {
			settingsStore.updateConfig(SETTINGS_KEYS.API_KEY, inviteApiKey);
		}

		if (IS_PICO_BUILD) await redeemPicoSetupTicket();

		// before anything reads chats, so a saved Pico Server choice is in use from the first read
		await chatStorageStore.initialize();

		permissionsStore.initialize();
		toolsStore.initialize();
		void versionStore.initialize();

		// in turn with the notices stream's reloads, so a notice that comes during these reads reads after them
		const chatsRead = chatSyncStore.inTurn(async () => {
			await Promise.all([groupsStore.initialize(), conversationsStore.initialize()]);
		});

		// the full conversation list loads in the background; once it is back,
		// prune persisted tabs against the conversations that still exist
		void chatsRead.then(() => {
			if (!IS_PICO_BUILD) {
				tabsStore.init(conversationsStore.conversations.map((c) => c.id));
			}
		});
	})();

	return startup;
}

/** Load shared by the app's pages: start the stores, then check the API key. */
export async function loadAppRoute(fetch: typeof globalThis.fetch): Promise<void> {
	// loads run before the root layout script, so the stored API key reaches
	// the probe only once the settings store has read localStorage
	await initStores();
	await validateApiKey(fetch);
}
