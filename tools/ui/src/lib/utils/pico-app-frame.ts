import {
	DBNGIN_APP,
	isRecord,
	savedAppResult,
	validBrowseArguments,
	WEATHER_APP
} from './pico-apps';
import type { PicoToolInfo, ResponsesMcpCallItem } from '$lib/types/pico-tools';

const policy =
	"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'";
const MAPS_APP = 'ui://pico/maps';
const WEB_SEARCH_APP = 'ui://pico/web-search';
const weatherLinks = new Set([
	'https://weatherkit.apple.com/legal-attribution.html',
	'https://open-meteo.com/'
]);

function webSourceUrl(value: unknown): string | undefined {
	if (typeof value !== 'string') return;

	try {
		const url = new URL(value);

		if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password)
			return url.href;
	} catch {
		// A malformed result is still displayed as text.
	}
}

// A view may open only the external destinations used by its own UI.
export function appLink(
	resourceUri: string | undefined,
	value: unknown,
	searchLinks?: ReadonlySet<string>
): string | undefined {
	if (typeof value !== 'string') return;

	if (resourceUri === WEATHER_APP) return weatherLinks.has(value) ? value : undefined;

	if (resourceUri === WEB_SEARCH_APP) {
		const url = webSourceUrl(value);

		return url && searchLinks?.has(url) ? url : undefined;
	}

	if (resourceUri !== MAPS_APP) return;

	let url: URL;

	try {
		url = new URL(value);
	} catch {
		return;
	}

	if (url.origin !== 'https://maps.apple.com' || url.username || url.password || url.hash) return;

	const query = url.searchParams;
	const place = url.pathname === '/place';
	const directions = url.pathname === '/directions';

	if (!place && !directions) return;

	const fields = place ? ['coordinate', 'name'] : ['source', 'destination', 'mode'];

	for (const key of query.keys()) {
		if (!fields.includes(key) || query.getAll(key).length !== 1) return;
	}

	if (place) {
		const coordinates = query.get('coordinate')?.split(',');

		if (!coordinates || coordinates.length !== 2 || coordinates.some((part) => !part.trim()))
			return;

		const [latitude, longitude] = coordinates.map(Number);

		if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) return;
	} else {
		if (!query.get('source')?.trim() || !query.get('destination')?.trim()) return;

		const mode = query.get('mode');

		if (mode !== null && !['driving', 'walking', 'transit'].includes(mode)) return;
	}

	return url.href;
}

export type AppDisplayMode = 'inline' | 'fullscreen';

export interface AppDisplayContext {
	displayMode: AppDisplayMode;
	availableDisplayModes: AppDisplayMode[];
}

interface AppFrameOptions {
	browseTool?: string;
	display?: {
		context: () => AppDisplayContext;
		request: (mode: AppDisplayMode) => AppDisplayMode;
	};
	call: ResponsesMcpCallItem;
	tool: PicoToolInfo;
	html: string;
	signal: AbortSignal;
	enabled: () => boolean;
	invoke: (name: string, args: Record<string, unknown>) => Promise<unknown>;
	failed: () => void;
}

