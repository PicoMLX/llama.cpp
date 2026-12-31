import { settingsStore } from '$lib/stores/settings/index.svelte';
import { redeemPicoSetupTicket } from '$lib/utils/pico-setup-sign-in';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/paths', () => ({ base: '' }));
vi.mock('$lib/services/settings.service', () => ({
	SettingsService: { loadConfig: () => ({ config: {} }) }
}));
vi.mock('$lib/stores/settings/index.svelte', () => ({
	settingsStore: { config: {}, updateConfig: vi.fn() }
}));

function openTicket(origin: string) {
	const location = new URL(origin + '/#?setupTicket=once');
	const history = { replaceState: vi.fn() };
	const send = vi.fn().mockResolvedValue(new Response('personal-key'));

	vi.stubGlobal('window', { history, location });
	vi.stubGlobal('fetch', send);

	return { history, send };
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('Pico setup sign-in', () => {
	it.each(['https://localhost:7426', 'http://localhost:7426'])(
		'keeps the exchange on %s',
		async (origin) => {
			const { history, send } = openTicket(origin);

			await redeemPicoSetupTicket();

			expect(history.replaceState.mock.calls[0][2].href).toBe(origin + '/');
			expect(send).toHaveBeenCalledExactlyOnceWith(
				'/api/setup-sign-in',
				expect.objectContaining({
					headers: { 'X-Pico-Setup-Ticket': 'once' },
					method: 'POST',
					mode: 'same-origin',
					redirect: 'error'
				})
			);
			expect(settingsStore.updateConfig).toHaveBeenCalledWith('apiKey', 'personal-key');
		}
	);

	it.each(['https://studio.local', 'https://127.0.0.1', 'file://localhost'])(
		'removes the ticket without sending it from %s',
		async (origin) => {
			const { history, send } = openTicket(origin);

			await redeemPicoSetupTicket();

			expect(history.replaceState.mock.calls[0][2].hash).toBe('');
			expect(send).not.toHaveBeenCalled();
		}
	);

	it('does not retry over HTTP after a failed HTTPS exchange', async () => {
		const { send } = openTicket('https://localhost:7426');

		send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await redeemPicoSetupTicket();

		expect(send).toHaveBeenCalledTimes(1);
		expect(settingsStore.updateConfig).not.toHaveBeenCalled();
	});
});
