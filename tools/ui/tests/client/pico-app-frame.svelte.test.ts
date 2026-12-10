import PicoMcpApp from '$lib/components/app/chat/ChatMessages/PicoMcpApp.svelte';
import { MCPService } from '$lib/services/mcp.service';
import { ToolsService } from '$lib/services/tools.service';
import { conversationsStore, serverStore, settingsStore, toolsStore } from '$lib/stores';
import type { ApiLlamaCppServerProps, MCPConnection } from '$lib/types';
import { picoAccountScope } from '$lib/utils/pico-account';
import { mountPicoApp } from '$lib/utils/pico-app-frame';
import { WEATHER_APP } from '$lib/utils/pico-apps';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const resultCall = {
	arguments: '{"location":"Paris"}',
	id: 'call-1',
	name: 'get_weather',
	output: '{"city":"Paris"}',
	server_label: 'pico',
	status: 'completed',
	type: 'mcp_call'
} as const;
const disposers: AbortController[] = [];

afterEach(() => {
	for (const controller of disposers.splice(0)) controller.abort();
});
describe('MCP app iframe', () => {
	it('delivers one saved result after initialization, ignores neighbors, and tears down on account change', async () => {
		const controller = new AbortController();

		disposers.push(controller);
		const host = document.createElement('div');

		document.body.append(host);
		const invoke = vi.fn();
		const failed = vi.fn();
		const markup = `<script>
			const send = m => parent.postMessage({jsonrpc:'2.0',...m}, '*');
			addEventListener('message', ({data}) => {
				if (data.id === 1 && data.result) {
					send({method:'ui/notifications/initialized'});
					send({method:'ui/notifications/initialized'});
				} else if (data.method === 'ui/notifications/tool-result') {
					send({method:'ui/notifications/size-changed', params:{height:140}});
					parent.postMessage({delivered:data.params},'*');
				}
			});
			send({id:1,method:'ui/initialize',params:{protocolVersion:'2026-01-26'}});
		</script>`;
		const delivered: unknown[] = [];

		window.addEventListener(
			'message',
			(e) => {
				if (e.data?.delivered) delivered.push(e.data.delivered);
			},
			{ signal: controller.signal }
		);
		mountPicoApp(host, {
			call: resultCall,
			enabled: () => true,
			failed,
			html: markup,
			invoke,
			signal: controller.signal,
			tool: {
				app: { callable: true, resourceUri: WEATHER_APP, serverLabel: 'pico' },
				approvalRequired: false,
				name: resultCall.name
			}
		});
		const frame = host.querySelector('iframe')!;

		await vi.waitFor(() =>
			expect(delivered).toEqual([
				{
					content: [{ text: '{"city":"Paris"}', type: 'text' }],
					structuredContent: { city: 'Paris' }
				}
			])
		);
		expect(frame.style.height).toBe('140px');
		expect(frame.sandbox.value).toBe('allow-scripts');
		expect(frame.contentDocument).toBeNull();
		window.postMessage(
			{ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 500 } },
			'*'
		);
		await new Promise((resolve) => setTimeout(resolve, 40));
		expect(frame.style.height).toBe('140px');
		expect(invoke).not.toHaveBeenCalled();
		expect(failed).not.toHaveBeenCalled();
		controller.abort();
		expect(host.querySelector('iframe')).toBeNull();
		host.remove();
	});
	it('opens an Apple Maps place only after a click in the map frame', async () => {
		const controller = new AbortController();
		const host = document.createElement('div');

		document.body.append(host);
		const url = 'https://maps.apple.com/place?coordinate=37,-122';
		const open = vi.spyOn(window, 'open').mockReturnValue(null);
		const invoke = vi.fn();
		const replies: Record<string, unknown> = {};
		const markup = `<button style="position:fixed;inset:0">Open in Apple Maps</button><script>
			const send = m => parent.postMessage({jsonrpc:'2.0',...m}, '*');
			const openMap = id => send({id,method:'ui/open-link',params:{url:${JSON.stringify(url)}}});
			document.querySelector('button').onclick = () => openMap(3);
			addEventListener('message', ({data}) => {
				if (data.id === 1 && data.result) {
					parent.postMessage({key:'capabilities',value:data.result.hostCapabilities},'*');
					send({method:'ui/notifications/initialized'});
				} else if (data.method === 'ui/notifications/tool-result') {
					openMap(2);
					send({id:4,method:'tools/call',params:{name:'get_weather'}});
				} else if ([2,3,4].includes(data.id)) {
					parent.postMessage({key:String(data.id),value:data.error?.code ?? 'opened'},'*');
				}
			});
			send({id:1,method:'ui/initialize',params:{protocolVersion:'2026-01-26'}});
		</script>`;

		try {
			mountPicoApp(host, {
				call: { ...resultCall, name: 'maps_search' },
				enabled: () => true,
				failed: vi.fn(),
				html: markup,
				invoke,
				signal: controller.signal,
				tool: {
					app: { callable: true, resourceUri: 'ui://pico/maps', serverLabel: 'pico' },
					approvalRequired: false,
					name: 'maps_search'
				}
			});
			const frame = host.querySelector('iframe')!;

			window.addEventListener(
				'message',
				(event) => {
					if (event.source === frame.contentWindow && event.data?.key) {
						replies[event.data.key] = event.data.value;
					}
				},
				{ signal: controller.signal }
			);
			await vi.waitFor(() =>
				expect(replies).toEqual({ '2': -32000, '4': -32601, capabilities: { openLinks: {} } })
			);
			expect(invoke).not.toHaveBeenCalled();
			expect(open).not.toHaveBeenCalled();
			await userEvent.click(frame);
			await vi.waitFor(() => expect(replies['3']).toBe('opened'));
			expect(open).toHaveBeenCalledExactlyOnceWith(url, '_blank', 'noopener,noreferrer');
		} finally {
			controller.abort();
			open.mockRestore();
			host.remove();
		}
	});
});

