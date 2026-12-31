import '../../src/app.css';
import SidebarNavigationHarness from './components/SidebarNavigationHarness.svelte';
import SettingsChat from '$lib/components/app/settings/SettingsChat/SettingsChat.svelte';
import { IS_PICO_BUILD } from '$lib/constants';
import { serverStore, settingsStore, uiStore } from '$lib/stores';
import type { ApiLlamaCppServerProps } from '$lib/types';
import {
	instructionScope,
	newChatInstructions,
	writePersonalInstructions
} from '$lib/utils/pico-instructions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';

const admin = {
	capabilities: { save_to_my_documents: true },
	display_name: 'Alex Administrator',
	role: 'admin'
};
const member = {
	capabilities: { save_to_my_documents: false },
	display_name: 'Pat Member',
	role: 'member'
};
const first = 'account-test-alpha';
const second = 'account-test-beta';
const previous = settingsStore.config;

beforeEach(async () => {
	await page.viewport(1440, 900);
	uiStore.isSidebarExpanded = true;
	settingsStore.config = { ...previous, apiKey: first, systemMessage: 'Prior device text' };
	serverStore.props = {
		conversation_storage: true,
		save_to_my_documents: ['pdf'],
		server_name: 'Studio'
	} as unknown as ApiLlamaCppServerProps;
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	for (const key of [first, second]) {
		const scope = instructionScope(key);

		if (scope) writePersonalInstructions(scope, undefined);
	}
	serverStore.clear();
	settingsStore.config = previous;
});
describe.runIf(IS_PICO_BUILD)('Pico account settings', () => {
	it('ignores a previous account completing late and falls back safely when signed out', async () => {
		let finish!: (r: Response) => void;

		const response = new Promise<Response>((resolve) => (finish = resolve));
		const fetcher = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementationOnce(() => response)
			.mockResolvedValueOnce(Response.json(member));
		const screen = render(SidebarNavigationHarness);

		await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
		settingsStore.config.apiKey = second;
		const button = screen.getByRole('button', { name: 'Account menu for Pat Member' });

		await expect.element(button).toBeVisible();
		finish(Response.json(admin));
		await response;
		await expect.element(button).toBeVisible();
		expect(fetcher.mock.calls[0][1]?.cache).toBe('no-store');
		settingsStore.config.apiKey = '';
		await expect.element(button).not.toBeInTheDocument();
		await expect.element(screen.getByRole('button', { name: /^Settings/ })).toBeVisible();
	});
	it.each([
		null,
		{ ...admin, display_name: 'private@example.org' },
		{ ...admin, role: 'unexpected' }
	])('keeps old or invalid identity neutral', async (value) => {
		const fetcher = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () =>
				value ? Response.json(value) : new Response(null, { status: 204 })
			);
		const screen = render(SidebarNavigationHarness);

		await vi.waitFor(() => expect(fetcher).toHaveBeenCalled());
		await expect.element(screen.getByRole('button', { name: /^Settings/ })).toBeVisible();
		expect(screen.container.textContent).not.toContain(first);
	});
	it.each([true, false])(
		'keeps the initials at the lower left with settings in their menu, expanded=%s',
		async (expanded) => {
			vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(admin));
			uiStore.isSidebarExpanded = expanded;
			const screen = render(SidebarNavigationHarness);
			const button = screen.getByRole('button', { name: 'Account menu for Alex Administrator' });

			await expect.element(button).toBeVisible();
			expect(button.element().textContent?.trim()).toBe('AA');
			const box = button.element().getBoundingClientRect();

			expect(box.left).toBeLessThan(24);
			expect(box.bottom).toBeGreaterThan(900 - 32);
			expect(box.bottom).toBeLessThanOrEqual(900);
			await button.click();
			await expect.element(page.getByRole('menuitem', { name: 'People' })).toBeVisible();
			await page.getByRole('menuitem', { name: 'Settings' }).click();
			await expect.element(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
		}
	);
	it('uses verified admin and save capabilities and reads a dismissed recording disclosure', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
			if (String(url).endsWith('/v1/pico/me'))
				return Response.json(settingsStore.config.apiKey === first ? admin : member);

			if (String(url).endsWith('/v1/pico/recording_notice'))
				return Response.json({ acknowledged: true, mode: 'off', text: 'No requests recorded.' });

			return Response.json([]);
		});
		const change = vi.fn();
		const screen = render(SettingsChat, { initialSection: 'general', onSectionChange: change });
		const people = screen.getByRole('button', { exact: true, name: 'People' });

		await expect.element(people).toBeVisible();
		(people.element() as HTMLButtonElement).click();
		expect(change).toHaveBeenCalledWith('People');
		await expect.element(screen.getByText('Add someone on the server Mac')).toBeVisible();
		await screen.getByRole('button', { exact: true, name: 'Documents' }).click();
		await expect.element(screen.getByText('My Documents', { exact: true })).toBeVisible();
		settingsStore.config.apiKey = second;
		await expect.element(screen.getByText('My Documents', { exact: true })).not.toBeInTheDocument();
		await expect
			.element(screen.getByRole('button', { exact: true, name: 'People' }))
			.not.toBeInTheDocument();
		await screen.getByRole('button', { exact: true, name: 'Data & devices' }).click();
		await expect.element(screen.getByText('No requests recorded.')).toBeVisible();
	});
	it('keeps quiet mode off by default and remembers each account separately', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(member));
		const screen = render(SettingsChat, { initialSection: 'general' });
		const quiet = screen.getByRole('checkbox', { name: /Quiet mode/ });

		await expect.element(quiet).not.toBeChecked();
		await quiet.click();
		await expect.element(quiet).toBeChecked();
		settingsStore.config.apiKey = second;
		await expect.element(quiet).not.toBeChecked();
		settingsStore.config.apiKey = first;
		await expect.element(quiet).toBeChecked();
		await quiet.click();
		await expect.element(quiet).not.toBeChecked();
	});
	it('keeps legacy browser instructions separate and scopes edits and explicitly blank chats by account', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(member));
		const screen = render(SettingsChat, { initialSection: 'personalization' });
		const field = screen.getByRole('textbox', { name: 'How should Pico answer?' });

		await expect.element(field).toHaveValue('');
		await field.fill('Give three options.');
		expect(newChatInstructions(first, 'Prior device text')).toBe('Give three options.');
		expect(settingsStore.config.systemMessage).toBe('Prior device text');
		expect(newChatInstructions(second, 'Prior device text')).toBeUndefined();
		settingsStore.config.apiKey = second;
		await expect.element(field).toHaveValue('');
		await screen.getByRole('checkbox', { name: 'Start new chats without instructions' }).click();
		expect(newChatInstructions(second, 'Prior device text')).toBe('');
		settingsStore.config.apiKey = first;
		await expect.element(field).toHaveValue('Give three options.');
	});
});
