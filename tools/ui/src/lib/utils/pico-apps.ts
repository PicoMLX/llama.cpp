import { isPicoMcpUrl } from './pico-tools';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { PICO_MCP } from '$lib/constants/mcp.constants';
import type { PicoToolInfo, ResponsesMcpCallItem, ResponsesMcpItem } from '$lib/types/pico-tools';

export const MCP_APP_MIME = 'text/html;profile=mcp-app';

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// The authenticated Pico catalog issues connector identities. Labels and tool
// namespaces can change, and two configurations may share one UI resource.
function connectorKey(tool: Tool): string | undefined {
	const binding = tool._meta?.['pico/connectorApp'];

	if (!isRecord(binding)) return;

	const { integrationID, serverID, toolName } = binding;

	if (
		typeof integrationID !== 'string' ||
		!/^[a-zA-Z0-9_-]+$/.test(integrationID) ||
		typeof serverID !== 'string' ||
		!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(serverID) ||
		typeof toolName !== 'string' ||
		!/^[a-zA-Z0-9_.-]+$/.test(toolName) ||
		!tool.name.endsWith('__' + toolName) ||
		!/^mcp__[\p{L}\p{M}\p{N}_]+$/u.test(tool.name.slice(0, -toolName.length - 2))
	)
		return;

	return [integrationID, serverID.toLowerCase(), toolName].join(':');
}

export function appMetadata(tool: Tool): Pick<PicoToolInfo, 'app' | 'modelVisible'> {
	const ui = tool._meta?.ui;

	if (!isRecord(ui)) return {};

	const visibility = ui.visibility;

	if (
		visibility !== undefined &&
		(!Array.isArray(visibility) ||
			!visibility.length ||
			!visibility.every((item) => item === 'model' || item === 'app'))
	)
		return { modelVisible: false };

	const visibleTo = (audience: string) =>
		visibility === undefined || (Array.isArray(visibility) && visibility.includes(audience));
	const info: Pick<PicoToolInfo, 'app' | 'modelVisible'> = visibleTo('model')
		? {}
		: { modelVisible: false };
	const uri = ui.resourceUri;

	if (typeof uri !== 'string' || !/^ui:\/\/pico\/[a-zA-Z0-9_-]+$/.test(uri)) return info;

	const key = connectorKey(tool);

	if (!key && (tool.name.startsWith('mcp__') || tool._meta?.['pico/connectorApp'] !== undefined))
		return info;

	const policy = tool._meta?.['pico/app'];
	const width = isRecord(policy) ? policy.preferredWidth : undefined;
	const actions = isRecord(policy) ? policy.actions : undefined;

	info.app = {
		callable: visibleTo('app'),
		resourceUri: uri,
		serverLabel: PICO_MCP.SERVER_LABEL,
		...(key ? { connectorKey: key } : {}),
		...(Array.isArray(actions) && actions.every((name) => typeof name === 'string')
			? { actions: [...actions] }
			: {}),
		...(typeof width === 'number' && Number.isSafeInteger(width) && width > 0 && width <= 8192
			? { preferredWidth: width }
			: {})
	};

	return info;
}

export interface AppAction {
	name: string;
	binding?: { argument: string; values: ReadonlySet<string> };
}

export function allowsAppAction(
	actions: readonly AppAction[],
	name: string,
	args: Record<string, unknown>
) {
	const action = actions.find((candidate) => candidate.name === name);

	if (!action) return false;

	if (!action.binding) return true;

	const value = args[action.binding.argument];

	return typeof value === 'string' && action.binding.values.has(value);
}

// A view can narrow a delegated action to IDs that appeared on this card.
// The selector comes only from tools/list. Saved data cannot introduce actions.
function resultBinding(rule: unknown, call?: ResponsesMcpCallItem): AppAction['binding'] {
	if (!call || !isRecord(rule)) return;

	const { argument, collection, field, matchInput, where } = rule;

	if (
		typeof argument !== 'string' ||
		!argument ||
		typeof field !== 'string' ||
		!field ||
		(collection !== undefined && typeof collection !== 'string') ||
		(where !== undefined && !isRecord(where)) ||
		(matchInput !== undefined && typeof matchInput !== 'boolean')
	)
		return;

	const { args, result } = savedAppResult(call);
	const data = result.structuredContent;

	if (!data) return;

	const entries = collection === undefined ? [data] : data[collection];

	if (!Array.isArray(entries)) return;

	const values = new Set<string>();

	for (const entry of entries) {
		if (!isRecord(entry) || !Object.hasOwn(entry, field)) continue;

		const value = entry[field];

		if (typeof value !== 'string' || !value || (matchInput && value !== args[argument])) continue;

		if (
			where &&
			!Object.entries(where).every(
				([key, expected]) => Object.hasOwn(entry, key) && entry[key] === expected
			)
		)
			continue;

		values.add(value);
	}

	if (values.size) return { argument, values };
}

// Use the same eligible targets for the frame's reconnect key and each fresh connection.
export function listedAppMetadata(source: Tool, tools: readonly Tool[]) {
	const metadata = appMetadata(source);
	const origin = metadata.app;

	if (!origin?.actions?.length) return metadata;

	const names = new Set(origin.actions);
	const actions: string[] = [];

	for (const target of tools) {
		if (
			!names.has(target.name) ||
			target.annotations?.readOnlyHint !== true ||
			target._meta?.[PICO_MCP.APPROVAL_META_KEY] !== PICO_MCP.APPROVAL_NONE
		)
			continue;

		const app = appMetadata(target).app;

		if (
			!app?.callable ||
			app.resourceUri !== origin.resourceUri ||
			connectionOf(app.connectorKey) !== connectionOf(origin.connectorKey)
		)
			continue;

		actions.push(target.name);
	}

	origin.actions = actions.sort();

	return metadata;
}

export function appActions(
	source: Tool,
	tools: readonly Tool[],
	enabled: (name: string) => boolean,
	call?: ResponsesMcpCallItem
): AppAction[] {
	const policy = source._meta?.['pico/app'];
	const actions = listedAppMetadata(source, tools).app?.actions;

	if (!actions?.length || !isRecord(policy)) return [];

	const binding = resultBinding(policy.binding, call);

	if (policy.binding !== undefined && !binding) return [];

	return actions.filter(enabled).map((name) => ({ binding, name }));
}

function connectionOf(key?: string) {
	return key?.slice(0, key.lastIndexOf(':'));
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

/** Only a unique, same-origin Pico entry can identify the local server in a response. */
export function picoRequestTool(tools: unknown) {
	const matching = Array.isArray(tools)
		? tools.filter(
				(tool: unknown) =>
					isRecord(tool) && tool.type === 'mcp' && tool.server_label === PICO_MCP.SERVER_LABEL
			)
		: [];
	const entry: unknown = matching.length === 1 ? matching[0] : null;

	return isRecord(entry) && typeof entry.server_url === 'string' && isPicoMcpUrl(entry.server_url)
		? entry
		: undefined;
}

/** Capture the server binding from the actual request before reading any streamed results. */
export function bindPicoAppCalls(
	tools: unknown,
	caller: string,
	receive: (items: ResponsesMcpItem[]) => void,
	catalog: readonly PicoToolInfo[] = []
) {
	const entry = picoRequestTool(tools);
	const connectors = new Map<string, string>();

	if (entry && Array.isArray(entry.allowed_tools)) {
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

				if (!entry || call.server_label !== PICO_MCP.SERVER_LABEL) return call;

				const key = connectors.get(call.name);

				return { ...call, pico_app_scope: caller, ...(key ? { pico_connector_app: key } : {}) };
			})
		);
}
