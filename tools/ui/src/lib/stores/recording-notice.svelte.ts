/**
 * recordingNoticeStore - Pico Server's notice of what it records about requests
 *
 * Loads the notice once the UI can reach the server (after sign-in when the
 * server requires it) and holds it while it should show. The server raises the
 * notice's version only when it starts recording more, so a dismissed notice
 * comes back after such a change.
 */

import { base } from '$app/paths';
import { API_PICO_RECORDING_NOTICE } from '$lib/constants/api-endpoints.constants';
import type { ApiRecordingNotice } from '$lib/types/api';
import { apiFetch } from '$lib/utils/api-fetch';
import { getJsonHeaders } from '$lib/utils/api-headers';
import {
	readDismissedRecordingNoticeVersion,
	rememberDismissedRecordingNoticeVersion,
	shouldShowRecordingNotice
} from '$lib/utils/recording-notice';

class RecordingNoticeStore {
	/** The notice to show, or null when there is none to show. */
	notice = $state<ApiRecordingNotice | null>(null);
	private loads = 0;

	async dismiss(): Promise<void> {
		const notice = this.notice;

		if (!notice) return;

		this.notice = null;
		// a load still out would bring back the notice just dismissed
		this.loads++;

		// with sign-in off the server has no account to keep the dismissal for
		if (notice.acknowledged === null) rememberDismissedRecordingNoticeVersion(notice.version);

		try {
			const response = await fetch(`${base}${API_PICO_RECORDING_NOTICE}`, {
				body: JSON.stringify({ version: notice.version }),
				headers: getJsonHeaders(),
				method: 'POST'
			});

			if (!response.ok) {
				console.warn(`[RecordingNotice] Dismissal failed with status ${response.status}`);
			}
		} catch (error) {
			console.warn('[RecordingNotice] Dismissal failed:', error);
		}
	}

	async load(): Promise<void> {
		const load = ++this.loads;

		let notice: ApiRecordingNotice;

		try {
			notice = await apiFetch<ApiRecordingNotice>(API_PICO_RECORDING_NOTICE, {
				cache: 'no-store'
			});
		} catch {
			// signed out, or a server without the notice: nothing to show
			if (load === this.loads) this.notice = null;

			return;
		}

		if (load !== this.loads) return;

		this.notice = shouldShowRecordingNotice(notice, readDismissedRecordingNoticeVersion())
			? notice
			: null;
	}
}

export const recordingNoticeStore = new RecordingNoticeStore();
