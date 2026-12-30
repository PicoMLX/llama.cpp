import '../../src/app.css';
import SettingsChat from '$lib/components/app/settings/SettingsChat/SettingsChat.svelte';
import { IS_PICO_BUILD } from '$lib/constants';
import { modelsStore, settingsStore } from '$lib/stores';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';

const previous = settingsStore.config;
const originalModels = modelsStore.models;
const key = 'directory-test-key';
const endpoint = 'http://127.0.0.1:4747/mcp';
const apps = [
	{ endpoint, instructions: 'Run Fil on the server Mac.', name: 'Fil' },
	{ instructions: 'Select your model.', name: 'Editor', note: 'Works with terminal tools.' },
	{
		configuration: '{"url":"__PICO_URL__","model":"__PICO_MODEL__"}',
		instructions: 'Paste the provider.',
		key_hint: 'Add your own key.',
		name: 'New app'
	}
];

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	settingsStore.config = previous;
	modelsStore.models = originalModels;
});

describe.runIf(IS_PICO_BUILD)('Pico app directory', () => {
	it('finds a server-supplied guide and renders only the selected model and URL', async () => {
		await page.viewport(1440, 900);
		settingsStore.config = { ...previous, apiKey: key };
		const model = 'test/"one"\n__PICO_URL__';

		modelsStore.models = [model, 'other'].map((id) => ({
			capabilities: [],
			id,
			model: id,
			name: id
		}));
		const fetcher = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async (url) =>
				String(url).endsWith('/v1/pico/apps')
					? Response.json({
							accounts: true,
							apps,
							phone_qr:
								'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
						})
					: Response.json([])
			);
		const screen = render(SettingsChat, { initialSection: 'general' });

		await screen.getByRole('button', { exact: true, name: 'Apps' }).click();
		const search = screen.getByLabelText('Search apps');

		await expect.element(screen.getByRole('img', { name: 'QR code for Web Chat' })).toBeVisible();
		await expect.element(screen.getByText(/Sign in with your own key/)).toBeVisible();
		expect(screen.container.innerHTML).not.toContain(key);
		await search.fill(' nEW ');
		await expect.element(screen.getByText('Editor', { exact: true })).not.toBeInTheDocument();
		await screen.getByRole('button', { name: 'New app' }).click();
		await expect.element(screen.getByText('Add your own key.')).toBeVisible();
		expect(JSON.parse(screen.container.querySelector('pre code')!.textContent!)).toEqual({
			model,
			url: window.location.origin + '/v1'
		});
		await screen.getByRole('combobox', { name: 'Model ID' }).selectOptions('other');
		expect(JSON.parse(screen.container.querySelector('pre code')!.textContent!).model).toBe(
			'other'
		);
		expect(screen.container.innerHTML).not.toContain(key);
		expect(
			fetcher.mock.calls.filter(([url]) => String(url).endsWith('/v1/pico/apps'))
		).toHaveLength(1);
		await screen.getByRole('button', { name: 'All apps' }).click();
		await search.fill('missing');
		await expect.element(screen.getByText('No matching apps.', { exact: false })).toBeVisible();
		await search.fill('terminal');
		await expect.element(screen.getByRole('button', { name: 'Editor' })).toBeVisible();
		await search.fill('fil');
		await screen.getByRole('button', { name: 'Fil' }).click();
		await expect.element(screen.getByText(endpoint)).toBeVisible();
		await expect.element(screen.getByRole('button', { name: 'Copy MCP address' })).toBeVisible();
		await expect
			.element(screen.getByRole('button', { name: 'Copy API key' }))
			.not.toBeInTheDocument();
		await expect.element(screen.getByText('Base URL')).not.toBeInTheDocument();
		await expect
			.element(screen.getByRole('combobox', { name: 'Model ID' }))
			.not.toBeInTheDocument();
		expect(screen.container.querySelector('pre')).toBeNull();
	});

	it('recovers from a failed request and handles no accounts and no models', async () => {
		await page.viewport(390, 844);
		settingsStore.config = { ...previous, apiKey: '' };
		modelsStore.models = [];
		vi.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(new Response(null, { status: 404 }))
			.mockImplementation(async () => Response.json({ accounts: false, apps }));
		const screen = render(SettingsChat, { initialSection: 'apps' });

		await screen.getByRole('button', { name: 'Try again' }).click();
		await expect.element(screen.getByLabelText('Search apps')).toBeVisible();
		await expect
			.element(screen.getByRole('img', { name: 'QR code for Web Chat' }))
			.not.toBeInTheDocument();
		await screen.getByRole('button', { name: 'New app' }).click();
		await expect.element(screen.getByText('Accounts are off.', { exact: false })).toBeVisible();
		await expect.element(screen.getByText('No chat model', { exact: false })).toBeVisible();
		expect(screen.container.querySelector('pre')).toBeNull();
	});
});
