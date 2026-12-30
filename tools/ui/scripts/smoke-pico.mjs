import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const uiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const webRoot = resolve(process.env.PICO_WEB_ROOT ?? resolve(uiDir, 'dist'));
const originalFixture = await readFile(
	resolve(uiDir, 'tests/unit/fixtures/open-responses/pico-completed-response.sse'),
	'utf8'
);
const cardKinds = (process.env.PICO_SMOKE_CARDS ?? '').split(',').filter(Boolean);
const cardSources = {
	'html-preview':
		'<section style="padding:20px"><h2>Packaged HTML</h2><p>Local static preview</p></section>',
	'json-render': JSON.stringify({
		elements: {
			card: { children: ['next'], props: { title: 'Packaged JSON Render' }, type: 'Card' },
			next: {
				on: {
					press: { action: 'sendMessage', params: { message: 'Review the packaged summary' } }
				},
				props: { label: 'Review summary' },
				type: 'Button'
			}
		},
		root: 'card'
	}),
	openui:
		'root = Stack([TextContent("Packaged OpenUI"), Button("Continue packaging", @ToAssistant("Continue packaging", {viewId: "packaging-smoke"}), "primary")])',
	'vega-lite': JSON.stringify({
		data: {
			values: [
				{ category: 'A', value: 2 },
				{ category: 'B', value: 5 }
			]
		},
		encoding: {
			x: { field: 'category', type: 'nominal' },
			y: { field: 'value', type: 'quantitative' }
		},
		mark: 'bar',
		title: 'Packaged chart'
	})
};
const diagramSources =
	process.env.PICO_SMOKE_DIAGRAMS === '1'
		? JSON.parse(
				await readFile(
					resolve(uiDir, 'tests/fixtures/pico-cards/pele-native-examples.json'),
					'utf8'
				)
			)
				.filter(({ family }) => ['usecase', 'agentflow'].includes(family))
				.filter(
					(value, index, all) =>
						all.findIndex((candidate) => candidate.family === value.family) === index
				)
				.map(({ source }) => source)
		: [];
const reply =
	"Because they don't have the guts!" +
	cardKinds
		.map((kind) => {
			assert.ok(cardSources[kind], `Unknown card ${kind}`);

			return `\n\n\`\`\`${kind}\n${cardSources[kind]}\n\`\`\``;
		})
		.join('') +
	diagramSources.map((source) => `\n\n\`\`\`mermaid\n${source}\n\`\`\``).join('');
const fixture = originalFixture.replaceAll(
	"Because they don't have the guts!",
	JSON.stringify(reply).slice(1, -1)
);
const lanHTTP = process.env.PICO_SMOKE_LAN === '1';
const token = 'pico-packaging-smoke';
const requests = [];
const pageErrors = [];
const missingAssets = [];
const statuses = new Map([
	['smoke/test-4bit', 'loaded'],
	['smoke/second-4bit', 'unloaded']
]);
const setupTicket = '03b9cfbf-36bb-40a9-a61c-fd28705528ef';
const modelSettingsURL = 'picoaiserver://settings/models';

let mode = 'model';
let dashboardAccess = 'full';
let downloadRows = [];
// the account in the chat context has not seen the recording notice yet
let noticeAcknowledged = true;
let searchSource;

function props(model = statuses.keys().next().value ?? '') {
	return {
		bos_token: '',
		build_info: 'Pico packaging smoke',
		chat_template: '{% for message in messages %}{{ message.content }}{% endfor %}',
		default_generation_settings: {
			id: 0,
			id_task: -1,
			is_processing: false,
			n_ctx: 4096,
			params: { n_predict: -1, samplers: ['temperature'], temperature: 0.8 },
			speculative: false
		},
		eos_token: '',
		modalities: { audio: false, vision: false },
		model_alias: model,
		model_path: model,
		...(searchSource && {
			pico_extensions: {
				search: {
					default_depth: 'auto',
					depths: ['auto', 'quick', 'thorough'],
					sources: ['documents', 'web'],
					version: 1
				}
			}
		}),
		role: mode,
		server_name: 'Pico packaging smoke',
		total_slots: 1
	};
}

