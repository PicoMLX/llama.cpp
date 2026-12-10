import { base } from '$app/paths';

/** cyrb53, a short non-cryptographic hash: crypto.subtle is missing on pages served over plain HTTP. */
function hashKey(value: string): string {
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;

	for (let i = 0; i < value.length; i++) {
		const ch = value.charCodeAt(i);

		h1 = Math.imul(h1 ^ ch, 2654435761);
		h2 = Math.imul(h2 ^ ch, 1597334677);
	}

	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);

	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The existing chat-storage identifier for this server and caller, without the credential. */
export function picoAccountScope(apiKey: string): string {
	return `${globalThis.location?.origin ?? ''}${base}#${hashKey(apiKey.trim())}`;
}
