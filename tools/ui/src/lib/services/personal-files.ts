import { base } from '$app/paths';
import { apiFetch } from '$lib/utils/api-fetch';
import { getAuthHeaders } from '$lib/utils/api-headers';

export interface PersonalEntry {
	name: string;
	directory: boolean;
	bytes?: number;
	modified?: number;
	mimeType?: string;
	etag?: string;
}

export interface PersonalPage {
	entries: PersonalEntry[];
	total: number;
	maxBytes: number;
}

const endpoint = '/v1/pico/files';

export function listPersonalFiles(
	path: string,
	query: string,
	offset: number,
	gallery: boolean,
	signal: AbortSignal
) {
	// Encode spaces as %20. The server's URI query parser preserves literal plus signs.
	const parameters =
		'?path=' +
		encodeURIComponent(path) +
		'&q=' +
		encodeURIComponent(query) +
		'&offset=' +
		offset +
		'&gallery=' +
		(gallery ? '1' : '0');

	return apiFetch<PersonalPage>(endpoint + parameters, {
		authOnly: true,
		cache: 'no-store',
		signal
	});
}

export async function readPersonalFile(path: string, signal: AbortSignal) {
	const response = await fetch(base + endpoint + '/content?path=' + encodeURIComponent(path), {
		cache: 'no-store',
		headers: getAuthHeaders(),
		redirect: 'error',
		signal
	});

	if (!response.ok) throw new Error('File unavailable');

	return response.blob();
}

export function deletePersonalFile(path: string, etag: string, signal: AbortSignal) {
	return apiFetch<{ deleted: true }>(endpoint + '/content?path=' + encodeURIComponent(path), {
		authOnly: true,
		cache: 'no-store',
		headers: { 'If-Match': etag },
		method: 'DELETE',
		redirect: 'error',
		signal
	});
}