const mime = {
	'.css': 'text/css',
	'.html': 'text/html',
	'.ico': 'image/x-icon',
	'.js': 'application/javascript',
	'.json': 'application/json',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2'
};
const server = http.createServer(async (request, response) => {
	const url = new URL(request.url, 'http://localhost');

	let body = '';

	for await (const chunk of request) body += chunk;
	const record = {
		auth: request.headers.authorization,
		body: body ? JSON.parse(body) : null,
		method: request.method,
		path: url.pathname,
		savedKey: request.headers['x-api-key'],
		setupTicket: request.headers['x-pico-setup-ticket']
	};

	requests.push(record);
	const json = (data, status = 200) => {
		response.writeHead(status, { 'Content-Type': 'application/json' });
		response.end(JSON.stringify(data));
	};

	if (url.pathname === '/props') {
		if (record.auth !== `Bearer ${token}`) return json({ error: 'Invalid API key' }, 401);

		return json(props(url.searchParams.get('model') ?? undefined));
	}

	if (url.pathname === '/api/download-status') {
		if (record.auth !== `Bearer ${token}`) return json({ error: 'Invalid API key' }, 401);

		return json({
			can_open_settings: !lanHTTP,
			has_chat_model: statuses.size > 0,
			models: downloadRows,
			open_settings_url: lanHTTP ? null : modelSettingsURL
		});
	}

	if (url.pathname === '/api/dashboard/access' || url.pathname === '/api/dashboard/snapshot') {
		if (record.auth !== `Bearer ${token}`) return json({ error: 'Invalid API key' }, 401);

		if (!dashboardAccess) return json({ error: 'Dashboard unavailable' }, 403);

		const headers = { 'X-Pico-Dashboard-Access': dashboardAccess };

		if (url.pathname === '/api/dashboard/access') {
			response.writeHead(204, headers);

			return response.end();
		}

		response.writeHead(200, { ...headers, 'Content-Type': 'application/json' });

		return response.end('{}');
	}

	if (url.pathname === '/dashboard/') {
		if (url.search !== '?embedded=1') return json({ error: 'Expected embedded dashboard' }, 400);

		response.writeHead(200, { 'Content-Type': 'text/html', 'X-Frame-Options': 'SAMEORIGIN' });

		return response.end(`<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <title>Dashboard fixture</title>
  <h1>Dashboard fixture</h1>
  <p role="status">Waiting for access</p>
  <script>
    addEventListener('message', async (event) => {
      if (event.origin !== location.origin || event.source !== parent ||
          event.data?.type !== 'pico:dashboard-connect') return;
      const response = await fetch('/api/dashboard/snapshot', {
        headers: { Authorization: 'Bearer ' + event.data.token }
      });
      document.querySelector('[role="status"]').textContent =
        response.headers.get('X-Pico-Dashboard-Access') ?? 'Dashboard unavailable';
    });
  </script>
</html>`);
	}

	if (url.pathname === '/api/setup-sign-in') {
		if (record.method !== 'POST' || lanHTTP || record.setupTicket !== setupTicket) {
			return json({ error: 'Invalid setup ticket' }, 403);
		}

		const hasValidKey = record.savedKey === token;

		response.writeHead(hasValidKey ? 204 : 200, {
			'Cache-Control': 'no-store',
			'Content-Type': 'text/plain; charset=utf-8'
		});

		return response.end(hasValidKey ? undefined : token);
	}

	if (url.pathname === '/v1/models') {
		const data = [...statuses].map(([id, status]) => ({
			created: 0,
			id,
			object: 'model',
			owned_by: 'Pico AI Server',
			status: { value: status }
		}));

		return json({ data, models: data.map(({ id }) => ({ model: id, name: id })), object: 'list' });
	}

	if (url.pathname === '/models/load' || url.pathname === '/models/unload') {
		assert.equal(record.auth, `Bearer ${token}`);
		const status = url.pathname.endsWith('/load') ? 'loaded' : 'unloaded';

		statuses.set(record.body.model, status);

		return json({ model: record.body.model, status: { value: status } });
	}

	if (url.pathname === '/v1/pico/recording_notice') {
		assert.equal(record.auth, `Bearer ${token}`);

		if (request.method === 'POST') {
			assert.deepEqual(record.body, { version: 1 });
			noticeAcknowledged = true;
			response.writeHead(204);

			return response.end();
		}

		return json({
			acknowledged: noticeAcknowledged,
			identity_days: 7,
			log_days: 14,
			mode: 'full',
			privacy_policy_url: 'https://example.com/privacy',
			request_days: 30,
			text: 'This server keeps a record of each request you make (smoke notice).',
			version: 1
		});
	}

	if (url.pathname === '/v1/responses') {
		assert.equal(record.auth, `Bearer ${token}`);
		response.writeHead(200, {
			'Content-Type': 'text/event-stream',
			'X-Pico-Request-Id': 'smoke-request'
		});

		if (searchSource) {
			const deep = record.body.pico_search_depth === 'thorough';
			const web = searchSource === 'web';

			// The first turn offers both preapproved searches. A deeper retry offers only one.
			assert.equal(
				request.headers['x-pico-extensions'],
				deep ? 'search-v1' : 'search-v1, search-confirmation-v1'
			);
			const file_id = deep ? 'team' : 'staff';
			const search = {
				requested_depth: record.body.pico_search_depth,
				results: {
					[searchSource]: {
						actual_depth: deep && !web ? 'thorough' : 'quick',
						can_deepen: !deep,
						...(web && deep && { limited_by: 'provider_limit' }),
						...(web
							? { page_requests: 2, search_requests: 1 }
							: {
									citation_details: [
										{ annotation_index: 0, content_index: 0, file_id, output_index: 1, page: 3 }
									]
								})
					}
				}
			};
			const delta = {
				delta: (deep ? 'Tuesday is in-office.' : 'Two days.') + (web ? ' [W1]' : ''),
				type: 'response.output_text.delta'
			};
			const completed = {
				response: {
					output: [
						{ summary: [], type: 'reasoning' },
						{
							content: [
								{
									annotations: [
										web
											? {
													end_index: delta.delta.length,
													start_index: delta.delta.indexOf('[W1]'),
													title: deep ? 'Detailed policy' : 'Policy',
													type: 'url_citation',
													url: 'https://example.org/policy'
												}
											: {
													file_id,
													filename: deep ? 'Team agreement' : 'Staff handbook',
													index: 2,
													type: 'file_citation'
												}
									],
									text: delta.delta,
									type: 'output_text'
								}
							],
							role: 'assistant',
							type: 'message'
						}
					],
					pico_search: search,
					status: 'completed'
				},
				type: 'response.completed'
			};

			return response.end(
				`data: ${JSON.stringify(delta)}\n\ndata: ${JSON.stringify(completed)}\n\ndata: [DONE]\n\n`
			);
		}

		return response.end(fixture);
	}

	// Pico's own MCP endpoint, Streamable HTTP: enough for the WebUI's tool list
	if (url.pathname === '/mcp') {
		assert.equal(record.auth, `Bearer ${token}`);

		if (request.method === 'GET') return json({ error: 'No event stream' }, 405);

		if (request.method === 'DELETE' || record.body?.id === undefined) {
			response.writeHead(request.method === 'DELETE' ? 200 : 202);

			return response.end();
		}

		const result =
			record.body.method === 'initialize'
				? {
						capabilities: { tools: {} },
						protocolVersion: record.body.params.protocolVersion,
						serverInfo: { name: 'Pico packaging smoke', version: '1.0.0' }
					}
				: {
						tools: [
							{
								_meta: { 'pico/approval': 'none' },
								inputSchema: { type: 'object' },
								name: 'weather_current',
								title: 'Current Weather'
							}
						]
					};

		if (searchSource && result.tools) {
			result.tools.push({
				_meta: { 'pico/approval': 'none' },
				inputSchema: { type: 'object' },
				name: 'search_documents',
				title: 'Search documents'
			});
			result.tools.push({
				_meta: { 'pico/approval': 'none' },
				inputSchema: { type: 'object' },
				name: 'search_web',
				title: 'Search web'
			});
		}

		response.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'smoke' });

		return response.end(JSON.stringify({ id: record.body.id, jsonrpc: '2.0', result }));
	}

	if (url.pathname.startsWith('/v1/') || url.pathname === '/tools') {
		return json({ error: 'Unsupported mock endpoint' }, 404);
	}

	const path = resolve(
		webRoot,
		`.${decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)}`
	);

	if (!path.startsWith(`${webRoot}${sep}`)) return json({ error: 'Invalid path' }, 400);

	try {
		const content = await readFile(path);

		response.writeHead(200, { 'Content-Type': mime[extname(path)] ?? 'application/octet-stream' });
		response.end(content);
	} catch {
		missingAssets.push(url.pathname);
		json({ error: 'Missing static asset' }, 404);
	}
});

