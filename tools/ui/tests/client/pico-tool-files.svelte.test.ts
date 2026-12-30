import '../../src/app.css';
import PicoToolFilesHarness from './components/PicoToolFilesHarness.svelte';
import ChatAttachmentsPreview from '$lib/components/app/chat/ChatAttachments/ChatAttachmentsPreview/ChatAttachmentsPreview.svelte';
import { serverStore } from '$lib/stores/server.svelte';
import { settingsStore } from '$lib/stores/settings/index.svelte';
import type { PicoToolFile, ResponsesMcpItem } from '$lib/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

// Pico Server names a tool's files in metadata.pico_files on the finished mcp_call and serves
// their bytes from GET /v1/conversations/{chat}/files/{file}/content, to the chat's owner only.
const CHAT = '6f1c2a7e-0d4b-4e8f-9a3c-1b2d3e4f5a6b';
const PNG = Uint8Array.from(
	atob(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='
	),
	(character) => character.charCodeAt(0)
);

function picoFile(name: string, mime_type: string, bytes: number, digit: string): PicoToolFile {
	return { bytes, id: `pfile-${digit.repeat(32)}`, mime_type, name };
}

const chart = picoFile('chart.png', 'image/png', PNG.length, '1');
const clip = picoFile('clip.mp4', 'video/mp4', 4, '2');
const archive = picoFile('data.zip', 'application/zip', 2048, '3');
const elsewhere = picoFile('old.png', 'image/png', 68, '4');
const served: Record<string, BodyInit> = {
	[archive.id]: new Uint8Array(2048),
	[chart.id]: PNG,
	[clip.id]: new Uint8Array(4)
};
const route = (file: PicoToolFile) => `/v1/conversations/${CHAT}/files/${file.id}/content`;

function shareCall(files: PicoToolFile[]): Extract<ResponsesMcpItem, { type: 'mcp_call' }> {
	return {
		arguments: '{"path":"/workspace/out"}',
		id: 'mcp_1',
		metadata: { pico_files: files },
		name: 'mcp__pico-sandbox__share_file',
		output: `Sent ${files.map((file) => file.name).join(', ')}`,
		server_label: 'pico',
		status: 'completed',
		type: 'mcp_call'
	};
}

/** Files the next request for fails with a 500. */
let failing: Set<string>;
let previousConfig: SettingsConfigType;
let requests: Array<{ authorization: string | null; path: string }>;

beforeEach(() => {
	previousConfig = { ...settingsStore.config };
	settingsStore.config = { ...settingsStore.config, apiKey: 'test-key' };
	failing = new Set();
	requests = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		const path = new URL(raw, window.location.origin).pathname;
		const [, chat, id] = path.match(/\/v1\/conversations\/([^/]+)\/files\/([^/]+)\/content$/) ?? [];

		requests.push({ authorization: new Headers(init?.headers).get('Authorization'), path });

		if (id && failing.delete(id)) return new Response('Server error', { status: 500 });

		const bytes = chat === CHAT && id ? served[id] : undefined;

		return bytes
			? new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } })
			: new Response('Not found', { status: 404 });
	});
});

afterEach(() => {
	serverStore.props = null;
	settingsStore.config = previousConfig;
	vi.restoreAllMocks();
});

function documentCard(index_status: string) {
	serverStore.props = { save_to_my_documents: ['txt'] } as ApiLlamaCppServerProps;
	vi.spyOn(window, 'confirm').mockReturnValue(true);
	const send = vi
		.mocked(globalThis.fetch)
		.mockResolvedValueOnce(Response.json({ bytes: 5, index_status, name: 'notes.txt' }));
	const screen = render(PicoToolFilesHarness, {
		conversationId: CHAT,
		items: [shareCall([picoFile('notes.txt', 'text/plain', 5, '5')])]
	});

	return { screen, send };
}

