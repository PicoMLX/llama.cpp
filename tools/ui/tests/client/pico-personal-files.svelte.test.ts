import '../../src/app.css';
import PicoNavigationHarness from './components/PicoNavigationHarness.svelte';
import DialogPersonalFiles from '$lib/components/app/dialogs/DialogPersonalFiles.svelte';
import { IS_PICO_BUILD } from '$lib/constants';
import { SidebarAction } from '$lib/enums';
import { serverStore } from '$lib/stores/server.svelte';
import { settingsStore } from '$lib/stores/settings/index.svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const name = 'image-a + b.png';
const png = Uint8Array.from(
	atob(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='
	),
	(c) => c.charCodeAt(0)
);
const capabilities = {
	personal_files: true,
	save_to_my_documents: ['txt', 'png']
} as ApiLlamaCppServerProps;

let previous: SettingsConfigType;
let props: typeof serverStore.props;
let requests: string[];
let uploads: FormData[];
let keys: string[];
let loseResponse: boolean;
let deletions: string[];
let changed: boolean;

beforeEach(async () => {
	previous = { ...settingsStore.config };
	props = serverStore.props;
	settingsStore.config = { ...settingsStore.config, apiKey: 'account-1' };
	serverStore.props = capabilities;
	requests = [];
	uploads = [];
	deletions = [];
	changed = false;
	keys = [];
	loseResponse = false;
	await page.viewport(1120, 800);
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		const url = new URL(raw, window.location.origin);

		if (new Headers(init?.headers).get('Authorization') !== 'Bearer account-1')
			return new Response(null, { status: 401 });

		requests.push(url.pathname + url.search);

		if (url.pathname === '/v1/pico/documents/import') {
			if (!new Headers(init?.headers).has('Idempotency-Key') || !(init?.body instanceof FormData))
				return new Response(null, { status: 400 });

			uploads.push(init.body);
			keys.push(new Headers(init.headers).get('Idempotency-Key')!);

			if (loseResponse) {
				loseResponse = false;

				throw new TypeError('Lost upload response');
			}

			return Response.json({ name: 'list.txt' });
		}

		if (init?.cache !== 'no-store') return new Response(null, { status: 403 });

		const path = url.searchParams.get('path');

		if (url.pathname === '/v1/pico/files/content') {
			if (init.method === 'DELETE') {
				deletions.push(url.pathname + url.search);

				if (changed || new Headers(init.headers).get('If-Match') !== '"listed"')
					return new Response(null, { status: 412 });

				return Response.json({ deleted: true });
			}

			if (path === 'Documents/list.txt') return new Response('testing');

			if (path === 'Images/' + name)
				return new Response(png, { headers: { 'Content-Type': 'image/png' } });

			return new Response(null, { status: 404 });
		}

		if (url.pathname !== '/v1/pico/files') return new Response(null, { status: 404 });

		const entries =
			deletions.length && !changed
				? []
				: !path
					? ['Documents', 'Images', 'Downloads'].map((name) => ({ directory: true, name }))
					: path === 'Documents'
						? [
								{
									bytes: 7,
									directory: false,
									etag: '"listed"',
									mimeType: 'text/plain',
									name: 'list.txt'
								}
							]
						: path === 'Images' && !url.searchParams.get('q')
							? [
									{
										bytes: png.byteLength,
										directory: false,
										etag: '"listed"',
										mimeType: 'image/png',
										name
									}
								]
							: [];

		return Response.json({ entries, maxBytes: 67108864, total: entries.length });
	});
});

afterEach(() => {
	settingsStore.config = previous;
	serverStore.props = props;
	vi.restoreAllMocks();
});