await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://${lanHTTP ? 'pico.test' : '127.0.0.1'}:${server.address().port}`;

async function assertPicoChatSurface(page) {
	const picker = page.getByRole('button', { exact: true, name: 'Model for the next response' });

	if (mode === 'model') {
		await expect(picker).toHaveCount(0);
		await expect(page.locator('form').getByLabel('Response model')).toHaveText(/test/i);
	} else {
		await expect(picker).toHaveCount(1);
		await expect(picker).toBeVisible();
		await expect(
			page.locator('form').getByRole('button', { name: 'Model for the next response' })
		).toHaveCount(1);
	}

	await expect(page.getByRole('navigation', { name: 'Open conversations' })).toHaveCount(0);
	await expect(page.locator('[data-context-gauge-trigger]')).toHaveCount(0);
	const sidebar = page.locator('aside');

	await expect(sidebar.getByRole('button', { name: /^New chat/ })).toBeVisible();
	await expect(sidebar.getByRole('button', { name: /^Search/ })).toBeVisible();
	await expect(sidebar.getByRole('button', { name: /^Settings/ })).toBeVisible();
	await expect(sidebar.getByRole('button', { exact: true, name: 'MCP' })).toHaveCount(0);
	await expect(sidebar.getByRole('button', { name: /^Models/ })).toHaveCount(0);
}

async function assertPicoSettings(page) {
	await page
		.locator('aside')
		.getByRole('button', { name: /^Settings/ })
		.click();
	const settings = page.getByRole('dialog', { exact: true, name: 'Settings' });

	for (const name of ['My chat', 'Documents', 'Connections', 'Data & devices', 'Advanced']) {
		await expect(settings.getByRole('button', { exact: true, name })).toBeVisible();
	}
	await expect(settings.getByRole('button', { name: 'Save settings' })).toHaveCount(0);
	const enter = settings.getByRole('checkbox', { name: 'Send message on Enter' });
	const wasChecked = await enter.isChecked();

	await enter.click();
	await expect
		.poll(() =>
			page.evaluate(() => JSON.parse(localStorage.getItem('LlamaUi.config') ?? '{}').sendOnEnter)
		)
		.toBe(!wasChecked);
	await settings.getByRole('button', { exact: true, name: 'Connections' }).click();
	await expect(settings.getByRole('heading', { name: 'Connections' })).toBeVisible();
	await expect(settings.getByRole('button', { exact: true, name: 'Add connection' })).toBeVisible();
	await settings.getByText('Pico access', { exact: true }).click();
	const key = settings.getByLabel('Access key', { exact: true });

	await key.fill('incorrect-settings-key');
	await settings.getByRole('button', { exact: true, name: 'Connect' }).click();
	await expect(settings.getByRole('alert')).toContainText('This access key is not valid');
	assert.equal(
		await page.evaluate(() => JSON.parse(localStorage.getItem('LlamaUi.config') ?? '{}').apiKey),
		token
	);
	await key.fill(token);
	await settings.getByRole('button', { exact: true, name: 'Connect' }).click();
	await expect(settings.getByRole('status')).toHaveText('Connected to Pico.');
	await settings.getByRole('button', { exact: true, name: 'Close' }).click();
	await page
		.locator('aside')
		.getByRole('button', { name: /^Settings/ })
		.click();
	await expect(
		page
			.getByRole('dialog', { exact: true, name: 'Settings' })
			.getByRole('checkbox', { name: 'Send message on Enter' })
	).toBeChecked({ checked: !wasChecked });
	await page
		.getByRole('dialog', { exact: true, name: 'Settings' })
		.getByRole('button', { exact: true, name: 'Close' })
		.click();
}

async function assertNoHorizontalOverflow(page, surface) {
	await expect
		.poll(
			() =>
				page.evaluate(
					() =>
						Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) -
						document.documentElement.clientWidth
				),
			{ message: `Mobile ${surface} must fit the viewport` }
		)
		.toBeLessThanOrEqual(1);
}