describe('Files a Pico tool sent', () => {
	it('asks before saving a sandbox export and retries with the same key', async () => {
		const supported = picoFile('notes.txt', 'text/plain', 5, '5');
		const screen = render(PicoToolFilesHarness, {
			conversationId: CHAT,
			items: [shareCall([supported, archive])]
		});
		const save = screen.getByRole('button', { name: 'Save to My Documents' });

		await expect.element(save).not.toBeInTheDocument();
		serverStore.props = { save_to_my_documents: ['txt'] } as ApiLlamaCppServerProps;
		const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);

		await save.click();
		expect(confirm).toHaveBeenCalledWith(expect.stringContaining('notes.txt'));
		expect(requests).toHaveLength(0);
		const send = vi
			.mocked(globalThis.fetch)
			.mockResolvedValueOnce(new Response('', { status: 507 }))
			.mockResolvedValueOnce(Response.json({ name: 'notes (2).txt' }));

		await save.click();
		await save.click();
		await expect
			.element(screen.getByRole('button', { name: 'Saved to My Documents' }))
			.toBeDisabled();
		const posts = send.mock.calls.filter(([, init]) => init?.method === 'POST');

		expect(posts).toHaveLength(2);
		const keys = posts.map(([url, init]) => {
			expect(url).toBe(route(supported).replace('/content', '/save_to_documents'));
			expect(init?.body).toBeUndefined();
			const headers = new Headers(init?.headers);

			expect(headers.get('Authorization')).toBe('Bearer test-key');

			return headers.get('Idempotency-Key');
		});

		expect(keys[0]).toBeTruthy();
		expect(keys[1]).toBe(keys[0]);
		await expect.element(screen.getByRole('status')).not.toBeInTheDocument();
	});

	it('checks the saved file with the same account and receipt until it is indexed', async () => {
		const { screen, send } = documentCard('waiting_for_server');

		send.mockResolvedValueOnce(Response.json({ index_status: 'indexed' }));
		await screen.getByRole('button', { name: 'Save to My Documents' }).click();
		const status = screen.getByRole('status');

		await expect.element(status).toHaveTextContent('Waiting for document server');
		await expect.element(status).toHaveTextContent('Indexed');
		const key = new Headers(send.mock.calls[0][1]?.headers).get('Idempotency-Key');

		expect(key).toBeTruthy();
		const [url, init] = send.mock.calls[1];

		expect(url).toBe(`/v1/pico/documents/saves/${key}/status`);
		expect(init?.method ?? 'GET').toBe('GET');
		expect(init?.cache).toBe('no-store');
		expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-key');
		await expect
			.element(screen.getByRole('button', { name: 'Check again' }))
			.not.toBeInTheDocument();
	});

	it('leaves a copy saved after an indexing error and rechecks without another upload', async () => {
		const { screen, send } = documentCard('failed');

		send
			.mockRejectedValueOnce(new TypeError('Network error'))
			.mockResolvedValueOnce(Response.json({ index_status: 'indexed' }));
		await screen.getByRole('button', { name: 'Save to My Documents' }).click();
		const status = screen.getByRole('status');
		const check = screen.getByRole('button', { name: 'Check again' });

		await expect.element(status).toHaveTextContent('Indexing failed');
		await check.click();
		await expect.element(status).toHaveTextContent('Indexing status unavailable');
		await expect
			.element(screen.getByRole('button', { name: 'Saved to My Documents' }))
			.toBeDisabled();
		await check.click();
		await expect.element(status).toHaveTextContent('Indexed');
		expect(send.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
	});

	it.each([
		['removed', 'Saved copy changed or removed'],
		['paused', 'Indexing paused'],
		['empty', 'No searchable content']
	])('shows the %s outcome beside the saved file', async (outcome, label) => {
		const { screen } = documentCard(outcome);

		await screen.getByRole('button', { name: 'Save to My Documents' }).click();
		await expect.element(screen.getByRole('status')).toHaveTextContent(label);
	});

	it('backs off during a long sync and eventually leaves further checks to the user', async () => {
		const { screen, send } = documentCard('indexing');

		// Resolve JSON on the test clock, independent of Chromium's response stream.
		send.mockReset().mockResolvedValue({
			json: async () => ({ index_status: 'indexing', name: 'notes.txt' }),
			ok: true
		} as Response);
		const save = screen
			.getByRole('button', { name: 'Save to My Documents' })
			.element() as HTMLButtonElement;

		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			save.click();
			await vi.advanceTimersByTimeAsync(0);
			await vi.advanceTimersByTimeAsync(1000);
			expect(send.mock.calls).toHaveLength(2);
			await vi.advanceTimersByTimeAsync(1999);
			expect(send.mock.calls).toHaveLength(2);
			await vi.advanceTimersByTimeAsync(1);
			expect(send.mock.calls).toHaveLength(3);
			await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
			expect(send.mock.calls).toHaveLength(11);
		} finally {
			vi.useRealTimers();
		}
		await expect.element(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
	});

	it.each(['account switch', 'unmount'])('stops polling on %s', async (change) => {
		const { screen, send } = documentCard('indexing');

		let resolve!: (response: Response) => void;

		send.mockImplementationOnce(
			() =>
				new Promise<Response>((done) => {
					resolve = done;
				})
		);
		await screen.getByRole('button', { name: 'Save to My Documents' }).click();
		await expect.element(screen.getByRole('status')).toHaveTextContent('Indexing…');
		await expect.poll(() => send.mock.calls.length).toBe(2);
		const request = send.mock.calls[1][1];

		if (change === 'account switch') {
			settingsStore.config = { ...settingsStore.config, apiKey: 'other-account' };
		} else {
			await screen.unmount();
		}

		await expect.poll(() => request?.signal?.aborted).toBe(true);
		resolve(Response.json({ index_status: 'indexed' }));

		if (change === 'account switch') {
			await expect
				.element(screen.getByRole('button', { name: 'Save to My Documents' }))
				.toBeEnabled();
			await expect.element(screen.getByRole('status')).not.toBeInTheDocument();
		}
	});

	it('uploads the original File from preview, never its converted text', async () => {
		serverStore.props = { save_to_my_documents: ['txt'] } as ApiLlamaCppServerProps;
		const file = new File(['original bytes'], 'notes.txt', { type: 'text/plain' });
		const screen = render(ChatAttachmentsPreview, {
			uploadedFiles: [
				{
					file,
					id: 'file',
					name: file.name,
					size: file.size,
					textContent: 'preview',
					type: file.type
				}
			]
		});

		vi.spyOn(window, 'confirm').mockReturnValue(true);
		const send = vi
			.mocked(globalThis.fetch)
			.mockResolvedValueOnce(Response.json({ index_status: 'disabled', name: file.name }));

		await screen.getByRole('button', { name: 'Save to My Documents' }).click();
		await expect
			.element(screen.getByRole('button', { name: 'Saved to My Documents' }))
			.toBeDisabled();
		const [url, init] = send.mock.calls.find(([, init]) => init?.method === 'POST')!;

		expect(url).toBe('/v1/pico/documents/import');
		expect(new Headers(init?.headers).has('Content-Type')).toBe(false);
		const sent = (init?.body as FormData).get('file') as File;

		expect(await sent.text()).toBe('original bytes');
		expect(sent.name).toBe(file.name);
		await expect.element(screen.getByRole('status')).toHaveTextContent('Document search is off');
	});

	it.each([true, false])('shows a generated PNG with gallery save status %s', async (saved) => {
		const image = { ...chart, name: 'image-42.png', saved_to_images: saved };
		const screen = render(PicoToolFilesHarness, {
			conversationId: CHAT,
			items: [
				{
					...shareCall([image]),
					arguments: JSON.stringify({ prompt: 'A red teapot', seed: 42 }),
					name: 'generate_image',
					output: JSON.stringify({ attachment: image.name, height: 512, seed: 42, width: 512 })
				}
			]
		});

		await expect.element(screen.getByRole('img', { name: image.name })).toBeVisible();
		expect(requests).toEqual([{ authorization: 'Bearer test-key', path: route(image) }]);
		await expect
			.element(
				screen.getByText(saved ? 'Saved a copy to My Files / Images' : /Could not save to Images/)
			)
			.toBeVisible();
	});

	it('shows pictures and video in the chat with the access key, and downloads other files when asked', async () => {
		const screen = render(PicoToolFilesHarness, {
			conversationId: CHAT,
			items: [shareCall([chart, clip, archive])]
		});
		// The call's details stay collapsed; its files show beside them.
		const picture = screen.getByRole('img', { name: 'chart.png' });

		await expect.element(picture).toBeVisible();
		expect(picture.element().getAttribute('src')).toMatch(/^blob:/);
		await expect
			.poll(() =>
				document.querySelector(`[data-pico-file="${clip.id}"] video`)?.getAttribute('src')
			)
			.toMatch(/^blob:/);
		expect(requests.map((request) => request.path).sort()).toEqual([route(chart), route(clip)]);
		expect(requests.every((request) => request.authorization === 'Bearer test-key')).toBe(true);

		// Anything else waits for the person to ask for it.
		await expect.element(screen.getByText('ZIP · 2 KB')).toBeVisible();

		const downloads: Array<{ download: string; href: string }> = [];

		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
			this: HTMLAnchorElement
		) {
			downloads.push({ download: this.download, href: this.href });
		});
		await screen.getByRole('button', { name: 'Download data.zip' }).click();

		await expect.poll(() => downloads).toHaveLength(1);
		expect(downloads[0].download).toBe('data.zip');
		expect(downloads[0].href).toMatch(/^blob:/);
		expect(requests.map((request) => request.path)).toContain(route(archive));
	});

	it('says a file is not in this chat when the server has no such file for it', async () => {
		const screen = render(PicoToolFilesHarness, {
			conversationId: CHAT,
			items: [shareCall([elsewhere])]
		});

		await expect.element(screen.getByText('File not in this chat')).toBeVisible();
		expect(requests.map((request) => request.path)).toEqual([route(elsewhere)]);
		expect(document.querySelector(`[data-pico-file="${elsewhere.id}"] img`)).toBeNull();
	});

	it('asks for nothing when the message is in no stored chat', async () => {
		const screen = render(PicoToolFilesHarness, { items: [shareCall([chart])] });

		await expect.element(screen.getByText('File not in this chat')).toBeVisible();
		expect(requests).toEqual([]);
	});

	it('offers to try again after a file fails to load', async () => {
		failing.add(chart.id);

		const screen = render(PicoToolFilesHarness, {
			conversationId: CHAT,
			items: [shareCall([chart])]
		});

		await expect.element(screen.getByText("Couldn't load this file")).toBeVisible();
		await screen.getByRole('button', { name: 'Load chart.png again' }).click();
		await expect.element(screen.getByRole('img', { name: 'chart.png' })).toBeVisible();
		expect(requests.map((request) => request.path)).toEqual([route(chart), route(chart)]);
	});
});

