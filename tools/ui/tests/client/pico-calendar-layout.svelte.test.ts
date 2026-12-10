import '../../src/app.css';
import PicoChatScreenHarness from './components/PicoChatScreenHarness.svelte';
import { IS_PICO_BUILD } from '$lib/constants/app.constants';
import { MessageRole, MessageType } from '$lib/enums';
import { readPicoApp } from '$lib/services/pico-app.service';
import { conversationsStore, serverStore, settingsStore, toolsStore } from '$lib/stores';
import { picoAccountScope } from '$lib/utils/pico-account';
import { expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	afterNavigate: () => {}
}));
vi.mock('$lib/services/pico-app.service', { spy: true });

it.runIf(IS_PICO_BUILD)(
	'sizes Calendar to the chat pane while preserving prose and other app widths',
	async () => {
		const previous = conversationsStore.activeConversation;
		const previousMessages = conversationsStore.activeMessages;
		const wasLoading = serverStore.loading;
		const scope = picoAccountScope(settingsStore.config.apiKey?.toString() ?? '');
		const names = ['calendar_query', 'get_weather'];
		const content = 'Here is your week.';

		vi.spyOn(toolsStore, 'hasListedPicoTools', 'get').mockReturnValue(true);
		vi.spyOn(toolsStore, 'getPicoTool').mockImplementation((name) => ({
			app: {
				callable: false,
				resourceUri: name === names[0] ? 'ui://pico/calendar' : 'ui://pico/weather',
				serverLabel: 'pico'
			},
			approvalRequired: false,
			name
		}));
		vi.mocked(readPicoApp).mockResolvedValue(`<script>
		addEventListener('message', ({data}) => {
			if (data.id === 1 && data.result) parent.postMessage({jsonrpc:'2.0', method:'ui/notifications/initialized'}, '*');
		});
		parent.postMessage({jsonrpc:'2.0', id:1, method:'ui/initialize', params:{protocolVersion:'2026-01-26'}}, '*');
	</script>`);

		try {
			serverStore.loading = false;
			conversationsStore.activeConversation = {
				currNode: 'reply',
				id: 'calendar-layout',
				lastModified: 0,
				name: 'Week'
			};
			conversationsStore.activeMessages = [
				{
					children: [],
					content,
					convId: 'calendar-layout',
					id: 'reply',
					parent: null,
					role: MessageRole.ASSISTANT,
					timestamp: 0,
					toolCalls: JSON.stringify(
						names.map((name) => ({
							arguments: '{}',
							id: name,
							name,
							output: '{}',
							pico_app_scope: scope,
							server_label: 'pico',
							status: 'completed',
							type: 'mcp_call'
						}))
					),
					type: MessageType.TEXT
				}
			];
			await page.viewport(1280, 900);
			const screen = await render(PicoChatScreenHarness);
			const pane = screen.container;

			await expect.poll(() => pane.querySelectorAll('iframe:not([hidden])').length).toBe(2);
			const calendar = pane.querySelector('iframe[title="calendar_query"]')!;
			const weather = pane.querySelector('iframe[title="get_weather"]')!;
			const prose = screen.getByText(content, { exact: true }).element();
			const transcript = pane.querySelector('.chat-messages')!;

			function checkGeometry() {
				const bounds = transcript.getBoundingClientRect();
				const frame = calendar.getBoundingClientRect();
				const readingWidth = Math.min(768, bounds.width);

				expect(frame.left).toBeCloseTo(bounds.left, 0);
				expect(frame.right).toBeCloseTo(bounds.right, 0);
				expect(weather.getBoundingClientRect().width).toBeCloseTo(readingWidth, 0);
				expect(prose.getBoundingClientRect().width).toBeCloseTo(readingWidth, 0);
				expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

				return frame.width;
			}

			expect(checkGeometry()).toBe(1248);
			// A sidebar and a second panel reduce the chat pane at the same window width.
			pane.style.marginInlineStart = '256px';
			expect(checkGeometry()).toBe(992);
			pane.style.marginInlineEnd = '320px';
			expect(checkGeometry()).toBe(672);
			pane.style.marginInline = '0';
			await page.viewport(390, 844);
			expect(checkGeometry()).toBe(358);
			await screen.unmount();
		} finally {
			conversationsStore.activeMessages = previousMessages;
			conversationsStore.activeConversation = previous;
			serverStore.loading = wasLoading;
			vi.restoreAllMocks();
			await page.viewport(1280, 900);
		}
	}
);