it('loads a saved app after caller discovery and keeps it closed for a second valid account', async () => {
	const key = settingsStore.config.apiKey;
	const previousConversation = conversationsStore.activeConversation;
	const previousProps = serverStore.props;
	const scope = picoAccountScope('first-key');
	const view = WEATHER_APP;
	const resource = vi.fn().mockResolvedValue({
		contents: [
			{
				mimeType: 'text/html;profile=mcp-app',
				text: `<script>
		const post = msg => parent.postMessage({jsonrpc:'2.0', ...msg}, '*');
		addEventListener('message',({data})=>{
			if (data.result?.hostContext?.toolInfo?.tool?.inputSchema?.type === 'object') post({method:'ui/notifications/initialized'});
			if (data.method==='ui/notifications/tool-result') post({method:'ui/notifications/size-changed',params:{height:162}});
		});post({id:1,method:'ui/initialize',params:{protocolVersion:'2026-01-26'}});
		</script>`,
				uri: view
			}
		]
	});
	const connection = {
		client: { readResource: resource },
		tools: [
			{
				_meta: { 'pico/approval': 'none', ui: { resourceUri: view } },
				inputSchema: { type: 'object' },
				name: 'get_weather'
			}
		]
	};

	vi.spyOn(ToolsService, 'connectPico').mockResolvedValue(connection as unknown as MCPConnection);
	vi.spyOn(MCPService, 'disconnect').mockResolvedValue();
	try {
		conversationsStore.activeConversation = {
			currNode: null,
			id: 'app-history',
			lastModified: 0,
			name: 'Weather'
		};
		serverStore.props = { server_name: 'Pico AI Server' } as ApiLlamaCppServerProps;
		settingsStore.config.apiKey = 'first-key';
		const screen = render(PicoMcpApp, {
			call: { ...resultCall, pico_app_scope: scope },
			conversationId: 'app-history'
		});

		await toolsStore.fetchPicoTools();
		await expect.poll(() => screen.container.querySelector('iframe')?.style.height).toBe('162px');
		const firstFrame = screen.container.querySelector('iframe');

		await toolsStore.fetchPicoTools();
		expect(screen.container.querySelector('iframe')).toBe(firstFrame);
		settingsStore.config.apiKey = 'second-key';
		await toolsStore.fetchPicoTools();
		await expect.poll(() => screen.container.querySelector('iframe')).toBeNull();
		expect(resource).toHaveBeenCalledTimes(1);
	} finally {
		settingsStore.config.apiKey = key;
		serverStore.props = previousProps;
		conversationsStore.activeConversation = previousConversation;
		vi.restoreAllMocks();
	}
});
