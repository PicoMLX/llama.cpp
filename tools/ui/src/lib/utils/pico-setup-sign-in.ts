import { base } from '$app/paths';
import { SETTINGS_KEYS } from '$lib/constants';
import { SettingsService } from '$lib/services/settings.service';
import { settingsStore } from '$lib/stores/settings/index.svelte';

export function removePicoSetupTicketFromUrl(): string | null {
	const url = new URL(window.location.href);
	const [route, query] = url.hash.slice(1).split(/\?(.*)/s, 2);
	const params = new URLSearchParams(query);
	const ticket = params.get('setupTicket');

	if (!ticket) return null;

	params.delete('setupTicket');
	url.hash = params.size ? route + '?' + params.toString() : route;
	window.history.replaceState(window.history.state, '', url);

	return ticket;
}

export async function redeemPicoSetupTicket(): Promise<void> {
	const ticket = removePicoSetupTicketFromUrl();

	if (!ticket) return;

	// The native wizard issues these links exclusively for the browser on the same Mac.
	const { hostname, protocol } = window.location;

	if (hostname !== 'localhost' || (protocol !== 'http:' && protocol !== 'https:')) return;

	const savedKey = String(settingsStore.config.apiKey ?? '').trim();
	const savedBrowserKey = SettingsService.loadConfig().config.apiKey;
	const headers: Record<string, string> = { 'X-Pico-Setup-Ticket': ticket };

	if (savedKey) headers['X-API-Key'] = savedKey;

	try {
		const response = await fetch(base + '/api/setup-sign-in', {
			cache: 'no-store',
			headers,
			method: 'POST',
			mode: 'same-origin',
			redirect: 'error',
			signal: AbortSignal.timeout(5000)
		});

		if (response.status !== 200) return;

		const key = (await response.text()).trim();
		const currentBrowserKey = SettingsService.loadConfig().config.apiKey;

		// Pick up any sign-in another tab completed during the exchange.
		if (currentBrowserKey !== savedBrowserKey) {
			settingsStore.initialize();
		} else if (key) {
			settingsStore.updateConfig(SETTINGS_KEYS.API_KEY, key);
		}
	} catch {
		// The normal access-key screen is still available.
	}
}
