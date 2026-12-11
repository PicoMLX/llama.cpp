import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { MCPService } from '$lib/services/mcp.service';
import { callPicoAppTool, type PicoAppScope, readPicoApp } from '$lib/services/pico-app.service';
import { ToolsService } from '$lib/services/tools.service';
import type { MCPConnection, ResponsesMcpCallItem } from '$lib/types';
import { appLink } from '$lib/utils/pico-app-frame';
import {
	appMetadata,
	bindPicoAppCalls,
	MCP_APP_MIME,
	savedAppResult,
	WEATHER_APP
} from '$lib/utils/pico-apps';
import { afterEach, describe, expect, it, vi } from 'vitest';

const daily: Tool = {
	_meta: { 'pico/approval': 'none', ui: { resourceUri: WEATHER_APP } },
	annotations: { readOnlyHint: true },
	inputSchema: { type: 'object' },
	name: 'get_weather_daily'
};
const current: Tool = { ...daily, name: 'get_weather' };
const scope = (): PicoAppScope => ({
	enabled: () => true,
	signal: new AbortController().signal,
	source: current.name,
	uri: WEATHER_APP
});

function mockConnection(target = daily, source = current) {
	const client = {
		callTool: vi.fn().mockResolvedValue({ content: [] }),
		readResource: vi.fn().mockResolvedValue({
			contents: [{ mimeType: MCP_APP_MIME, text: '<article>Weather</article>', uri: WEATHER_APP }]
		})
	};

	vi.spyOn(ToolsService, 'connectPico').mockResolvedValue({
		client,
		tools: [source, target]
	} as unknown as MCPConnection);
	vi.spyOn(MCPService, 'disconnect').mockResolvedValue();

	return client;
}
afterEach(() => vi.restoreAllMocks());

describe('Pico MCP Apps discovery and tools', () => {
	it('accepts the originating Pico resource and preserves model-only and app-only visibility', () => {
		expect(
			appMetadata({
				...daily,
				_meta: { ui: { resourceUri: 'ui://pico/future-view' } },
				name: 'future_search'
			}).app?.resourceUri
		).toBe('ui://pico/future-view');
		expect(
			appMetadata({ ...daily, _meta: { ui: { resourceUri: 'ui://pico@elsewhere/view' } } }).app
		).toBeUndefined();
		expect(appMetadata(daily).app).toEqual({
			callable: true,
			resourceUri: WEATHER_APP,
			serverLabel: 'pico'
		});
		expect(appMetadata({ ...daily, name: 'mcp__elsewhere__get_weather' })).toEqual({});
		expect(
			appMetadata({ ...daily, _meta: { ui: { resourceUri: WEATHER_APP, visibility: ['model'] } } })
				.app?.callable
		).toBe(false);
		expect(
			appMetadata({ ...daily, _meta: { ui: { resourceUri: WEATHER_APP, visibility: ['app'] } } })
				.modelVisible
		).toBe(false);
	});

	it('reads the advertised document and restores its saved result without a tool call', async () => {
		const client = mockConnection();

		expect(await readPicoApp(scope())).toContain('Weather');
		const result = savedAppResult({
			arguments: '{"location":"Paris"}',
			output: '{"temperature":12}'
		} as ResponsesMcpCallItem);

		expect(result).toMatchObject({
			args: { location: 'Paris' },
			result: { structuredContent: { temperature: 12 } }
		});
		expect(client.callTool).not.toHaveBeenCalled();
	});

	it('runs an enabled, app-visible, approval-free forecast on the authenticated connection', async () => {
		const client = mockConnection();
		const context = scope();

		await callPicoAppTool(context, daily.name, { location: 'Paris' });
		expect(client.callTool).toHaveBeenCalledWith(
			{ arguments: { location: 'Paris' }, name: daily.name },
			undefined,
			{ signal: context.signal }
		);
	});

	it.each([
		{ annotations: {} },
		{ _meta: { 'pico/approval': 'always', ui: { resourceUri: WEATHER_APP } } },
		{ _meta: { 'pico/approval': 'none', ui: { resourceUri: WEATHER_APP, visibility: ['model'] } } },
		{ _meta: { 'pico/approval': 'none', ui: { resourceUri: 'ui://pico/documents' } } }
	])('refuses a changed server policy before calling the tool', async (override) => {
		const client = mockConnection({ ...daily, ...override });

		await expect(callPicoAppTool(scope(), daily.name, {})).rejects.toThrow();
		expect(client.callTool).not.toHaveBeenCalled();
	});
	it('refuses a disabled tool or an expired account or conversation', async () => {
		const client = mockConnection();

		await expect(
			callPicoAppTool({ ...scope(), enabled: (name) => name !== daily.name }, daily.name, {})
		).rejects.toThrow();
		const controller = new AbortController();

		controller.abort();
		await expect(readPicoApp({ ...scope(), signal: controller.signal })).rejects.toThrow();
		expect(client.callTool).not.toHaveBeenCalled();
		expect(client.readResource).not.toHaveBeenCalled();
	});
});

