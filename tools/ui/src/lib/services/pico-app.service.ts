import { MCPService } from './mcp.service';
import { ToolsService } from './tools.service';
import type { ReadResourceResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { ResponsesMcpCallItem } from '$lib/types/pico-tools';
import {
	allowsAppAction,
	appActions,
	appMetadata,
	isRecord,
	MCP_APP_MIME
} from '$lib/utils/pico-apps';

export interface PicoAppScope {
	source: string;
	call?: ResponsesMcpCallItem;
	connectorKey?: string;
	uri: string;
	signal: AbortSignal;
	enabled: (name: string) => boolean;
}

function checkScope(scope: PicoAppScope, name: string) {
	if (scope.signal.aborted || !scope.enabled(scope.source) || !scope.enabled(name)) {
		throw new Error('Tool unavailable in this chat');
	}
}

async function withPicoApp<T>(
	scope: PicoAppScope,
	name: string,
	run: (
		connection: Awaited<ReturnType<typeof ToolsService.connectPico>>,
		source: Tool
	) => Promise<T>
): Promise<T> {
	checkScope(scope, name);
	const connection = await ToolsService.connectPico();

	try {
		checkScope(scope, name);
		const source = connection.tools.find((tool) => tool.name === scope.source);
		const app = source && appMetadata(source).app;

		if (!source || app?.resourceUri !== scope.uri || app.connectorKey !== scope.connectorKey)
			throw new Error('App is unavailable');

		const result = await run(connection, source);

		checkScope(scope, name);

		return result;
	} finally {
		await MCPService.disconnect(connection);
	}
}

export function readPicoApp(scope: PicoAppScope) {
	return withPicoApp(scope, scope.source, async ({ client, tools }, source) => {
		const resource: ReadResourceResult = await client.readResource(
			{ uri: scope.uri },
			{ signal: scope.signal }
		);
		const entry = resource.contents.find(
			(item) => item.uri === scope.uri && item.mimeType === MCP_APP_MIME
		);

		if (!entry) throw new Error('Missing app HTML');

		const html =
			'text' in entry
				? entry.text
				: new TextDecoder('utf-8', { fatal: true }).decode(
						Uint8Array.from(atob(entry.blob), (character) => character.charCodeAt(0))
					);

		if (!html.trim()) throw new Error('Empty app HTML');

		const policy = source._meta?.['pico/app'];

		return {
			actions: appActions(source, tools, scope.enabled, scope.call),
			html,
			links: isRecord(policy) ? policy.links : undefined
		};
	});
}

export function callPicoAppTool(scope: PicoAppScope, name: string, args: Record<string, unknown>) {
	return withPicoApp(scope, name, async ({ client, tools }, source) => {
		const actions = appActions(source, tools, scope.enabled, scope.call);

		if (!allowsAppAction(actions, name, args)) throw new Error('This app cannot call that tool');

		checkScope(scope, name);

		return client.callTool({ arguments: args, name }, undefined, { signal: scope.signal });
	});
}
