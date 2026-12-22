import '../../src/app.css';
import ExplorePico from '$lib/components/app/chat/ChatScreen/ExplorePico.svelte';
import { ToolSource } from '$lib/enums';
import { MCPService } from '$lib/services/mcp.service';
import { ToolsService } from '$lib/services/tools.service';
import { conversationsStore, serverStore, settingsStore, toolsStore } from '$lib/stores';
import type { ApiLlamaCppServerProps, MCPConnection } from '$lib/types';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';

const empty = { requests: 0, startup: 0 };
const requests = { requests: 2, startup: 0 };
const startup = { requests: 0, startup: 8 };
const uri = 'ui://pico/diagnostics';
const name = 'pico_diagnostics';
const key = toolsStore.getPicoToolKey(name);
const source = {
	_meta: { 'pico/approval': 'none', ui: { resourceUri: uri, visibility: ['model', 'app'] } },
	annotations: { readOnlyHint: true },
	inputSchema: { type: 'object' },
	name
};
const html = `<script>
	const send = m => parent.postMessage({jsonrpc:'2.0',...m},'*');
	addEventListener('message', ({data}) => {
		if (data.result?.hostCapabilities && !data.result.hostCapabilities.serverTools)
			send({method:'ui/notifications/initialized'});
		if (data.method === 'ui/notifications/tool-result')
			send({method:'ui/notifications/size-changed', params:{height:data.params.structuredContent.scope === 'own' ? 151 : 152}});
	});
	send({id:1,method:'ui/initialize'});
</script>`;
const callTool = vi.fn();
const readResource = vi.fn().mockResolvedValue({
	contents: [{ mimeType: 'text/html;profile=mcp-app', text: html, uri }]
});
const previousKey = settingsStore.config.apiKey;
const previousProps = serverStore.props;
const frame = () => document.querySelector<HTMLIFrameElement>('[role=dialog] iframe');

function setup(own = requests, all?: typeof requests) {
	const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
		const path = String(input).split('/').at(-1);

		if (path === 'diagnostic_issues') return Response.json({ all, own });

		return Response.json({ issues: [], scope: path, section: 'issues' });
	});
	const onprompt = vi.fn();
	const screen = render(ExplorePico, { onexample: vi.fn(), onprompt, onquotes: vi.fn() });
	const review = screen.getByRole('button', { name: /Review/ });

	return { fetcher, onprompt, review };
}

beforeEach(async () => {
	serverStore.props = { server_name: 'Pico AI Server' } as ApiLlamaCppServerProps;
	settingsStore.config.apiKey = 'first-key';
	vi.spyOn(ToolsService, 'connectPico').mockResolvedValue({
		client: { callTool, readResource },
		tools: [source]
	} as unknown as MCPConnection);
	vi.spyOn(MCPService, 'disconnect').mockResolvedValue();
	await toolsStore.fetchPicoTools();
});

