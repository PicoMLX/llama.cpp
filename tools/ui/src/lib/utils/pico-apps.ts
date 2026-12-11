import { isPicoMcpUrl } from './pico-tools';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { PICO_MCP } from '$lib/constants/mcp.constants';
import type { PicoToolInfo, ResponsesMcpCallItem, ResponsesMcpItem } from '$lib/types/pico-tools';

export const MCP_APP_MIME = 'text/html;profile=mcp-app';
export const DBNGIN_APP = 'ui://pico/dbngin';
export const WEATHER_APP = 'ui://pico/weather';

const forecasts = new Set([
	'get_weather',
	'get_weather_hourly',
	'get_weather_daily',
	'get_weather_minute'
]);

export function isForecastTool(name: string): boolean {
	return forecasts.has(name);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Pico serves these views from its own bundle. Connectors may be renamed by the administrator.
const connectorApps = new Map([
	[DBNGIN_APP, { id: 'dbngin', tools: ['list_servers', 'get_server', 'browse_postgres'] }],
	[
		'ui://pico/xcode',
		{
			id: 'xcode',
			tools: [
				'GetBuildLog',
				'BuildProject',
				'RunSomeTests',
				'RunAllTests',
				'XcodeRefreshCodeIssuesInFile'
			]
		}
	],
	['ui://pico/sandbox', { id: 'pico-sandbox', tools: ['list_files', 'find', 'list_checkpoints'] }]
]);

function connectorKey(tool: Tool, uri: string, visibility: unknown): string | undefined {
	const app = connectorApps.get(uri);
	const binding = tool._meta?.['pico/connectorApp'];

	if (!app || !isRecord(binding) || binding.integrationID !== app.id) return;

	const { serverID, toolName } = binding;
	const browser = uri === DBNGIN_APP && toolName === 'browse_postgres';

	if (
		!Array.isArray(visibility) ||
		visibility.length !== (browser ? 2 : 1) ||
		!visibility.includes('model') ||
		(browser && !visibility.includes('app')) ||
		typeof serverID !== 'string' ||
		!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(serverID) ||
		typeof toolName !== 'string' ||
		!app.tools.includes(toolName) ||
		!tool.name.endsWith('__' + toolName) ||
		!/^mcp__[\p{L}\p{M}\p{N}_]+$/u.test(tool.name.slice(0, -toolName.length - 2))
	)
		return;

	return [app.id, serverID.toLowerCase(), toolName].join(':');
}

export function appMetadata(tool: Tool): Pick<PicoToolInfo, 'app' | 'modelVisible'> {
	const ui = tool._meta?.ui;

	if (!isRecord(ui)) return {};

	const visibility = ui.visibility;
	const visibleTo = (audience: string) =>
		visibility === undefined || (Array.isArray(visibility) && visibility.includes(audience));
	const info: Pick<PicoToolInfo, 'app' | 'modelVisible'> = visibleTo('model')
		? {}
		: { modelVisible: false };
	const uri = ui.resourceUri;

	if (typeof uri !== 'string' || !/^ui:\/\/pico\/[a-zA-Z0-9_-]+$/.test(uri)) return info;

	const key = connectorKey(tool, uri, visibility);

	if (
		!key &&
		(tool.name.startsWith('mcp__') ||
			connectorApps.has(uri) ||
			tool._meta?.['pico/connectorApp'] !== undefined)
	)
		return info;

	info.app = {
		callable: visibleTo('app'),
		resourceUri: uri,
		serverLabel: PICO_MCP.SERVER_LABEL,
		...(key ? { connectorKey: key } : {})
	};

	return info;
}

// The namespace is administrator-configurable. Only the final tool component changes.
export function dbnginBrowser(source: string, connectorKey?: string) {
	const parts = connectorKey?.split(':');

	if (!parts || parts.length !== 3 || parts[0] !== 'dbngin') return;

	const [, id, tool] = parts;

	if (
		!['list_servers', 'get_server', 'browse_postgres'].includes(tool) ||
		!source.endsWith('__' + tool)
	)
		return;

	return {
		connectorKey: 'dbngin:' + id + ':browse_postgres',
		name: source.slice(0, -tool.length) + 'browse_postgres'
	};
}

export function validBrowseArguments(args: Record<string, unknown>) {
	const { database, offset, schema, server, table } = args;
	const field = (value: unknown) => typeof value === 'string' && value.length > 0;

	if (
		!field(server) ||
		Object.keys(args).some(
			(key) => !['server', 'database', 'schema', 'table', 'offset'].includes(key)
		)
	)
		return false;

	if (schema === undefined && table === undefined)
		return (database === undefined || field(database)) && offset === undefined;

	return (
		field(database) &&
		field(schema) &&
		field(table) &&
		(offset === undefined ||
			(typeof offset === 'number' && Number.isInteger(offset) && offset >= 0 && offset <= 100000))
	);
}

export function canCallFromView(
	sourceUri: string,
	tool: Tool | undefined,
	connectorKey?: string
): boolean {
	if (!tool) return false;

	if (sourceUri === WEATHER_APP) {
		if (!isForecastTool(tool.name)) return false;
	} else if (sourceUri !== DBNGIN_APP || !connectorKey) return false;

	const { app } = appMetadata(tool);

	return (
		app?.resourceUri === sourceUri &&
		app.connectorKey === connectorKey &&
		app.callable &&
		tool.annotations?.readOnlyHint === true &&
		tool._meta?.[PICO_MCP.APPROVAL_META_KEY] === PICO_MCP.APPROVAL_NONE
	);
}

export function savedAppResult(call: ResponsesMcpCallItem) {
	if (call.output == null || call.error != null || (call.status && call.status !== 'completed')) {
		throw new Error('No completed tool result');
	}

	const args: unknown = JSON.parse(call.arguments || '{}');

	if (!isRecord(args)) throw new Error('Invalid tool arguments');

	const content = [{ text: call.output, type: 'text' }];

	// Pico stores JSON tool results as text in the Responses transcript.
	let structuredContent: unknown;

	try {
		structuredContent = JSON.parse(call.output);
	} catch {
		/* Use text content. */
	}

	return {
		args,
		result: { content, ...(isRecord(structuredContent) ? { structuredContent } : {}) }
	};
}

/** Capture the server binding from the actual request before reading any streamed results. */
export function bindPicoAppCalls(
	tools: unknown,
	caller: string,
	receive: (items: ResponsesMcpItem[]) => void,
	catalog: readonly PicoToolInfo[] = []
) {
	const matching = Array.isArray(tools)
		? tools.filter(
				(tool: unknown) =>
					isRecord(tool) && tool.type === 'mcp' && tool.server_label === PICO_MCP.SERVER_LABEL
			)
		: [];
	const entry: unknown = matching.length === 1 ? matching[0] : null;
	const ownsCalls =
		isRecord(entry) && typeof entry.server_url === 'string' && isPicoMcpUrl(entry.server_url);
	const connectors = new Map<string, string>();

	if (ownsCalls && Array.isArray(entry.allowed_tools)) {
		const allowed = new Set(entry.allowed_tools);

		for (const tool of catalog) {
			if (tool.app?.connectorKey && allowed.has(tool.name)) {
				connectors.set(tool.name, tool.app.connectorKey);
			}
		}
	}

	return (items: ResponsesMcpItem[]) =>
		receive(
			items.map((item) => {
				if (item.type !== 'mcp_call') return item;

				const { pico_app_scope: _untrusted, pico_connector_app: _connector, ...call } = item;

				if (!ownsCalls || call.server_label !== PICO_MCP.SERVER_LABEL) return call;

				const key = connectors.get(call.name);

				return { ...call, pico_app_scope: caller, ...(key ? { pico_connector_app: key } : {}) };
			})
		);
}
