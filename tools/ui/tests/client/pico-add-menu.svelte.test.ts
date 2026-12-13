import PicoAddMenuHarness from './components/PicoAddMenuHarness.svelte';
import { ATTACHMENT_MENU_TEXT, ATTACHMENT_TOOLTIP_TEXT } from '$lib/constants';
import { IS_PICO_BUILD } from '$lib/constants/app.constants';
import { ToolsService } from '$lib/services/tools.service';
import { serverStore } from '$lib/stores/server.svelte';
import { toolsStore } from '$lib/stores/tools.svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

afterEach(async () => {
	vi.restoreAllMocks();
	await page.viewport(1280, 900);
});

describe('Add menu', () => {
	for (const width of [1280, 390]) {
		it(`refreshes Pico tools on open and recovers after a failed listing at ${width}px`, async () => {
			await page.viewport(width, 900);
			vi.spyOn(serverStore, 'isPicoServer', 'get').mockReturnValue(true);
			vi.spyOn(ToolsService, 'list').mockResolvedValue([]);
			const list = vi
				.spyOn(ToolsService, 'listPicoTools')
				.mockResolvedValueOnce([
					{ approvalRequired: true, name: 'reminders_create', title: 'Create Reminder' }
				]);

			await toolsStore.fetchPicoTools();

			let rejectListing!: (err: Error) => void;

			list.mockImplementationOnce(
				() =>
					new Promise((_, reject) => {
						rejectListing = reject;
					})
			);
			list.mockResolvedValueOnce([
				{ approvalRequired: true, name: 'calendar_query', title: 'Query Calendar' },
				{ approvalRequired: true, name: 'calendar_list', title: 'List Calendars' }
			]);

			const screen = render(PicoAddMenuHarness, { onFiles: vi.fn(), onInstructions: vi.fn() });

			await screen
				.getByRole('button', {
					name: IS_PICO_BUILD ? 'Add files and tools' : ATTACHMENT_TOOLTIP_TEXT
				})
				.click();
			await page
				.getByRole(width < 768 ? 'button' : 'menuitem', {
					exact: true,
					name: ATTACHMENT_MENU_TEXT.TOOLS
				})
				.click();

			await expect.element(page.getByRole('status')).toHaveTextContent('Loading Pico tools');
			await expect.element(page.getByText('Pico', { exact: true })).not.toBeInTheDocument();
			await expect.element(page.getByText('Browser', { exact: true })).toBeVisible();

			rejectListing(new Error('offline'));
			await expect
				.element(page.getByRole('alert'))
				.toHaveTextContent('Could not refresh Pico tools');
			await expect.element(page.getByText('Pico', { exact: true })).not.toBeInTheDocument();
			await page.getByRole('button', { name: 'Retry loading Pico tools' }).click();

			await expect.element(page.getByRole('button', { name: /Pico\s*2\/2/ })).toBeVisible();
			expect(list).toHaveBeenCalledTimes(3);
		});

		it(`keeps attachments reachable at ${width}px and places Pico instructions outside Add`, async () => {
			await page.viewport(width, 900);
			const onFiles = vi.fn();
			const onInstructions = vi.fn();
			const screen = render(PicoAddMenuHarness, { onFiles, onInstructions });

			await screen
				.getByRole('button', {
					name: IS_PICO_BUILD ? 'Add files and tools' : ATTACHMENT_TOOLTIP_TEXT
				})
				.click();
			const addFiles = page.getByRole(width < 768 ? 'button' : 'menuitem', {
				exact: true,
				name: 'Add files'
			});

			await expect.element(addFiles).toBeVisible();

			if (IS_PICO_BUILD) {
				expect(document.body.textContent).not.toContain(ATTACHMENT_MENU_TEXT.SYSTEM_MESSAGE);
			} else {
				await expect
					.element(
						page.getByRole(width < 768 ? 'button' : 'menuitem', {
							exact: true,
							name: ATTACHMENT_MENU_TEXT.SYSTEM_MESSAGE
						})
					)
					.toBeVisible();
			}

			await addFiles.click();
			expect(onFiles).toHaveBeenCalledOnce();
			expect(onInstructions).not.toHaveBeenCalled();
		});
	}
});
