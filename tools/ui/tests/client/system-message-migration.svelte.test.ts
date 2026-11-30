import { CONFIG_LOCALSTORAGE_KEY } from '$lib/constants';
import { MigrationService } from '$lib/services/migration.service';
import { settingsStore } from '$lib/stores/settings/index.svelte';
import { beforeEach, describe, expect, it } from 'vitest';

const migration = MigrationService.getMigrations().find(
	(entry) => entry.id === 'system-message-not-set-v1'
);

beforeEach(() => {
	localStorage.removeItem(CONFIG_LOCALSTORAGE_KEY);
});

describe('System Message not-set migration', () => {
	it.each(['', ' \n'])('turns a saved empty System Message %j into not set', async (saved) => {
		localStorage.setItem(
			CONFIG_LOCALSTORAGE_KEY,
			JSON.stringify({ systemMessage: saved, temperature: 0.7 })
		);
		await migration!.run();

		expect(JSON.parse(localStorage.getItem(CONFIG_LOCALSTORAGE_KEY)!)).toEqual({
			temperature: 0.7
		});
		settingsStore.initialize();
		expect(settingsStore.config.systemMessage).toBeUndefined();
	});

	it('keeps saved instructions', async () => {
		const config = { systemMessage: 'Use short paragraphs.', temperature: 0.7 };

		localStorage.setItem(CONFIG_LOCALSTORAGE_KEY, JSON.stringify(config));
		await migration!.run();

		expect(JSON.parse(localStorage.getItem(CONFIG_LOCALSTORAGE_KEY)!)).toEqual(config);
	});

	it('leaves a new browser without saved preferences', async () => {
		await migration!.run();

		expect(localStorage.getItem(CONFIG_LOCALSTORAGE_KEY)).toBeNull();
		settingsStore.initialize();
		expect(settingsStore.config.systemMessage).toBeUndefined();
	});
});