it('previews only on request, sends the bearer token and renders untrusted text literally', async () => {
	const file = picoFile('Report.pdf', 'application/pdf', 1200, '8');
	const screen = render(PicoToolFilesHarness, {
		conversationId: CHAT,
		items: [shareCall([file])]
	});
	const toggle = screen.getByRole('button', { name: 'Toggle text preview of Report.pdf' });
	const preview = screen.getByRole('textbox', { name: 'Text preview of Report.pdf' });
	const text = '<img src="/unexpected">\nA & B';
	const send = vi.mocked(globalThis.fetch).mockResolvedValueOnce(Response.json({ text }));

	expect(send).not.toHaveBeenCalled();
	await toggle.click();
	await expect.element(preview).toHaveValue(text);
	expect((preview.element() as HTMLTextAreaElement).readOnly).toBe(true);
	expect(document.querySelector('img[src="/unexpected"]')).toBeNull();
	const [path, options] = send.mock.calls[0];

	expect(path).toBe(route(file).replace('/content', '/preview'));
	expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer test-key');
	expect(options?.cache).toBe('no-store');
	await toggle.click();
	await expect.element(preview).not.toBeInTheDocument();
	send.mockResolvedValueOnce(new Response('', { status: 404 }));
	await toggle.click();
	await expect
		.element(preview)
		.toHaveValue('No text preview available. Download the original to open it.');
});