describe.runIf(IS_PICO_BUILD)('Personal files', () => {
	it('shows the sidebar action only when the server offers personal files', async () => {
		serverStore.props = null;
		const onAction = vi.fn();
		const screen = render(PicoNavigationHarness, { onAction });
		const action = screen.getByRole('button', { name: 'My Files' });

		await expect.element(action).not.toBeInTheDocument();
		serverStore.props = capabilities;
		await action.click();
		expect(onAction).toHaveBeenCalledWith(SidebarAction.FILES);
		serverStore.props = null;
		await expect.element(action).not.toBeInTheDocument();
	});

	it('browses folders and uploads original bytes into Documents', async () => {
		render(DialogPersonalFiles, { onClose: vi.fn() });
		await expect
			.element(page.getByRole('button', { exact: true, name: 'Documents' }))
			.toBeVisible();
		await page.getByRole('button', { name: 'Downloads' }).click();
		await expect.element(page.getByText('This folder is empty')).toBeVisible();
		const input = document.querySelector<HTMLInputElement>('[role=dialog] input[type=file]')!;
		const data = new DataTransfer();

		data.items.add(new File(['testing'], 'list.txt', { type: 'text/plain' }));
		input.files = data.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));
		await expect.element(page.getByText('Saved "list.txt" to Documents.')).toBeVisible();
		expect(await (uploads[0].get('file') as File).text()).toBe('testing');
		await expect.element(page.getByRole('button', { name: 'Download list.txt' })).toBeVisible();
	});

	it.each(['testing', 'changed'])(
		'reuses a lost upload receipt only for the same bytes (%s)',
		async (second) => {
			render(DialogPersonalFiles, { onClose: vi.fn() });
			await expect
				.element(page.getByRole('button', { exact: true, name: 'Documents' }))
				.toBeVisible();
			const input = document.querySelector<HTMLInputElement>('[role=dialog] input[type=file]')!;
			const select = (text: string) => {
				const data = new DataTransfer();

				data.items.add(new File([text], 'list.txt', { lastModified: 10, type: 'text/plain' }));
				input.files = data.files;
				input.dispatchEvent(new Event('change', { bubbles: true }));
			};

			loseResponse = true;
			select('testing');
			await expect.element(page.getByText(/Could not upload/)).toBeVisible();
			select(second);
			await expect.element(page.getByText('Saved "list.txt" to Documents.')).toBeVisible();
			expect(keys).toHaveLength(2);
			expect(keys[0] === keys[1]).toBe(second === 'testing');
			await expect.element(page.getByRole('button', { name: 'Download list.txt' })).toBeVisible();
			select(second);
			await vi.waitFor(() => expect(keys).toHaveLength(3));
			expect(keys[2]).not.toBe(keys[1]);
		}
	);

	it('opens the gallery on a phone with authenticated images and revokes previews', async () => {
		await page.viewport(390, 844);
		const revoke = vi.spyOn(URL, 'revokeObjectURL');

		render(DialogPersonalFiles, { onClose: vi.fn() });
		await page.getByRole('button', { name: 'Gallery' }).click();
		const img = page.getByRole('img', { name });

		await expect.element(img).toBeVisible();
		expect(requests.some((r) => r.includes('path=Images') && r.includes('gallery=1'))).toBe(true);
		expect(requests).toContain('/v1/pico/files/content?path=Images%2Fimage-a%20%2B%20b.png');
		await page.getByRole('button', { name: 'View ' + name }).click();
		await expect.element(page.getByRole('button', { name: 'Back' })).toBeVisible();
		await expect.element(img).toBeVisible();
		await page.getByRole('button', { name: 'Back' }).click();
		await page.getByRole('searchbox').fill('no match');
		await expect.element(page.getByText('No matching files')).toBeVisible();
		expect(revoke).toHaveBeenCalled();
	});
	it('downloads the selected file using the account and a local blob URL', async () => {
		let link: Pick<HTMLAnchorElement, 'download' | 'href'> | undefined;

		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
			this: HTMLAnchorElement
		) {
			link = { download: this.download, href: this.href };
		});
		render(DialogPersonalFiles, { onClose: vi.fn() });
		await page.getByRole('button', { exact: true, name: 'Documents' }).click();
		await page.getByRole('button', { name: 'Download list.txt' }).click();
		await vi.waitFor(() => expect(link?.download).toBe('list.txt'));
		expect(link?.href).toMatch(/^blob:/);
		expect(requests).toContain('/v1/pico/files/content?path=Documents%2Flist.txt');
	});

	it('asks before deleting a document and lets the user cancel', async () => {
		render(DialogPersonalFiles, { onClose: vi.fn() });
		await page.getByRole('button', { exact: true, name: 'Documents' }).click();
		const remove = page.getByRole('button', { name: 'Delete list.txt' });

		await remove.click();
		await expect.element(page.getByRole('alertdialog')).toBeVisible();
		await expect.element(page.getByText('Documents/list.txt')).toBeVisible();
		expect(deletions).toEqual([]);
		await page.getByRole('button', { name: 'Cancel' }).click();
		await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument();
		expect(deletions).toEqual([]);
		await remove.click();
		await page.getByRole('button', { exact: true, name: 'Delete' }).click();
		await expect.element(page.getByText('This folder is empty')).toBeVisible();
		await expect.element(page.getByText('File deleted.')).toBeVisible();
		expect(deletions).toEqual(['/v1/pico/files/content?path=Documents%2Flist.txt']);
	});

	it('dismisses a pending delete on Escape and never confirms it for a different account', async () => {
		const onClose = vi.fn();

		render(DialogPersonalFiles, { onClose });
		await page.getByRole('button', { name: 'Gallery' }).click();
		const remove = page.getByRole('button', { name: 'Delete ' + name });

		await remove.click();
		await expect.element(page.getByRole('button', { name: 'Cancel' })).toHaveFocus();
		await userEvent.keyboard('{Escape}');
		await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument();
		expect(onClose).not.toHaveBeenCalled();
		await remove.click();
		settingsStore.config = { ...settingsStore.config, apiKey: 'account-2' };
		await expect.element(page.getByRole('button', { exact: true, name: 'Delete' })).toBeDisabled();
		await page.getByRole('button', { name: 'Cancel' }).click();
		expect(deletions).toEqual([]);
	});

	it('confirms an image deletion in the preview on a phone and refreshes the gallery', async () => {
		await page.viewport(390, 844);
		render(DialogPersonalFiles, { onClose: vi.fn() });
		await page.getByRole('button', { name: 'Gallery' }).click();
		await page.getByRole('button', { name: 'View ' + name }).click();
		await page.getByRole('button', { name: 'Delete ' + name }).click();
		await expect.element(page.getByText('Images/' + name)).toBeVisible();
		await expect.element(page.getByText(/copies attached to chats/)).toBeVisible();
		expect(deletions).toEqual([]);
		await page.getByRole('button', { exact: true, name: 'Delete' }).click();
		await expect.element(page.getByText('No images yet')).toBeVisible();
		expect(deletions).toEqual(['/v1/pico/files/content?path=Images%2Fimage-a%20%2B%20b.png']);
	});

	it('leaves a replaced gallery file alone and asks for a fresh confirmation', async () => {
		changed = true;
		render(DialogPersonalFiles, { onClose: vi.fn() });
		await page.getByRole('button', { name: 'Gallery' }).click();
		await page.getByRole('button', { name: 'Delete ' + name }).click();
		await page.getByRole('button', { exact: true, name: 'Delete' }).click();
		await expect.element(page.getByText(/file changed or was moved/)).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'View ' + name })).toBeVisible();
		expect(deletions).toHaveLength(1);
	});

	it('recovers from an unavailable listing', async () => {
		vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response(null, { status: 403 }));
		render(DialogPersonalFiles, { onClose: vi.fn() });
		await page.getByRole('button', { name: 'Retry' }).click();
		await expect
			.element(page.getByRole('button', { exact: true, name: 'Documents' }))
			.toBeVisible();
	});
});