describe('Pico-owned connector views', () => {
	const serverID = 'ABCDEF12-1234-4567-ABCD-123456789012';
	const binding = { integrationID: 'dbngin', serverID, toolName: 'list_servers' };
	const uri = 'ui://pico/dbngin';
	const name = 'mcp__my__local_databases__list_servers';

	function connector(meta: unknown = binding, resourceUri = uri, visibility = ['model']): Tool {
		return {
			_meta: { 'pico/connectorApp': meta, ui: { resourceUri, visibility } },
			inputSchema: { type: 'object' },
			name
		};
	}

	it.each([
		['dbngin', 'list_servers', 'dbngin'],
		['xcode', 'GetBuildLog', 'xcode'],
		['pico-sandbox', 'list_checkpoints', 'sandbox']
	])(
		'recognizes a renamed %s connector without permitting app-initiated calls',
		(integrationID, toolName, slug) => {
			const resourceUri = 'ui://pico/' + slug;
			const tool = {
				...connector({ integrationID, serverID, toolName }, resourceUri),
				name: 'mcp__renamed__' + toolName
			};

			expect(appMetadata(tool).app).toEqual({
				callable: false,
				connectorKey: [integrationID, serverID.toLowerCase(), toolName].join(':'),
				resourceUri,
				serverLabel: 'pico'
			});
		}
	);

	it('requires a Pico-issued connector, listing tool and model-only view to agree', () => {
		for (const tool of [
			{ ...connector(), name: 'list_servers' },
			{ ...connector(), name: 'mcp__dbngin__get_server' },
			{
				...connector({ ...binding, toolName: 'delete_server' }),
				name: 'mcp__dbngin__delete_server'
			},
			{ ...connector(), _meta: { ui: { resourceUri: uri, visibility: ['model'] } } },
			connector({ ...binding, serverID: 'wrong' }),
			connector({ ...binding, integrationID: 'xcode' }),
			connector(binding, WEATHER_APP),
			connector(binding, uri, ['model', 'app'])
		])
			expect(appMetadata(tool).app).toBeUndefined();
	});

	it('rejects a replacement server even when the tool name and URI are reused', async () => {
		const client = mockConnection(
			connector({ ...binding, serverID: '11111111-1234-4567-ABCD-123456789012' })
		);
		const context = {
			...scope(),
			connectorKey: appMetadata(connector()).app?.connectorKey,
			source: name,
			uri
		};

		await expect(readPicoApp(context)).rejects.toThrow('unavailable');
		expect(() => callPicoAppTool(context, name, {})).toThrow('Tool unavailable for this app');
		expect(client.readResource).not.toHaveBeenCalled();
		expect(client.callTool).not.toHaveBeenCalled();
	});

	const browser = (id = serverID, approval = 'none', readOnly = true): Tool => ({
		_meta: {
			'pico/approval': approval,
			'pico/connectorApp': { ...binding, serverID: id, toolName: 'browse_postgres' },
			ui: { resourceUri: uri, visibility: ['model', 'app'] }
		},
		annotations: { readOnlyHint: readOnly },
		inputSchema: { type: 'object' },
		name: 'mcp__my__local_databases__browse_postgres'
	});
	const dbScope = () => ({
		...scope(),
		connectorKey: appMetadata(connector()).app?.connectorKey,
		source: name,
		uri
	});

	it('permits only bounded reads on the same DBngin connector', async () => {
		const target = browser();
		const client = mockConnection(target, connector());
		const context = dbScope();
		const args = { database: 'sales', offset: 25, schema: 'public', server: 'db', table: 'orders' };

		await callPicoAppTool(context, target.name, args);
		expect(client.callTool).toHaveBeenCalledExactlyOnceWith(
			{ arguments: args, name: target.name },
			undefined,
			{ signal: context.signal }
		);
		for (const extra of [
			{ sql: 'select 1' },
			{ host: 'localhost' },
			{ offset: -1 },
			{ offset: 100001 },
			{ schema: '' }
		])
			expect(() => callPicoAppTool(context, target.name, { ...args, ...extra })).toThrow();
		expect(() => callPicoAppTool(context, 'mcp__other__browse_postgres', args)).toThrow();
		expect(() =>
			callPicoAppTool(context, 'mcp__my__local_databases__delete_server', args)
		).toThrow();
		expect(client.callTool).toHaveBeenCalledTimes(1);
	});

	it.each([
		browser('11111111-1234-4567-ABCD-123456789012'),
		browser(serverID, 'required'),
		browser(serverID, 'none', false)
	])('checks the current identity, approval and read-only status on each page', async (target) => {
		const client = mockConnection(target, connector());

		await expect(callPicoAppTool(dbScope(), target.name, { server: 'db' })).rejects.toThrow();
		expect(client.callTool).not.toHaveBeenCalled();
	});

	it('ignores stream-provided connector identity and requires a local allowed tool', () => {
		const receive = vi.fn();
		const catalog = [{ ...appMetadata(connector()), approvalRequired: true, name }];
		const call = {
			arguments: '{}',
			id: 'call',
			name,
			output: '[]',
			pico_connector_app: 'forged',
			server_label: 'pico',
			type: 'mcp_call'
		} as const;
		const local = {
			allowed_tools: [name],
			server_label: 'pico',
			server_url: 'http://localhost/mcp',
			type: 'mcp'
		};

		bindPicoAppCalls([local], 'caller', receive, catalog)([call]);
		expect(receive.mock.lastCall?.[0][0].pico_connector_app).toBe(catalog[0].app?.connectorKey);
		for (const entry of [
			{ ...local, allowed_tools: [] },
			{ ...local, server_url: 'https://elsewhere.example/mcp' }
		]) {
			bindPicoAppCalls([entry], 'caller', receive, catalog)([call]);
			expect(receive.mock.lastCall?.[0][0]).not.toHaveProperty('pico_connector_app');
		}
	});
});