afterEach(() => {
	cleanup();
	settingsStore.config.apiKey = previousKey;
	serverStore.props = previousProps;
	toolsStore.setToolEnabled(key, true);
	toolsStore.setCategoryEnabled(ToolSource.PICO, true);
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

it('only reads authenticated counts on open and reviews the signed-in account without a chat or tool call', async () => {
	const { fetcher, onprompt, review } = setup();

	await expect.element(review).toBeVisible();
	expect(review.element().textContent).toContain('2 cluster requests failed');
	expect(fetcher).toHaveBeenCalledTimes(1);
	const [url, options] = fetcher.mock.calls[0];

	expect(url).toMatch(/\/v1\/pico\/diagnostic_issues$/);
	expect(options?.cache).toBe('no-store');
	expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer first-key');
	expect(readResource).not.toHaveBeenCalled();
	await review.click();
	await expect.poll(() => frame()?.style.height).toBe('151px');
	expect(frame()?.sandbox.value).toBe('allow-scripts');
	expect(document.querySelector('[role=dialog]')?.textContent).not.toContain(
		'Review server issues'
	);
	expect(fetcher.mock.calls[1][0]).toBe(url + '/own');
	expect(fetcher).toHaveBeenCalledTimes(2);
	expect(callTool).not.toHaveBeenCalled();
	expect(onprompt).not.toHaveBeenCalled();
	expect(conversationsStore.activeConversation).toBeNull();
	settingsStore.config.apiKey = 'second-key';
	await expect.poll(frame).toBeNull();
	await expect.element(review).not.toBeInTheDocument();
});

it('requires a separate choice for all accounts and removes the frame on a policy change', async () => {
	const { fetcher, review } = setup(requests, startup);

	await review.click();
	await expect.poll(() => frame()?.style.height).toBe('151px');
	expect(fetcher).toHaveBeenCalledTimes(2);
	await page.getByRole('button', { exact: true, name: 'Review server issues' }).click();
	await expect.poll(() => frame()?.style.height).toBe('152px');
	expect(fetcher.mock.calls[2][0]).toMatch(/diagnostic_issues\/all$/);
	toolsStore.setToolEnabled(key, false);
	await expect.poll(frame).toBeNull();
	await expect.element(review).not.toBeInTheDocument();
});

it('labels a server-wide review explicitly when no personal requests failed', async () => {
	const { fetcher, review } = setup(empty, startup);

	await expect.element(review).toBeVisible();
	expect(review.element().textContent).toContain('8 attempts');
	expect(review.element().textContent).toContain('Review server issues');
	await review.click();
	await expect.poll(() => frame()?.style.height).toBe('152px');
	expect(fetcher.mock.calls[1][0]).toMatch(/diagnostic_issues\/all$/);
});

it('stays quiet after a recovery or if the tool category is disabled', async () => {
	const { fetcher, review } = setup(empty, empty);

	await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
	await tick();
	await expect.element(review).not.toBeInTheDocument();
	toolsStore.setCategoryEnabled(ToolSource.PICO, false);
	await toolsStore.fetchPicoTools();
	await tick();
	expect(fetcher).toHaveBeenCalledTimes(1);
	expect(readResource).not.toHaveBeenCalled();
});

it('discards a late summary on sign-out', async () => {
	const { fetcher, review } = setup();

	let complete: (response: Response) => void = () => {};

	fetcher.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				complete = resolve;
			})
	);
	await toolsStore.fetchPicoTools();
	await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
	settingsStore.config.apiKey = '';
	await tick();
	expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(true);
	complete(Response.json({ own: requests }));
	await tick();
	await expect.element(review).not.toBeInTheDocument();
});

it('removes the server review when access is revoked under the same key', async () => {
	const { fetcher, review } = setup(empty, startup);

	await expect.element(review).toBeVisible();
	fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }));
	await review.click();
	await expect.element(review).not.toBeInTheDocument();
	expect(frame()).toBeNull();
});

it('discards the open review when the catalog refreshes and does not reload details', async () => {
	const { fetcher, review } = setup(empty, startup);

	await review.click();
	await expect.poll(() => frame()?.style.height).toBe('152px');
	fetcher.mockResolvedValueOnce(Response.json({ own: empty }));
	await toolsStore.fetchPicoTools();
	await expect.poll(frame).toBeNull();
	await expect.element(review).not.toBeInTheDocument();
	expect(fetcher.mock.calls.map(([url]) => String(url).split('/').at(-1))).toEqual([
		'diagnostic_issues',
		'all',
		'diagnostic_issues'
	]);
});

it('does not show a server report returned for a personal review', async () => {
	const { fetcher, review } = setup(requests, startup);

	await expect.element(review).toBeVisible();
	fetcher.mockResolvedValueOnce(Response.json({ issues: [], scope: 'all', section: 'issues' }));
	await review.click();
	await expect
		.element(page.getByText("Pico couldn't load these issues.", { exact: false }))
		.toBeVisible();
	expect(frame()).toBeNull();
});

it('refreshes the counts when closing a review after a recovery', async () => {
	const { fetcher, review } = setup();

	await review.click();
	await expect.poll(() => frame()?.style.height).toBe('151px');
	fetcher.mockResolvedValueOnce(Response.json({ own: empty }));
	await page.getByRole('button', { exact: true, name: 'Close' }).click();
	await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
	await expect.element(review).not.toBeInTheDocument();
	expect(frame()).toBeNull();
});