/** One opaque-origin document, one completed tool call and one bridge lifetime. */
export function mountPicoApp(host: HTMLElement, options: AppFrameOptions) {
	const { call, html, signal, tool } = options;
	const resourceUri = tool.app?.resourceUri;
	const saved = savedAppResult(call);
	const searchLinks = new Set<string>();
	const results = saved.result.structuredContent?.results;

	if (
		resourceUri === WEB_SEARCH_APP &&
		tool.name === 'search_web' &&
		call.name === tool.name &&
		Array.isArray(results)
	) {
		for (const result of results) {
			const url = isRecord(result) && webSourceUrl(result.url);

			if (url) searchLinks.add(url);
		}
	}

	const browser = resourceUri === DBNGIN_APP ? options.browseTool : undefined;
	const servers = new Set<string>();

	if (browser) {
		const result = saved.result.structuredContent;

		if (
			call.name === browser &&
			typeof result?.server === 'string' &&
			result.server === saved.args.server
		) {
			servers.add(result.server);
		} else {
			for (const server of Array.isArray(result?.servers) ? result.servers : [result]) {
				if (
					isRecord(server) &&
					server.group === 'services' &&
					server.status === 'started' &&
					server.type === 'PostgreSQL' &&
					typeof server.id === 'string'
				)
					servers.add(server.id);
			}
		}
	}

	const hostCapabilities = {
		...(resourceUri === WEATHER_APP || resourceUri === MAPS_APP || searchLinks.size > 0
			? { openLinks: {} }
			: {}),
		...(resourceUri === WEATHER_APP || browser ? { serverTools: {} } : {})
	};
	const frame = document.createElement('iframe');

	frame.setAttribute('sandbox', 'allow-scripts');
	frame.setAttribute(
		'allow',
		"camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
	);
	frame.referrerPolicy = 'no-referrer';
	frame.title = tool.title || call.name;
	frame.style.cssText = 'width:100%;height:240px;border:0';
	frame.hidden = true;
	// Install the host policy before the resource can load scripts or issue requests.
	frame.srcdoc =
		'<!doctype html><meta http-equiv="Content-Security-Policy" content="' +
		policy +
		'"><meta name="referrer" content="no-referrer">' +
		html;
	const listeners = new AbortController();

	let phase: 'starting' | 'initializing' | 'ready' = 'starting';
	let loads = 0;
	let pendingTool = false;

	const timer = window.setTimeout(fail, 10000);

	function dispose() {
		window.clearTimeout(timer);
		listeners.abort();
		frame.remove();
	}

	function fail() {
		dispose();
		options.failed();
	}

	function current() {
		return !signal.aborted && !listeners.signal.aborted && options.enabled();
	}

	function send(message: Record<string, unknown>) {
		if (current()) frame.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*');
	}

	function activated() {
		return document.activeElement === frame && navigator.userActivation?.isActive === true;
	}

	async function receive(event: MessageEvent) {
		const message: unknown = event.data;

		if (
			event.source !== frame.contentWindow ||
			event.origin !== 'null' ||
			!current() ||
			!isRecord(message) ||
			message.jsonrpc !== '2.0' ||
			typeof message.method !== 'string'
		)
			return;

		const { id, method } = message;
		const params = isRecord(message.params) ? message.params : {};

		if (id === undefined) {
			if (method === 'ui/notifications/initialized' && phase === 'initializing') {
				phase = 'ready';
				clearTimeout(timer);
				frame.hidden = false;
				frame.style.display = 'block';
				send({ method: 'ui/notifications/tool-input', params: { arguments: saved.args } });
				send({ method: 'ui/notifications/tool-result', params: saved.result });
			}

			if (
				phase === 'ready' &&
				method === 'ui/notifications/size-changed' &&
				typeof params.height === 'number' &&
				Number.isFinite(params.height)
			) {
				frame.style.height = Math.min(720, Math.max(80, Math.ceil(params.height))) + 'px';
			}

			return;
		}

		if (typeof id !== 'number' && typeof id !== 'string') return;

		const error = (code: number, message: string) => send({ error: { code, message }, id });

		if (method === 'ui/initialize' && phase === 'starting') {
			phase = 'initializing';
			send({
				id,
				result: {
					hostCapabilities,
					hostContext: {
						...(options.display?.context() ?? {
							availableDisplayModes: ['inline'],
							displayMode: 'inline'
						}),
						locale: navigator.language,
						theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
						toolInfo: {
							id: call.id,
							tool: {
								inputSchema: tool.inputSchema ?? { type: 'object' },
								name: tool.name,
								...(browser ? { _meta: { 'pico/browseTool': browser } } : {})
							}
						}
					},
					hostInfo: { name: 'Pico WebUI', version: '1.0' },
					protocolVersion: '2026-01-26'
				}
			});

			return;
		}

		if (phase !== 'ready') return error(-32600, 'App is not ready');

		if (method === 'ping') return send({ id, result: {} });

		if (method === 'ui/request-display-mode' && options.display) {
			const { mode } = params;

			if (mode !== 'inline' && mode !== 'fullscreen') return error(-32602, 'Invalid display mode');

			// Escape does not grant transient activation. A focused app can always dismiss itself.
			if (document.activeElement !== frame || (mode === 'fullscreen' && !activated()))
				return error(-32000, 'Select the calendar to change its display mode');

			return send({ id, result: { mode: options.display.request(mode) } });
		}

		if (method === 'ui/open-link' && hostCapabilities.openLinks) {
			const url = appLink(resourceUri, params.url, searchLinks);

			if (!url || !activated()) return error(-32000, 'Link is unavailable');

			window.open(url, '_blank', 'noopener,noreferrer');

			return send({ id, result: {} });
		}

		if (method !== 'tools/call' || !hostCapabilities.serverTools)
			return error(-32601, 'Unsupported app method');

		if (!activated() || pendingTool) return error(-32000, 'Select an item to request it');

		if (typeof params.name !== 'string' || !isRecord(params.arguments ?? {}))
			return error(-32602, 'Invalid tool arguments');

		if (
			browser &&
			(params.name !== browser ||
				!isRecord(params.arguments) ||
				!validBrowseArguments(params.arguments) ||
				typeof params.arguments.server !== 'string' ||
				!servers.has(params.arguments.server))
		)
			return error(-32602, 'Invalid database request');

		pendingTool = true;
		try {
			const result = await options.invoke(
				params.name,
				(params.arguments ?? {}) as Record<string, unknown>
			);

			send({ id, result });
		} catch {
			error(-32000, 'Tool unavailable in this chat');
		} finally {
			pendingTool = false;
		}
	}

	if (signal.aborted) return dispose();

	signal.addEventListener('abort', dispose, { once: true, signal: listeners.signal });
	frame.addEventListener(
		'load',
		() => {
			if (++loads > 1) fail();
		},
		{ signal: listeners.signal }
	);
	window.addEventListener('message', receive, { signal: listeners.signal });
	host.append(frame);

	return (context: AppDisplayContext) => {
		if (phase === 'ready')
			send({ method: 'ui/notifications/host-context-changed', params: context });
	};
}
