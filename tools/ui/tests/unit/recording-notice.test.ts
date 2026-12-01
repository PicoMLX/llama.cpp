// Pico Server's recording notice: when it shows, how it reads in each language, and what dismissing it sends and remembers.

import { RECORDING_NOTICE_LOCALSTORAGE_KEY } from '$lib/constants/storage.constants';
import { recordingNoticeStore } from '$lib/stores/recording-notice.svelte';
import type { ApiRecordingNotice } from '$lib/types/api';
import { recordingNoticeText, shouldShowRecordingNotice } from '$lib/utils/recording-notice';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const localesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../static/locales');

function catalog(locale: string): Record<string, string> {
	return JSON.parse(readFileSync(resolve(localesDir, `${locale}.json`), 'utf8'));
}

function notice(overrides: Partial<ApiRecordingNotice> = {}): ApiRecordingNotice {
	return {
		acknowledged: false,
		identity_days: 7,
		log_days: 14,
		mode: 'full',
		privacy_policy_url: null,
		request_days: 30,
		text: 'Server text.',
		version: 2,
		...overrides
	};
}

// node env unit project has no DOM, install a minimal localStorage backed by a Map
beforeAll(() => {
	const store = new Map<string, string>();
	const polyfill: Storage = {
		clear: () => store.clear(),
		getItem: (k) => (store.has(k) ? store.get(k)! : null),
		key: (i) => Array.from(store.keys())[i] ?? null,
		get length() {
			return store.size;
		},
		removeItem: (k) => {
			store.delete(k);
		},
		setItem: (k, v) => {
			store.set(k, String(v));
		}
	};

	(globalThis as unknown as { localStorage: Storage }).localStorage = polyfill;
});

describe('shouldShowRecordingNotice', () => {
	it('follows the account when the server knows it', () => {
		expect(shouldShowRecordingNotice(notice({ acknowledged: false }), 5)).toBe(true);
		expect(shouldShowRecordingNotice(notice({ acknowledged: true }), null)).toBe(false);
	});

	it('follows this browser when sign-in is off', () => {
		expect(shouldShowRecordingNotice(notice({ acknowledged: null }), null)).toBe(true);
		expect(shouldShowRecordingNotice(notice({ acknowledged: null }), 2)).toBe(false);
		// the version rose: the server records more than when it was dismissed
		expect(shouldShowRecordingNotice(notice({ acknowledged: null }), 1)).toBe(true);
	});
});

describe('recordingNoticeText', () => {
	it('shows the server text in English', () => {
		expect(recordingNoticeText(notice(), 'en-GB', catalog('en-GB'))).toBe('Server text.');
	});

	it('builds the text from the fields in other languages', () => {
		expect(recordingNoticeText(notice({ mode: 'without_accounts' }), 'de', catalog('de'))).toBe(
			'Pico protokolliert Anfragedaten wie Zeitpunkt, verwendetes Modell und Ergebnis. Konto-IDs und IP-Adressen stehen nicht im Anfrageprotokoll. Pico protokolliert weder deine Nachrichten noch seine Antworten. Pico löscht die Einträge spätestens nach 30 Tagen. Die Serveradministratoren können sie einsehen.'
		);
		expect(
			recordingNoticeText(
				notice({ mode: 'without_accounts', request_days: 1 }),
				'de',
				catalog('de')
			)
		).toContain('spätestens nach 1 Tag.');
	});

	it('uses the plural form the language needs', () => {
		const ru = catalog('ru');
		const text = (days: number) =>
			recordingNoticeText(notice({ mode: 'without_accounts', request_days: days }), 'ru', ru);

		expect(text(1)).toContain('через 1 день.');
		expect(text(3)).toContain('через 3 дня.');
		expect(text(30)).toContain('через 30 дней.');
	});

	it('uses the configured request retention in full mode', () => {
		const text = recordingNoticeText(notice({ request_days: 90 }), 'ja', catalog('ja'));

		expect(text).toContain('90日以内');
	});

	it('falls back to the server text for an unknown mode or a missing entry', () => {
		expect(recordingNoticeText(notice({ mode: 'future' as never }), 'de', catalog('de'))).toBe(
			'Server text.'
		);
		expect(recordingNoticeText(notice(), 'de', {})).toBe('Server text.');
		expect(recordingNoticeText(notice(), 'de', undefined)).toBe('Server text.');
		expect(
			recordingNoticeText(notice(), 'de', { 'pico.recording.full': 'Nach {identityDays}.' })
		).toBe('Server text.');
	});

	it('gives every locale a complete notice for every mode', () => {
		const locales = readdirSync(localesDir).map((file) => file.replace(/\.json$/, ''));

		expect(locales.length).toBeGreaterThan(30);

		for (const locale of locales) {
			const messages = catalog(locale);

			for (const key of ['title', 'dismiss', 'privacy_policy', 'days.other']) {
				expect(messages[`pico.recording.${key}`], `${locale} ${key}`).toBeTruthy();
			}

			if (locale.startsWith('en')) continue;

			for (const mode of ['full', 'without_accounts', 'off'] as const) {
				for (const days of [0, 1, 2, 3, 5, 11, 21, 30, 100]) {
					const text = recordingNoticeText(
						notice({ identity_days: days, mode, request_days: days }),
						locale,
						messages
					);

					expect(text, `${locale} ${mode} ${days}`).not.toBe('Server text.');
					expect(text, `${locale} ${mode} ${days}`).not.toMatch(/[{}]/);
				}
			}
		}
	});
});

