import '../../src/app.css';
import PicoToolFilesHarness from './components/PicoToolFilesHarness.svelte';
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

function shareCall(files: PicoToolFile[]): ResponsesMcpItem {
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
	settingsStore.config = previousConfig;
	vi.restoreAllMocks();
});

describe('Files a Pico tool sent', () => {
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
