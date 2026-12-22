import { picoAccountScope } from './pico-account';
import { IS_PICO_BUILD } from '$lib/constants';

// A connection key is scoped even while /props or /me is pending. Never
// fall through to instructions from a previously shared browser profile.
export function instructionScope(key: unknown) {
	const credential = typeof key === 'string' ? key.trim() : '';

	return IS_PICO_BUILD && credential ? picoAccountScope(credential) : undefined;
}
const storageKey = (scope: string) => 'pico:instructions:v1:' + scope;

export function readPersonalInstructions(scope: string): string | undefined {
	try {
		return localStorage.getItem(storageKey(scope)) ?? undefined;
	} catch {
		return undefined;
	}
}

export function writePersonalInstructions(scope: string, value: string | undefined) {
	try {
		if (value === undefined) localStorage.removeItem(storageKey(scope));
		else localStorage.setItem(storageKey(scope), value);

		return true;
	} catch {
		return false;
	}
}

export function newChatInstructions(key: unknown, shared: unknown) {
	const scope = instructionScope(key);

	return scope ? readPersonalInstructions(scope) : typeof shared === 'string' ? shared : undefined;
}

// Keep the original formatting. Replaying an example must not add the same
// sentence or multi-line instruction again.
export function proposedInstructions(previous: string, addition: string, replace: boolean) {
	const text = addition.trim();
	const normalized = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

	if (!text) return;

	if (!replace && normalized(previous).includes(normalized(text))) return;

	const next = replace || !previous.trim() ? text : previous.trimEnd() + '\n' + text;

	return normalized(next) === normalized(previous) ? undefined : next;
}
