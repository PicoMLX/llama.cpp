import PicoMcpApp from '$lib/components/app/chat/ChatMessages/PicoMcpApp.svelte';
import { MCPService } from '$lib/services/mcp.service';
import { ToolsService } from '$lib/services/tools.service';
import { conversationsStore, serverStore, settingsStore, toolsStore } from '$lib/stores';
import type { ApiLlamaCppServerProps, MCPConnection } from '$lib/types';
import { picoAccountScope } from '$lib/utils/pico-account';
import { mountPicoApp } from '$lib/utils/pico-app-frame';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const WEATHER_APP = 'ui://pico/weather';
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
	it('allows a click to browse only the running PostgreSQL instance in the saved result', async () => {
		const controller = new AbortController();
		const host = document.createElement('div');

		document.body.append(host);
		const invoke = vi.fn().mockResolvedValue({ content: [] });
		const name = 'mcp__db__list_servers';
		const browseTool = 'mcp__db__browse_postgres';
		const server = { group: 'services', id: 'primary', status: 'started', type: 'PostgreSQL' };
		const output = JSON.stringify({
			servers: [server, { ...server, id: 'stopped', status: 'stopped' }]
		});
		const html =
			'<button style="position:fixed;inset:0">Browse</button><script>' +
			"const send=m=>parent.postMessage({jsonrpc:'2.0',...m},'*');" +
			"let name;const call=(id,server)=>send({id,method:'tools/call',params:{name,arguments:{server}}});" +
			"addEventListener('message',({data})=>{if (data.result?.hostContext) {const tool=data.result.hostContext.toolInfo.tool;if(tool._meta)return;name=tool.name.replace(/__list_servers$/,'__browse_postgres');send({method:'ui/notifications/initialized'});}" +
			"if(data.method==='ui/notifications/tool-result'){call(2,'primary');send({method:'ui/notifications/size-changed',params:{height:151}})}});" +
			"document.querySelector('button').onclick=()=>{call(3,'foreign');call(4,'stopped');call(5,'primary')};" +
			"send({id:1,method:'ui/initialize',params:{protocolVersion:'2026-01-26'}});</script>";

		try {
			mountPicoApp(host, {
				actions: [
					{ binding: { argument: 'server', values: new Set(['primary']) }, name: browseTool }
				],
				call: { ...resultCall, arguments: '{}', name, output },
				enabled: () => true,
				failed: vi.fn(),
				html,
				invoke,
				signal: controller.signal,
				tool: {
					app: { callable: false, resourceUri: 'ui://pico/dbngin', serverLabel: 'pico' },
					approvalRequired: false,
					name
				}
			});
			const frame = host.querySelector('iframe')!;

			await expect.poll(() => frame.style.height).toBe('151px');
			expect(invoke).not.toHaveBeenCalled();
			await userEvent.click(frame);
			await vi.waitFor(() =>
				expect(invoke).toHaveBeenCalledExactlyOnceWith(browseTool, { server: 'primary' })
			);
		} finally {
			controller.abort();
			host.remove();
		}
	});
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
	it.each([
		{
			allowLinks: true,
			links: {
				endpoints: [
					{ optional: ['name'], required: ['coordinate'], url: 'https://maps.apple.com/place' }
				]
			},
			name: 'maps_search',
			output: '{}',
			resourceUri: 'ui://pico/maps',
			url: 'https://maps.apple.com/place?coordinate=37,-122'
		},
		{
			allowLinks: true,
			links: { result: { collection: 'results', field: 'url' } },
			name: 'search_web',
			output: JSON.stringify({
				results: [{ snippet: 'A result', title: 'Source', url: 'https://SOURCE.example' }],
				sourceURLs: ['[Other](https://other.example/)']
			}),
			resourceUri: 'ui://pico/web-search',
			url: 'https://source.example/'
		},
		{
			allowLinks: false,
			links: undefined,
			name: 'search_files',
			output: JSON.stringify({ results: [{ url: 'https://source.example/' }] }),
			resourceUri: 'ui://pico/web-search',
			url: 'https://source.example/'
		}
	])(
		'enforces link capabilities and user gestures for $name',
		async ({ allowLinks, links, name, output, resourceUri, url }) => {
			const controller = new AbortController();
			const host = document.createElement('div');

			document.body.append(host);
			const open = vi.spyOn(window, 'open').mockReturnValue(null);
			const invoke = vi.fn();
			const replies: Record<string, unknown> = {};
			const markup = `<button style="position:fixed;inset:0">Open link</button><script>
			const send = m => parent.postMessage({jsonrpc:'2.0',...m}, '*');
			const openLink = (id, url) => send({id,method:'ui/open-link',params:{url}});
			document.querySelector('button').onclick = () => {
				openLink(5, 'https://other.example/');
				openLink(3, ${JSON.stringify(url)});
			};
			addEventListener('message', ({data}) => {
				if (data.id === 1 && data.result) {
					parent.postMessage({key:'capabilities',value:data.result.hostCapabilities},'*');
					send({method:'ui/notifications/initialized'});
				} else if (data.method === 'ui/notifications/tool-result') {
					openLink(2, ${JSON.stringify(url)});
					send({id:4,method:'tools/call',params:{name:'get_weather'}});
				} else if ([2,3,4,5].includes(data.id)) {
					parent.postMessage({key:String(data.id),value:data.error?.code ?? 'opened'},'*');
				}
			});
			send({id:1,method:'ui/initialize',params:{protocolVersion:'2026-01-26'}});
		</script>`;

			try {
				mountPicoApp(host, {
					call: { ...resultCall, name, output },
					enabled: () => true,
					failed: vi.fn(),
					html: markup,
					invoke,
					links,
					signal: controller.signal,
					tool: {
						app: { callable: true, resourceUri, serverLabel: 'pico' },
						approvalRequired: false,
						name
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
					expect(replies).toEqual({
						'2': allowLinks ? -32000 : -32601,
						'4': -32601,
						capabilities: allowLinks ? { openLinks: {} } : {}
					})
				);
				expect(invoke).not.toHaveBeenCalled();
				expect(open).not.toHaveBeenCalled();
				await userEvent.click(frame);

				if (allowLinks) {
					await vi.waitFor(() => expect(replies).toMatchObject({ '3': 'opened', '5': -32000 }));
					expect(open).toHaveBeenCalledExactlyOnceWith(url, '_blank', 'noopener,noreferrer');
				} else {
					await vi.waitFor(() => expect(replies).toMatchObject({ '3': -32601, '5': -32601 }));
					expect(open).not.toHaveBeenCalled();
				}
			} finally {
				controller.abort();
				open.mockRestore();
				host.remove();
			}
		}
	);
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

it('ignores an imported call missing its server label', () => {
	const call = JSON.parse(JSON.stringify({ ...resultCall, server_label: undefined }));
	const screen = render(PicoMcpApp, { call, conversationId: 'imported' });

	expect(screen.container.querySelector('iframe')).toBeNull();
});

it('shows a saved connector result only while the original configured server is listed', async () => {
	const previousConversation = conversationsStore.activeConversation;
	const previousProps = serverStore.props;
	const name = 'mcp__studio__list_servers';
	const resourceUri = 'ui://pico/dbngin';
	const serverID = '12345678-aabb-4444-aaaa-123456789012';
	const binding = { integrationID: 'dbngin', serverID, toolName: 'list_servers' };
	const resource = vi.fn().mockResolvedValue({
		contents: [
			{
				mimeType: 'text/html;profile=mcp-app',
				text: `<script>
			const send = m => parent.postMessage({jsonrpc:'2.0', ...m}, '*');
			addEventListener('message', ({data}) => {
				if (data.result?.hostContext) send({method:'ui/notifications/initialized'});
				if (data.method==='ui/notifications/tool-result' && data.params.content[0].text === '[]')
					send({method:'ui/notifications/size-changed',params:{height:148}});
			});
			send({id:1,method:'ui/initialize',params:{protocolVersion:'2026-01-26'}});
		</script>`,
				uri: resourceUri
			}
		]
	});
	const connection = {
		client: { readResource: resource },
		tools: [
			{
				_meta: {
					'pico/approval': 'required',
					'pico/connectorApp': binding,
					ui: { resourceUri, visibility: ['model'] }
				},
				inputSchema: { type: 'object' },
				name
			}
		]
	};

	vi.spyOn(ToolsService, 'connectPico').mockResolvedValue(connection as unknown as MCPConnection);
	vi.spyOn(MCPService, 'disconnect').mockResolvedValue();
	try {
		conversationsStore.activeConversation = {
			currNode: null,
			id: 'connector-chat',
			lastModified: 0,
			name: 'Servers'
		};
		serverStore.props = { server_name: 'Pico AI Server' } as ApiLlamaCppServerProps;
		await toolsStore.fetchPicoTools();
		const screen = render(PicoMcpApp, {
			call: {
				...resultCall,
				arguments: '{}',
				name,
				output: '[]',
				pico_app_scope: picoAccountScope(settingsStore.config.apiKey?.toString() ?? ''),
				pico_connector_app: 'dbngin:' + serverID + ':list_servers'
			},
			conversationId: 'connector-chat'
		});

		await expect.poll(() => screen.container.querySelector('iframe')?.style.height).toBe('148px');
		binding.serverID = '99999999-aabb-4444-aaaa-123456789012';
		await toolsStore.fetchPicoTools();
		await expect.poll(() => screen.container.querySelector('iframe')).toBeNull();
		expect(resource).toHaveBeenCalledTimes(1);
	} finally {
		serverStore.props = previousProps;
		conversationsStore.activeConversation = previousConversation;
		vi.restoreAllMocks();
	}
});

it('runs a new app from discovery through a click and rejects revoked access in the same frame', async () => {
	const previous = conversationsStore.activeConversation;
	const props = serverStore.props;
	const resourceUri = 'ui://pico/observatory';
	const policy = {
		actions: ['inspect_lens'],
		binding: { argument: 'lens', collection: 'lenses', field: 'id' }
	};
	const text = `<button style="position:fixed;inset:0">Inspect</button><script>
        const send = m => parent.postMessage({jsonrpc:'2.0',...m}, '*');
        const size = height => send({method:'ui/notifications/size-changed',params:{height}});
        let canInspect;
        const inspect = lens => send({id:2,method:'tools/call',params:{name:'inspect_lens',arguments:{lens}}});
        addEventListener('message', ({data}) => {
            if (data.result?.hostCapabilities) {
                canInspect = !!data.result.hostCapabilities.serverTools;
                send({method:'ui/notifications/initialized'});
            }
            if (data.method === 'ui/notifications/tool-result') {
                const lens = data.params.structuredContent.lenses[0].id;
                document.querySelector('button').onclick = () => inspect(lens);
                size(canInspect ? 151 : 154);
            }
            if(data.id === 2) size(data.error ? 153 : 152);
        });
        send({id:1,method:'ui/initialize',params:{protocolVersion:'2026-01-26'}});
    </script>`;
	const client = {
		callTool: vi.fn().mockResolvedValue({ content: [] }),
		readResource: vi.fn().mockResolvedValue({
			contents: [{ mimeType: 'text/html;profile=mcp-app', text, uri: resourceUri }]
		})
	};
	const source = {
		_meta: { 'pico/app': policy, ui: { resourceUri, visibility: ['model'] } },
		inputSchema: { type: 'object' },
		name: 'find_lenses'
	};
	const target = {
		_meta: { 'pico/approval': 'none', ui: { resourceUri, visibility: ['app'] } },
		annotations: { readOnlyHint: true },
		inputSchema: { type: 'object' },
		name: 'inspect_lens'
	};
	const connection = { client, tools: [source, target] };

	vi.spyOn(ToolsService, 'connectPico').mockResolvedValue(connection as unknown as MCPConnection);
	vi.spyOn(MCPService, 'disconnect').mockResolvedValue();
	try {
		serverStore.props = { server_name: 'Pico AI Server' } as ApiLlamaCppServerProps;
		conversationsStore.activeConversation = {
			currNode: null,
			id: 'sky',
			lastModified: 0,
			name: 'Night sky'
		};
		await toolsStore.fetchPicoTools();
		const screen = render(PicoMcpApp, {
			call: {
				...resultCall,
				arguments: '{}',
				name: source.name,
				output: '{"lenses":[{"id":"blue"}]}',
				pico_app_scope: picoAccountScope(settingsStore.config.apiKey?.toString() ?? '')
			},
			conversationId: 'sky'
		});

		await expect.poll(() => screen.container.querySelector('iframe')?.style.height).toBe('151px');
		const frame = screen.container.querySelector('iframe')!;

		expect(client.callTool).not.toHaveBeenCalled();
		await userEvent.click(frame);
		await expect.poll(() => frame.style.height).toBe('152px');
		expect(client.callTool.mock.calls[0][0]).toEqual({
			arguments: { lens: 'blue' },
			name: target.name
		});
		policy.actions = [];
		await userEvent.click(frame);
		await expect.poll(() => frame.style.height).toBe('153px');
		expect(client.callTool).toHaveBeenCalledTimes(1);
		expect(client.readResource).toHaveBeenCalledTimes(1);

		// Re-listing updates capabilities, as do per-chat preference changes.
		await toolsStore.fetchPicoTools();
		const height = () => screen.container.querySelector('iframe')?.style.height;

		await expect.poll(height).toBe('154px');
		conversationsStore.activeConversation.disabledTools = [toolsStore.getPicoToolKey(target.name)];
		policy.actions = [target.name];
		await toolsStore.fetchPicoTools();
		await expect.poll(height).toBe('154px');
		conversationsStore.activeConversation.disabledTools = undefined;
		await expect.poll(height).toBe('151px');

		// A target's policy can change without changing the source's action names.
		target._meta['pico/approval'] = 'required';
		await toolsStore.fetchPicoTools();
		await expect.poll(height).toBe('154px');
		target._meta['pico/approval'] = 'none';
		await toolsStore.fetchPicoTools();
		await expect.poll(height).toBe('151px');
		const restored = screen.container.querySelector('iframe')!;

		connection.tools.reverse();
		await toolsStore.fetchPicoTools();
		expect(screen.container.querySelector('iframe')).toBe(restored);
		expect(client.callTool).toHaveBeenCalledTimes(1);
		await userEvent.click(restored);
		await expect.poll(() => restored.style.height).toBe('152px');
		expect(client.callTool).toHaveBeenCalledTimes(2);
	} finally {
		conversationsStore.activeConversation = previous;
		serverStore.props = props;
		vi.restoreAllMocks();
	}
});
