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

export function appMetadata(tool: Tool): Pick<PicoToolInfo, 'app' | 'modelVisible'> {
	const ui = tool._meta?.ui;

	if (!isRecord(ui)) return {};

	const visibility = ui.visibility;
	const visibleTo = (audience: string) =>
		visibility === undefined || (Array.isArray(visibility) && visibility.includes(audience));

	return {
		...(typeof ui.resourceUri === 'string' &&
		/^ui:\/\/pico\/[a-zA-Z0-9_-]+$/.test(ui.resourceUri) &&
		!tool.name.startsWith('mcp__')
			? {
					app: {
						callable: visibleTo('app'),
						resourceUri: ui.resourceUri,
						serverLabel: PICO_MCP.SERVER_LABEL
					}
				}
			: {}),
		...(!visibleTo('model') ? { modelVisible: false } : {})
	};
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
	receive: (items: ResponsesMcpItem[]) => void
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

	return (items: ResponsesMcpItem[]) =>
		receive(
			items.map((item) => {
				if (item.type !== 'mcp_call') return item;

				const { pico_app_scope: _untrusted, ...call } = item;

				return ownsCalls && call.server_label === PICO_MCP.SERVER_LABEL
					? { ...call, pico_app_scope: caller }
					: call;
			})
		);
}