async function assertPicoMobile(browser) {
	const context = await browser.newContext({
		hasTouch: true,
		isMobile: true,
		locale: 'en-US',
		viewport: { height: 844, width: 390 }
	});
	const legacyVisuals = {
		alwaysShowSidebarOnDesktop: true,
		alwaysShowToolCallContent: true,
		conversationTabs: true,
		showModelQuantization: true,
		showSystemMessage: true
	};
	const savedConnection = {
		enabled: false,
		headers: JSON.stringify({ Authorization: 'Bearer saved-mobile-tool-key' }),
		id: 'mobile-saved-connection',
		url: 'http://127.0.0.1/mcp'
	};

	try {
		await context.addInitScript(
			({ appOrigin, config }) => {
				if (location.origin === appOrigin && !localStorage.getItem('LlamaUi.config')) {
					localStorage.setItem('LlamaUi.config', JSON.stringify(config));
				}
			},
			{
				appOrigin: origin,
				config: {
					...legacyVisuals,
					apiKey: token,
					mcpServers: JSON.stringify([savedConnection]),
					sendOnEnter: false,
					unknownSetting: 'mobile-package-preserved'
				}
			}
		);
		const page = await context.newPage();

		page.on('pageerror', (error) => pageErrors.push(String(error)));
		await page.goto(origin, { waitUntil: 'networkidle' });
		const picker = page.getByRole('button', { exact: true, name: 'Model for the next response' });

		await expect(picker).toHaveCount(1);
		await expect(picker).toBeVisible();
		await expect(
			page.locator('form').getByRole('button', { name: 'Model for the next response' })
		).toHaveCount(1);
		await expect(page.getByRole('navigation', { name: 'Open conversations' })).toHaveCount(0);
		await assertNoHorizontalOverflow(page, 'chat');
		const sidebar = page.locator('aside');

		await expect(sidebar.getByRole('button', { exact: true, name: 'New chat' })).toBeVisible();
		await expect(sidebar.getByRole('button', { exact: true, name: 'Search' })).toBeVisible();
		await page.getByRole('button', { exact: true, name: 'Chat options' }).click();
		await expect(page.getByRole('menuitem', { exact: true, name: 'Instructions' })).toBeVisible();
		await page.keyboard.press('Escape');
		await page.getByRole('button', { exact: true, name: 'Expand navigation' }).click();
		await expect(sidebar.getByRole('button', { name: /^New chat/ })).toBeVisible();
		await expect(sidebar.getByRole('button', { name: /^Search/ })).toBeVisible();
		await assertNoHorizontalOverflow(page, 'navigation');
		await sidebar.getByRole('button', { name: /^Settings/ }).click();
		const settings = page.getByRole('dialog', { exact: true, name: 'Settings' });
		const enter = settings.getByRole('checkbox', { name: 'Send message on Enter' });

		await expect(enter).not.toBeChecked();
		await enter.click();
		await settings.getByRole('button', { exact: true, name: 'Connections' }).click();
		await expect(
			settings.getByRole('button', { exact: true, name: 'Add connection' })
		).toBeVisible();
		await assertNoHorizontalOverflow(page, 'Settings');
		await expect
			.poll(() =>
				page.evaluate(() => JSON.parse(localStorage.getItem('LlamaUi.config') ?? '{}').sendOnEnter)
			)
			.toBe(true);
		const saved = await page.evaluate(() => ({
			backup: JSON.parse(localStorage.getItem('LlamaUi.config.pico-ux-v1-backup') ?? 'null'),
			config: JSON.parse(localStorage.getItem('LlamaUi.config') ?? '{}')
		}));

		for (const key of Object.keys(legacyVisuals)) assert.equal(saved.config[key], false, key);
		assert.deepEqual(saved.backup, legacyVisuals);
		assert.equal(saved.config.apiKey, token);
		assert.equal(saved.config.unknownSetting, 'mobile-package-preserved');
		assert.deepEqual(JSON.parse(saved.config.mcpServers), [savedConnection]);
		await settings.getByRole('button', { exact: true, name: 'Close' }).click();
		await page.getByRole('button', { exact: true, name: 'Add files and tools' }).click();
		const add = page.getByRole('dialog', { exact: true, name: 'Add files and tools' });

		await expect(add.getByRole('button', { exact: true, name: 'Add files' })).toBeVisible();
		await expect(add.getByRole('button', { exact: true, name: 'System message' })).toHaveCount(0);
		await assertNoHorizontalOverflow(page, 'Add drawer');
		const chooser = page.waitForEvent('filechooser');

		await add.getByRole('button', { exact: true, name: 'Add files' }).click();
		await (
			await chooser
		).setFiles({
			buffer: Buffer.from('A mobile attachment from the packaged UI.'),
			mimeType: 'text/plain',
			name: 'mobile-smoke.txt'
		});
		await expect(add).toHaveCount(0);
		await expect(page.locator('form').getByText('mobile-smoke.txt', { exact: true })).toBeVisible();
		await expect(page.getByRole('button', { exact: true, name: 'Send' })).toBeEnabled();
		await assertNoHorizontalOverflow(page, 'composer with attachment');
	} finally {
		await context.close();
	}
}

async function failFirstDownloadStatus(page, beforeFailure) {
	await page.route(
		'**/api/download-status',
		(route) => {
			beforeFailure?.();

			return route.fulfill({ json: { error: 'Temporarily unavailable' }, status: 503 });
		},
		{ times: 1 }
	);
}

async function assertSetupExample(browser) {
	const context = await browser.newContext();
	const page = await context.newPage();
	const draft = page.locator('textarea:visible').first();
	const before = requests.length;

	try {
		await page.route('**/props*', (route) =>
			route.fulfill({ json: { ...props(), example_library: 'quotes-v1' } })
		);
		await page.route('**/v1/pico/examples/quotes/*', (route) => {
			if (route.request().url().endsWith('/search'))
				return route.fulfill({
					json: [
						{ page: 1, supplier: 'Arbor', text: '$7,500 $450 $500' },
						{ page: 1, supplier: 'Cielo', text: '$7,900 $420 $600' },
						{ page: 1, supplier: 'Marlow', text: '$8,200 $500' },
						{ page: 2, supplier: 'Marlow', text: '$500' }
					]
				});

			return route.fulfill({ body: '%PDF-test', contentType: 'application/pdf' });
		});
		await page.goto(`http://localhost:${server.address().port}/#?setupTicket=${setupTicket}`, {
			waitUntil: 'networkidle'
		});
		await expect(draft).toHaveValue('');
		await expect(page).not.toHaveURL(/setupTicket=|example=/);
		assert.ok(requests.slice(before).some((r) => r.setupTicket === setupTicket));
		await page.getByRole('button', { name: 'Compare quotes' }).click();
		await expect(draft).toHaveValue(/fictional quotes for Northstar Coffee/);
		assert.ok(!requests.slice(before).some((r) => r.path === '/v1/responses'));
		await expect(page.getByRole('button', { exact: true, name: 'Send' })).toBeEnabled();
		await expect(page.getByRole('button', { name: 'Preview Northstar-Marlow.pdf' })).toBeVisible();
		await assertPicoChatSurface(page);
	} finally {
		await context.close();
	}
}

