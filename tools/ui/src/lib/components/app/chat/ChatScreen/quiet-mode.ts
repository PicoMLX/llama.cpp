import { progressKey } from './welcome';
import { createSubscriber } from 'svelte/reactivity';

// Quiet mode is an explicit per-account, per-browser preference. Hiding an
// example or finishing onboarding should never turn it on.
const unsaved = new Map<string, boolean>();
const changes = new EventTarget();
const subscribe = createSubscriber((update) => {
	changes.addEventListener('change', update);
	window.addEventListener('storage', update);

	return () => {
		changes.removeEventListener('change', update);
		window.removeEventListener('storage', update);
	};
});

export function quietMode(scope: string) {
	subscribe();
	const key = progressKey(scope) + ':quiet';

	if (unsaved.has(key)) return unsaved.get(key)!;

	try {
		return localStorage.getItem(key) === '1';
	} catch {
		return false;
	}
}

export function setQuietMode(scope: string, enabled: boolean) {
	const key = progressKey(scope) + ':quiet';

	try {
		if (enabled) localStorage.setItem(key, '1');
		else localStorage.removeItem(key);

		unsaved.delete(key);
	} catch {
		unsaved.set(key, enabled);
	}

	changes.dispatchEvent(new Event('change'));
}
