import { RECORDING_NOTICE_LOCALSTORAGE_KEY } from '$lib/constants/storage.constants';
import type { ApiRecordingNotice } from '$lib/types/api';

/** The catalog keys of the notice text for each recording mode. */
const MODE_KEYS: Record<string, string> = {
	full: 'pico.recording.full',
	off: 'pico.recording.off',
	without_accounts: 'pico.recording.without_accounts'
};

/**
 * Whether to show the notice. With sign-in on the server knows whether this
 * account dismissed it; with sign-in off (`acknowledged` null) this browser
 * remembers the version it dismissed.
 */
export function shouldShowRecordingNotice(
	notice: ApiRecordingNotice,
	dismissedVersion: number | null
): boolean {
	if (notice.acknowledged !== null) return !notice.acknowledged;

	return dismissedVersion === null || dismissedVersion < notice.version;
}

/** The version this browser dismissed, or null. */
export function readDismissedRecordingNoticeVersion(): number | null {
	try {
		const version = Number(localStorage.getItem(RECORDING_NOTICE_LOCALSTORAGE_KEY));

		return Number.isInteger(version) && version > 0 ? version : null;
	} catch {
		return null;
	}
}

export function rememberDismissedRecordingNoticeVersion(version: number): void {
	try {
		localStorage.setItem(RECORDING_NOTICE_LOCALSTORAGE_KEY, String(version));
	} catch {
		// storage unavailable: the notice shows again on the next load
	}
}

/**
 * The notice in the locale's language, built from the structured fields. The
 * server's English `text` is used when the locale is English, when the mode is
 * one this build doesn't know, or when the locale's catalog lacks a needed
 * entry, so the notice never says less than the server wrote.
 */
export function recordingNoticeText(
	notice: ApiRecordingNotice,
	locale: string,
	catalog: Record<string, string> | undefined
): string {
	const modeKey = MODE_KEYS[notice.mode];
	const template = modeKey ? catalog?.[modeKey] : undefined;

	if (!catalog || !template || locale.split('-')[0] === 'en') return notice.text;

	const plurals = new Intl.PluralRules(locale);
	// a locale lists only the plural forms its language tells apart; `other` covers the rest
	const days = (count: number) => {
		const form =
			catalog[`pico.recording.days.${plurals.select(count)}`] ??
			catalog['pico.recording.days.other'];

		return form?.replace('{count}', String(count));
	};
	const values: Record<string, string | undefined> = {
		identityDays: days(notice.identity_days),
		requestDays: days(notice.request_days)
	};

	let missing = false;

	const text = template.replace(/\{(\w+)\}/g, (match, key: string) => {
		const value = values[key];

		if (value === undefined) missing = true;

		return value ?? match;
	});

	return missing ? notice.text : text;
}