async function assertFirstModelFlow(browser) {
	const firstModelOrigin = lanHTTP ? origin : `http://localhost:${server.address().port}`;
	const installed = [...statuses];
	const context = await browser.newContext({
		locale: 'en-US',
		viewport: { height: 700, width: 320 }
	});
	const page = await context.newPage();
	const downloads = page.getByRole('heading', { exact: true, name: 'Downloads' });
	const settings = page.getByRole('link', { exact: true, name: 'Open Model Settings' });
	const composer = page.locator('textarea:visible,[contenteditable="true"]:visible').first();
	const firstModel = {
		model_id: 'smoke/test-4bit',
		model_name: 'Smoke Test 4B',
		progress: 0.42,
		state: 'downloading'
	};
	const queuedModel = {
		model_id: 'smoke/second-4bit',
		model_name: 'Smoke Second 4B',
		progress: null,
		state: 'queued'
	};

	page.on('pageerror', (error) => pageErrors.push(String(error)));
	mode = 'model';
	statuses.clear();

	try {
		const beforeAccess = requests.length;

		await page.goto(firstModelOrigin);
		await expect(page.getByLabel('Access Key', { exact: true })).toBeVisible();
		await expect(downloads).toHaveCount(0);
		assert.ok(!requests.slice(beforeAccess).some(({ path }) => path === '/api/download-status'));

		await page.goto('about:blank');
		const beforeSignIn = requests.length;
		const authFragment = lanHTTP ? `apikey=${token}` : `setupTicket=${setupTicket}`;

		await failFirstDownloadStatus(page);
		const failedFirstCheck = page.waitForResponse(
			(response) =>
				new URL(response.url()).pathname === '/api/download-status' && response.status() === 503
		);

		await page.goto(`${firstModelOrigin}/#?${authFragment}`);
		await failedFirstCheck;
		await expect(downloads).toBeVisible({ timeout: 10000 });
		await expect(composer).toHaveCount(0);
		await expect(page).not.toHaveURL(/setupTicket=|apikey=/i);
		await assertNoHorizontalOverflow(page, 'first model setup');

		if (lanHTTP) {
			await expect(settings).toHaveCount(0);
			await expect(page.getByRole('status').getByText(/Ask the person running Pico/)).toBeVisible();
		} else {
			await expect(settings).toHaveAttribute('href', modelSettingsURL);
			assert.ok(
				requests
					.slice(beforeSignIn)
					.some(
						({ method, path, setupTicket: ticket }) =>
							path === '/api/setup-sign-in' && method === 'POST' && ticket === setupTicket
					)
			);
			assert.equal(
				requests.slice(beforeSignIn).find(({ path }) => path === '/props')?.auth,
				`Bearer ${token}`
			);
			assert.equal(
				await page.evaluate(
					() => JSON.parse(localStorage.getItem('LlamaUi.config') ?? '{}').apiKey
				),
				token
			);
		}

		// Model downloads can be started after the browser opened and from another client.
		downloadRows = [firstModel, queuedModel];
		await expect(page.getByText(firstModel.model_name, { exact: true })).toBeVisible();
		await expect(page.getByText('42%', { exact: true })).toBeVisible();
		await expect(page.getByRole('progressbar', { name: firstModel.model_name })).toHaveAttribute(
			'value',
			'0.42'
		);
		await expect(page.getByText(queuedModel.model_name, { exact: true })).toBeVisible();
		await expect(page.getByText('Queued', { exact: true })).toBeVisible();
		await expect(composer).toHaveCount(0);

		// One usable model is enough to open chat, even while another is waiting.
		statuses.set(firstModel.model_id, 'unloaded');
		downloadRows = [queuedModel];
		await expect(composer).toBeVisible();
		await expect(downloads).toHaveCount(0);
		await expect(page.locator('form').getByLabel('Response model')).toHaveText(/test/i);

		// The first successful check can find a model newer than the initial server props.
		await page.goto('about:blank');
		statuses.clear();
		await failFirstDownloadStatus(page, () => statuses.set(firstModel.model_id, 'unloaded'));
		await page.goto(firstModelOrigin);
		await expect(page.locator('form').getByLabel('Response model')).toHaveText(/test/i);
		await expect(composer).toBeVisible();
		await expect(downloads).toHaveCount(0);
	} finally {
		await context.close();
		statuses.clear();
		for (const [id, status] of installed) statuses.set(id, status);
		downloadRows = [];
	}
}

