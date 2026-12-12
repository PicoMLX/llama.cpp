import { appLinks } from './pico-app-links';
import { allowsAppAction, type AppAction, isRecord, savedAppResult } from './pico-apps';
import type { PicoToolInfo, ResponsesMcpCallItem } from '$lib/types/pico-tools';

const policy =
	"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'";

export type AppDisplayMode = 'inline' | 'fullscreen';

export interface AppDisplayContext {
	displayMode: AppDisplayMode;
	availableDisplayModes: AppDisplayMode[];
}

interface AppFrameOptions {
	actions?: readonly AppAction[];
	links?: unknown;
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
	const saved = savedAppResult(call);
	const actions = options.actions ?? [];
	const links = appLinks(options.links, saved.result.structuredContent);
	const hostCapabilities = {
		...(links.canOpen ? { openLinks: {} } : {}),
		...(actions.length ? { serverTools: {} } : {})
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
								name: tool.name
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
				return error(-32000, 'Select the app to change its display mode');

			return send({ id, result: { mode: options.display.request(mode) } });
		}

		if (method === 'ui/open-link' && hostCapabilities.openLinks) {
			const url = links.resolve(params.url);

			if (!url || !activated()) return error(-32000, 'Link is unavailable');

			window.open(url, '_blank', 'noopener,noreferrer');

			return send({ id, result: {} });
		}

		if (method !== 'tools/call' || !hostCapabilities.serverTools)
			return error(-32601, 'Unsupported app method');

		if (!activated() || pendingTool) return error(-32000, 'Select an item to request it');

		const args = params.arguments === undefined ? {} : params.arguments;

		if (
			typeof params.name !== 'string' ||
			!isRecord(args) ||
			!allowsAppAction(actions, params.name, args)
		)
			return error(-32602, 'Invalid tool request');

		pendingTool = true;
		try {
			const result = await options.invoke(params.name, args);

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
