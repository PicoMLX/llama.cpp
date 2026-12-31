import { IS_PICO_BUILD } from '$lib/constants';
import { serverStore, settingsStore } from '$lib/stores';
import { apiFetch } from '$lib/utils/api-fetch';
import { instructionScope } from '$lib/utils/pico-instructions';

export type PicoProfile = { name: string; admin: boolean; canSave: boolean };
export function parseProfile(value: unknown): PicoProfile | undefined {
	if (!value || typeof value !== 'object') return;

	const { capabilities, display_name: name, role } = value as Record<string, unknown>;

	if (
		typeof name !== 'string' ||
		!name.trim() ||
		name.includes('@') ||
		(role !== 'admin' && role !== 'member')
	)
		return;

	return {
		admin: role === 'admin',
		canSave:
			!!capabilities &&
			typeof capabilities === 'object' &&
			'save_to_my_documents' in capabilities &&
			capabilities.save_to_my_documents === true,
		name: name.trim()
	};
}

// Each surface revalidates on open and focus. Never put the identity in the
// preferences backup, storage or a model prompt.
export function usePicoProfile() {
	let record = $state.raw<{ scope: string; profile: PicoProfile }>();
	let version = $state(0);

	const scope = $derived(instructionScope(settingsStore.config.apiKey));
	const available = $derived(
		IS_PICO_BUILD && serverStore.isPicoServer && !serverStore.error && !!scope
	);

	$effect(() => {
		if (!IS_PICO_BUILD) return;

		const refresh = () => {
			version++;
		};

		window.addEventListener('focus', refresh);

		return () => window.removeEventListener('focus', refresh);
	});
	$effect(() => {
		void version;
		const current = scope;

		if (!current || !available) {
			record = undefined;

			return;
		}

		const controller = new AbortController();

		void apiFetch<unknown>('/v1/pico/me', { cache: 'no-store', signal: controller.signal })
			.then((value) => {
				if (controller.signal.aborted || current !== scope) return;

				const profile = parseProfile(value);

				// the last answer stays up while a new one loads, so the account doesn't blink on focus
				record =
					profile && profile.name !== String(settingsStore.config.apiKey).trim()
						? { profile, scope: current }
						: undefined;
			})
			.catch(() => {
				/* Older servers and anonymous sessions have generic settings. */
				if (!controller.signal.aborted) record = undefined;
			});

		return () => controller.abort();
	});

	return {
		get profile() {
			return available && record?.scope === scope ? record?.profile : undefined;
		},
		get scope() {
			return scope;
		}
	};
}