async function assertPicoDashboard(browser) {
	const initialAccess = dashboardAccess;

	try {
		for (const access of ['full', 'overview', null]) {
			dashboardAccess = access;
			const mobile = access === 'overview';
			const context = await browser.newContext({
				locale: 'en-US',
				viewport: { height: 700, width: mobile ? 390 : 1440 }
			});

			try {
				const page = await context.newPage();
				const sidebar = page.locator('aside');
				const newChat = sidebar.getByRole('button', { name: /^New chat/ });
				const search = sidebar.getByRole('button', { name: /^Search/ });
				const dashboard = sidebar
					.getByRole('link', { exact: true, name: 'Dashboard' })
					.or(sidebar.getByRole('button', { exact: true, name: 'Dashboard' }));
				const iframe = page.locator('iframe[title="Dashboard"]');
				const composer = page.locator('textarea:visible,[contenteditable="true"]:visible').first();
				const firstRequest = requests.length;
				const accessResponse = page.waitForResponse(
					(response) => new URL(response.url()).pathname === '/api/dashboard/access'
				);

				page.on('pageerror', (error) => pageErrors.push(String(error)));
				await page.goto(`${origin}/#?apikey=${token}`);
				await expect(composer).toBeVisible();
				assert.equal((await accessResponse).status(), access ? 204 : 403);

				if (!access) {
					await expect(dashboard).toHaveCount(0);
					await page.goto(`${origin}/#/dashboard`, { waitUntil: 'networkidle' });
					await expect(page.getByRole('heading', { name: 'Dashboard unavailable' })).toBeVisible();
					await expect(iframe).toHaveCount(0);

					continue;
				}

				await expect(dashboard).toBeVisible();
				const actions = newChat.or(dashboard).or(search);

				await expect(actions).toHaveCount(3);
				await expect(actions.nth(0)).toHaveAccessibleName(/^New chat/);
				await expect(actions.nth(1)).toHaveAccessibleName('Dashboard');
				await expect(actions.nth(2)).toHaveAccessibleName(/^Search/);

				if (mobile) {
					await page.getByRole('button', { exact: true, name: 'Expand navigation' }).click();
					await expect(
						page.getByRole('button', { exact: true, name: 'Collapse navigation' })
					).toBeVisible();
				}

				await dashboard.click();
				await expect(page).toHaveURL(/#\/dashboard$/);
				await expect(iframe).toBeVisible();
				await expect(iframe).toHaveAttribute('src', '/dashboard/?embedded=1');
				await expect(iframe.contentFrame().getByRole('status')).toHaveText(access);
				await expect(composer).toHaveCount(0);
				await expect(newChat).toBeVisible();
				await assertNoHorizontalOverflow(page, 'dashboard');

				assert.equal(
					requests.slice(firstRequest).find(({ path }) => path === '/api/dashboard/snapshot')?.auth,
					`Bearer ${token}`
				);

				if (mobile) {
					await expect(
						page.getByRole('button', { exact: true, name: 'Expand navigation' })
					).toBeVisible();
					await newChat.click();
				} else {
					await page.goBack();
				}

				await expect(composer).toBeVisible();
				await expect(iframe).toHaveCount(0);
			} finally {
				await context.close();
			}
		}
	} finally {
		dashboardAccess = initialAccess;
	}
}

async function assertSearchDepth(browser, source) {
	const context = await browser.newContext();
	const page = await context.newPage();
	const first = requests.length;
	const turns = () =>
		requests
			.slice(first)
			.filter(({ path }) => path === '/v1/responses')
			.map(({ body }) => body);
	const deeper = page.getByRole('button', { name: 'Search deeper' });

	searchSource = source;
	const web = source === 'web';
	const citations = page.getByRole('list', { name: web ? 'Sources cited' : 'Documents cited' });
	const firstTitle = web ? 'Policy (example.org)' : 'Staff handbook · p. 3';

	try {
		page.on('pageerror', (error) => pageErrors.push(String(error)));
		await page.goto(`${origin}/#?apikey=${token}`, { waitUntil: 'networkidle' });
		const picker = page.getByRole('button', { name: 'Response settings' });

		await expect(picker).toContainText('Auto');
		await picker.click();
		await expect(page.getByRole('group', { exact: true, name: 'Search' })).toBeVisible();
		await page.getByRole('button', { exact: true, name: 'Quick' }).click();
		await page.keyboard.press('Escape');
		await page
			.locator('textarea:visible,[contenteditable="true"]:visible')
			.first()
			.fill('How many days can we work from home?');
		await page.getByRole('button', { exact: true, name: 'Send' }).click();
		await expect(deeper).toBeVisible();
		await expect(citations).toContainText(firstTitle);

		if (web) {
			await expect(citations.getByRole('link')).toHaveAttribute(
				'href',
				'https://example.org/policy'
			);
			await expect(page.getByRole('link', { name: '[W1]' })).toHaveAttribute(
				'href',
				'https://example.org/policy'
			);
		}

		assert.equal(turns()[0].pico_search_depth, 'quick');
		await deeper.click();
		const outcome = page.getByText(web ? 'Thorough web search was limited.' : 'Thorough search', {
			exact: true
		});

		await expect(outcome).toBeVisible();
		await expect(deeper).toHaveCount(0);
		const retry = turns().find((body) => body.pico_search_depth === 'thorough');

		assert.equal(retry.tool_choice, 'required');
		assert.deepEqual(
			retry.tools.map((tool) => tool.allowed_tools),
			[['search_' + source]]
		);
		await page.reload({ waitUntil: 'networkidle' });
		await expect(picker).toContainText('Quick');
		await expect(outcome).toBeVisible();
		await expect(deeper).toHaveCount(0);
		await expect(citations).toContainText(
			web ? 'Detailed policy (example.org)' : 'Team agreement · p. 3'
		);

		if (web)
			await expect(page.getByRole('link', { name: '[W1]' })).toHaveAttribute(
				'href',
				'https://example.org/policy'
			);

		await page.getByRole('button', { name: 'Previous version' }).click();
		await expect(deeper).toBeVisible();
		await expect(citations).toContainText(firstTitle);
	} finally {
		searchSource = undefined;
		await context.close();
	}
}

async function assertSearchConfirmation(browser, action) {
	const context = await browser.newContext();
	const page = await context.newPage();
	const id = 'ad530045-ba1f-460d-8e4b-52c1b90bad6b';
	const suggested = 'Eurostar bicycle policy';
	const query = 'Eurostar bicycle size limit';
	const search = action === 'search';
	const turns = [];

	searchSource = 'documents';
	try {
		page.on('pageerror', (error) => pageErrors.push(String(error)));
		await page.route('**/v1/responses', async (route) => {
			const request = route.request();
			const body = request.postDataJSON();

			if (!body.pico_search_depth) return route.continue();

			assert.equal(request.headers()['x-pico-extensions'], 'search-v1, search-confirmation-v1');
			turns.push(body);
			const first = turns.length === 1;
			const text = first
				? 'Please specify what to search the web for, or use documents only.'
				: 'Here is the answer.';
			const response = {
				output: [{ content: [{ text, type: 'output_text' }], role: 'assistant', type: 'message' }],
				...(first && {
					pico_search_confirmation: {
						expires_at: Math.floor(Date.now() / 1000) + 600,
						id,
						...(search && { suggested_query: suggested })
					}
				}),
				status: 'completed'
			};
			const completed = { response, type: 'response.completed' };

			return route.fulfill({
				body: 'data: ' + JSON.stringify(completed) + '\n\ndata: [DONE]\n\n',
				contentType: 'text/event-stream'
			});
		});
		await page.goto(`${origin}/#?apikey=${token}`, { waitUntil: 'networkidle' });
		await page
			.locator('textarea:visible,[contenteditable="true"]:visible')
			.first()
			.fill('Compare our travel policy with Eurostar bicycle restrictions.');
		await page.getByRole('button', { exact: true, name: 'Send' }).click();

		const input = page.getByRole('textbox', { name: 'Search the web for this?' });
		const submit = page.getByRole('button', { name: 'Search and continue' });

		await expect(input).toHaveValue(search ? suggested : '');

		if (!search) await expect(submit).toBeDisabled();

		await input.fill(search ? query : 'Private detail');
		assert.equal(turns.length, 1);

		await (search ? submit : page.getByRole('button', { name: 'Documents only' })).click();
		await expect(page.getByText('Here is the answer.', { exact: true })).toBeVisible();
		assert.equal(turns.length, 2);
		assert.deepEqual(
			turns[1].pico_search_confirmation,
			search ? { action, id, query } : { action, id }
		);
		assert.deepEqual(turns[1].input, turns[0].input);
		assert.equal(turns[1].pico_search_depth, turns[0].pico_search_depth);
		await expect(input).toHaveCount(0);
		await page.getByRole('button', { name: 'Previous version' }).click();
		await expect(
			page.getByText('Please specify what to search the web for, or use documents only.', {
				exact: true
			})
		).toBeVisible();
		await expect(input).toHaveCount(0);
	} finally {
		searchSource = undefined;
		await context.close();
	}
}

let browser;

try {
	browser = await chromium.launch({
		channel: process.env.PICO_BROWSER_CHANNEL,
		headless: true,
		...(lanHTTP
			? { args: ['--host-resolver-rules=MAP pico.test 127.0.0.1', '--no-proxy-server'] }
			: {})
	});

	if (!lanHTTP) await assertSetupExample(browser);

	await assertFirstModelFlow(browser);

	await assertPicoDashboard(browser);

	for (const [suffix, legacyStatus] of [
		['/#?apikey=', { json: { all_complete: true, can_open_settings: false, models: [] } }],
		['/#/?apikey=', null],
		['/?apikey=', { body: 'Not Found', contentType: 'text/plain', status: 404 }]
	]) {
		const context = await browser.newContext({
			locale: 'en-US',
			viewport: { height: 1000, width: 1440 }
		});
		const page = await context.newPage();
		const first = requests.length;

		noticeAcknowledged = suffix !== '/#/?apikey=';

		let legacyChecks = 0;

		if (legacyStatus) {
			await page.route('**/api/download-status', (route) => {
				legacyChecks++;

				return route.fulfill(legacyStatus);
			});
		}

		page.on('pageerror', (error) => pageErrors.push(String(error)));
		await page.goto(`${origin}${suffix}${token}`, { waitUntil: 'networkidle' });

		if (lanHTTP) {
			assert.equal(await page.evaluate(() => window.isSecureContext), false);
			assert.equal(await page.evaluate(() => typeof crypto.randomUUID), 'undefined');
		}

		await page.locator('textarea:visible,[contenteditable="true"]:visible').first().waitFor();

		if (legacyStatus) assert.ok(legacyChecks > 0, 'The legacy download endpoint must be exercised');

		assert.equal(
			requests.slice(first).find(({ path }) => path === '/props')?.auth,
			`Bearer ${token}`
		);
		assert.ok(!page.url().includes('apikey='), 'Invite key must be removed after navigation');

		if (!noticeAcknowledged) {
			const notice = page.getByRole('alertdialog', { name: 'What Pico logs' });

			await expect(notice).toContainText('(smoke notice)');
			await expect(notice.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
				'href',
				'https://example.com/privacy'
			);
			await notice.getByRole('button', { exact: true, name: 'OK' }).click();
			await expect(notice).toHaveCount(0);
			assert.ok(noticeAcknowledged, 'Dismissing the notice must record it on the server');
		}

		await expect(page.getByRole('alertdialog')).toHaveCount(0);
		await assertPicoChatSurface(page);
		await expect(page.getByRole('heading', { exact: true, name: 'Downloads' })).toHaveCount(0);

		if (suffix === '/#/?apikey=') {
			await page
				.locator('textarea:visible,[contenteditable="true"]:visible')
				.first()
				.fill('Tell a joke.');
			await page.getByRole('button', { exact: true, name: 'Send' }).click();
			await page.getByText("Because they don't have the guts!", { exact: true }).waitFor();
			// the reply keeps the id of Pico's request record
			await expect
				.poll(() =>
					page.evaluate(
						() =>
							new Promise((done, fail) => {
								const open = indexedDB.open('LlamaUi');

								open.onerror = () => fail(open.error);
								open.onsuccess = () => {
									const all = open.result.transaction('messages').objectStore('messages').getAll();

									all.onerror = () => fail(all.error);
									all.onsuccess = () => {
										open.result.close();
										done(all.result.filter((m) => m.role === 'assistant').map((m) => m.requestId));
									};
								};
							})
					)
				)
				.toEqual(['smoke-request']);
			assert.equal(
				requests.find(({ path }) => path === '/v1/responses')?.body.model,
				'smoke/test-4bit'
			);
			assert.deepEqual(
				requests
					.find(({ path }) => path === '/v1/responses')
					?.body.tools.find(({ type }) => type === 'mcp'),
				{
					allowed_tools: ['weather_current'],
					require_approval: { never: { tool_names: ['weather_current'] } },
					server_label: 'pico',
					server_url: `${origin}/mcp`,
					type: 'mcp'
				}
			);
			await expect(page.locator('.chat-message-user .pico-response-metrics')).toHaveCount(0);
			const metrics = page.locator('.chat-message-assistant .pico-response-metrics').first();

			await expect(metrics).toContainText('Prefill');
			await expect(metrics).toContainText('Decode');
			await page.mouse.move(0, 0);
			await expect(metrics).toHaveCSS('opacity', '0');
			const retry = page.getByRole('button', { exact: true, name: 'Retry' }).first();

			// After a reply, the composer takes focus back on a timer that can run after this focus on a busy machine, so focus Retry again until it keeps focus.
			await expect(async () => {
				await retry.focus();
				await expect(metrics).toHaveCSS('opacity', '1', { timeout: 1000 });
			}).toPass({ timeout: 10000 });
			for (const kind of cardKinds) {
				const card = page.locator(`[data-pico-card="${kind}"]`).first();

				if (kind === 'vega-lite')
					await card.locator('.pico-card-render svg').waitFor({ timeout: 15000 });
				else if (kind === 'html-preview')
					await card
						.frameLocator('iframe')
						.getByText('Packaged HTML', { exact: true })
						.waitFor({ timeout: 15000 });
				else if (kind === 'json-render') {
					await expect(card.getByText('Packaged JSON Render', { exact: true })).toBeVisible();
					const continuation = page.waitForRequest(
						(request) =>
							new URL(request.url()).pathname === '/v1/responses' &&
							request
								.postDataJSON()
								?.input?.some(
									(item) => item.role === 'user' && item.content === 'Review the packaged summary'
								)
					);

					await card.getByRole('button', { name: 'Review summary' }).click();
					await continuation;
				} else
					await card
						.frameLocator('iframe')
						.getByText('Packaged OpenUI', { exact: true })
						.waitFor({ timeout: 15000 });

				if (kind === 'openui') {
					const continuation = page.waitForRequest(
						(request) =>
							new URL(request.url()).pathname === '/v1/responses' &&
							Boolean(request.postData()?.includes('Continue packaging'))
					);

					await card
						.frameLocator('iframe')
						.getByRole('button', { exact: true, name: 'Continue packaging' })
						.click();
					const request = await continuation;

					assert.ok(
						request.postData()?.includes('packaging-smoke'),
						'OpenUI action context must reach Responses'
					);
				}
			}
			for (let index = 0; index < diagramSources.length; index++)
				await page.locator('pre.mermaid svg').nth(index).waitFor({ timeout: 15000 });
		}

		await context.close();
	}

	await assertSearchDepth(browser, 'documents');
	await assertSearchDepth(browser, 'web');
	await assertSearchConfirmation(browser, 'search');
	await assertSearchConfirmation(browser, 'documents_only');
	mode = 'router';
	const context = await browser.newContext({ viewport: { height: 1000, width: 1440 } });
	const page = await context.newPage();

	page.on('pageerror', (error) => pageErrors.push(String(error)));
	await page.goto(`${origin}/#?apikey=${token}`, { waitUntil: 'networkidle' });
	await assertPicoChatSurface(page);
	await assertPicoSettings(page);
	await page.getByRole('button', { exact: true, name: 'Model for the next response' }).click();
	await page.getByRole('menuitem', { exact: true, name: 'Manage models' }).click();
	await page.getByTitle('smoke/second-4bit', { exact: true }).hover();
	await page.getByTitle('Load model', { exact: true }).first().click();
	await page.getByTitle('smoke/test-4bit', { exact: true }).hover();
	await page.getByTitle('Unload model', { exact: true }).first().click();
	await page.getByRole('button', { exact: true, name: 'Model actions' }).first().click();
	assert.ok(
		!(await page.getByRole('menuitem').allTextContents()).some((text) =>
			/delete|download/i.test(text)
		)
	);
	assert.ok(requests.some(({ path }) => path === '/models/load'));
	assert.ok(requests.some(({ path }) => path === '/models/unload'));
	assert.ok(!requests.some(({ path }) => path === '/models/sse'));
	await context.close();
	const accessContext = await browser.newContext({ locale: 'en-US' });
	const accessPage = await accessContext.newPage();

	await accessPage.goto(origin, { waitUntil: 'networkidle' });
	const accessKey = accessPage.getByLabel('Access Key', { exact: true });

	await accessKey.waitFor();
	assert.equal(await accessPage.title(), 'Connect to Pico');
	assert.equal(await accessPage.getByRole('alert').count(), 0);
	await accessKey.fill('incorrect-key');
	await accessPage.getByRole('button', { exact: true, name: 'Connect' }).click();
	await accessPage.getByRole('alert').waitFor();
	await accessKey.fill(token);
	await accessPage.getByRole('button', { exact: true, name: 'Connect' }).click();
	await accessPage.locator('textarea:visible,[contenteditable="true"]:visible').first().waitFor();
	assert.equal(await accessPage.title(), 'Pico');
	await accessContext.close();
	await assertPicoMobile(browser);

	const translatedContext = await browser.newContext({ locale: 'nl' });
	const translatedPage = await translatedContext.newPage();

	await translatedPage.goto(origin, { waitUntil: 'networkidle' });
	await translatedPage.getByRole('heading', { name: 'Verbinden met Pico' }).waitFor();
	await translatedContext.close();
	const badge = await readFile(resolve(uiDir, 'src/lib/assets/pico-logo.svg'), 'utf8');

	// Node can't resolve pico.test, so read the icons over loopback.
	for (const icon of ['favicon.svg', 'favicon-dark.svg']) {
		const response = await fetch(`http://127.0.0.1:${server.address().port}/${icon}`);

		assert.equal(await response.text(), badge, `${icon} must be the Pico badge`);
	}
	assert.deepEqual(pageErrors, []);
	assert.deepEqual(missingAssets, []);
	console.log(
		`Pico packaged UI smoke passed (${lanHTTP ? 'LAN HTTP' : 'loopback'}): assets, Pico badge, Pico UX, mobile navigation and attachments, saved-profile migration, settings autosave, access validation, invite authentication, recording notice, Responses with request ids, document and web search depth, citations, private query confirmation, first-model downloads, dashboard access and navigation, model lifecycle.`
	);
} finally {
	const serverClosed = new Promise((done) => server.close(done));

	server.closeAllConnections();
	await Promise.all([browser?.close(), serverClosed]);
}
