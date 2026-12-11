import { isPicoMcpUrl } from './pico-tools';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { PICO_MCP } from '$lib/constants/mcp.constants';
import type { PicoToolInfo, ResponsesMcpCallItem, ResponsesMcpItem } from '$lib/types/pico-tools';

export const MCP_APP_MIME = 'text/html;profile=mcp-app';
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
	['ui://pico/dbngin', { id: 'dbngin', tools: ['list_servers', 'get_server'] }],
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

	if (
		!Array.isArray(visibility) ||
		visibility.length !== 1 ||
		visibility[0] !== 'model' ||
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

export function canCallFromView(sourceUri: string, tool: Tool | undefined): boolean {
	if (!tool || !isForecastTool(tool.name) || sourceUri !== WEATHER_APP) return false;

	const { app } = appMetadata(tool);

	return (
		app?.resourceUri === sourceUri &&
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