describe('saved MCP app identities', () => {
	it('binds history to the caller that sent the request, and strips a forged or external binding', () => {
		const saved = {
			arguments: '{}',
			id: 'id',
			name: 'get_weather',
			output: '{}',
			pico_app_scope: 'forged',
			server_label: 'pico',
			type: 'mcp_call'
		} as const;
		const receive = vi.fn();
		const local = { server_label: 'pico', server_url: 'http://localhost/mcp', type: 'mcp' };
		const remote = { ...local, server_url: 'https://other.example/mcp' };

		bindPicoAppCalls([local], 'account-a', receive)([saved]);
		bindPicoAppCalls([local], 'account-b', receive)([saved]);
		expect(receive.mock.calls[0][0][0].pico_app_scope).toBe('account-a');
		expect(receive.mock.calls[1][0][0].pico_app_scope).toBe('account-b');
		for (const entries of [[remote], [local, remote], []]) {
			bindPicoAppCalls(entries, 'account-b', receive)([saved]);
			expect(receive.mock.lastCall?.[0][0]).not.toHaveProperty('pico_app_scope');
		}
	});
});

describe('external links from MCP apps', () => {
	const maps = 'ui://pico/maps';
	const place = 'https://maps.apple.com/place?coordinate=37.77,-122.42&name=Mission+Park';
	const route =
		'https://maps.apple.com/directions?source=Union+Square&destination=Ferry+Building&mode=walking';

	it.each([place, route])('allows actionable Apple Maps place and directions links', (url) => {
		expect(appLink(maps, url)).toBe(url);
		expect(appLink(WEATHER_APP, url)).toBeUndefined();
		expect(appLink('ui://pico/calendar', url)).toBeUndefined();
	});
	it('opens only matching HTTP(S) results without credentials from Web Search', () => {
		const app = 'ui://pico/web-search';
		const source = 'https://source.example/story#part';
		const http = 'http://archive.example/';

		for (const url of [source, http]) {
			expect(appLink(app, url, new Set([url]))).toBe(url);
			expect(appLink(app, url, new Set())).toBeUndefined();
			expect(appLink('ui://pico/files', url, new Set([url]))).toBeUndefined();
		}
		for (const url of [
			'https://user:secret@source.example/story',
			'file:///document',
			'javascript:alert(1)',
			'//source.example/story',
			'/story'
		]) {
			expect(appLink(app, url, new Set([url]))).toBeUndefined();
		}
	});
	it('keeps Weather attribution links available only to Weather', () => {
		const credit = 'https://weatherkit.apple.com/legal-attribution.html';

		expect(appLink(WEATHER_APP, credit)).toBe(credit);
		expect(appLink(maps, credit)).toBeUndefined();
	});
	it.each([
		place.replace('https:', 'http:'),
		place.replace('maps.apple.com', 'maps.apple.com.example.org'),
		place.replace('maps.apple.com', 'name@maps.apple.com'),
		place.replace('maps.apple.com', 'maps.apple.com:8443'),
		place.replace('/place?', '/another-path?'),
		place + '#fragment',
		place + '&unexpected=value',
		place + '&coordinate=1,2',
		place.replace('37.77', '500'),
		route.replace('walking', 'invalid'),
		route.replace('Ferry+Building', '')
	])('rejects destinations outside the map link contract', (url) => {
		expect(appLink(maps, url)).toBeUndefined();
	});
});