describe('recordingNoticeStore', () => {
	let fetchMock: ReturnType<typeof vi.fn>;

	function answer(body: ApiRecordingNotice | null, status = 200) {
		fetchMock.mockResolvedValueOnce(
			new Response(body ? JSON.stringify(body) : null, {
				headers: { 'Content-Type': 'application/json' },
				status
			})
		);
	}

	beforeEach(() => {
		localStorage.clear();
		recordingNoticeStore.notice = null;
		fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('shows a notice the account has not dismissed and sends the dismissal', async () => {
		answer(notice({ acknowledged: false, version: 3 }));
		await recordingNoticeStore.load();

		expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/v1\/pico\/recording_notice$/);
		expect(recordingNoticeStore.notice?.version).toBe(3);

		answer(null, 204);
		await recordingNoticeStore.dismiss();

		const [url, init] = fetchMock.mock.calls[1];

		expect(String(url)).toMatch(/\/v1\/pico\/recording_notice$/);
		expect(init).toMatchObject({ body: JSON.stringify({ version: 3 }), method: 'POST' });
		expect(recordingNoticeStore.notice).toBeNull();
		// the account keeps the dismissal, so this browser does not
		expect(localStorage.getItem(RECORDING_NOTICE_LOCALSTORAGE_KEY)).toBeNull();
	});

	it('shows nothing the account already dismissed', async () => {
		answer(notice({ acknowledged: true }));
		await recordingNoticeStore.load();

		expect(recordingNoticeStore.notice).toBeNull();
	});

	it('remembers a dismissal in this browser when sign-in is off', async () => {
		answer(notice({ acknowledged: null, version: 2 }));
		await recordingNoticeStore.load();
		answer(null, 204);
		await recordingNoticeStore.dismiss();

		expect(localStorage.getItem(RECORDING_NOTICE_LOCALSTORAGE_KEY)).toBe('2');

		answer(notice({ acknowledged: null, version: 2 }));
		await recordingNoticeStore.load();

		expect(recordingNoticeStore.notice).toBeNull();

		answer(notice({ acknowledged: null, version: 3 }));
		await recordingNoticeStore.load();

		expect(recordingNoticeStore.notice?.version).toBe(3);
	});

	it('keeps a dismissal when the server refuses the version', async () => {
		answer(notice({ acknowledged: null, version: 4 }));
		await recordingNoticeStore.load();
		answer(null, 400);
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await recordingNoticeStore.dismiss();

		expect(recordingNoticeStore.notice).toBeNull();
		expect(localStorage.getItem(RECORDING_NOTICE_LOCALSTORAGE_KEY)).toBe('4');
	});

	it('shows nothing when the server refuses the request', async () => {
		answer(null, 401);
		await recordingNoticeStore.load();

		expect(recordingNoticeStore.notice).toBeNull();
	});

	it('does not bring back a dismissed notice with a load that was still out', async () => {
		answer(notice({ version: 5 }));
		await recordingNoticeStore.load();

		let release!: (response: Response) => void;

		fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (release = resolve)));

		const late = recordingNoticeStore.load();

		answer(null, 204);
		await recordingNoticeStore.dismiss();
		release(new Response(JSON.stringify(notice({ version: 5 })), { status: 200 }));
		await late;

		expect(recordingNoticeStore.notice).toBeNull();
	});
});
