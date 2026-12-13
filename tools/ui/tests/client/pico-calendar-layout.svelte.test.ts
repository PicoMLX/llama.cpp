import '../../src/app.css';
import PicoChatScreenHarness from './components/PicoChatScreenHarness.svelte';
import { IS_PICO_BUILD } from '$lib/constants/app.constants';
import { MessageRole, MessageType } from '$lib/enums';
import { readPicoApp } from '$lib/services/pico-app.service';
import { ToolsService } from '$lib/services/tools.service';
import { conversationsStore, serverStore, settingsStore, toolsStore } from '$lib/stores';
import { picoAccountScope } from '$lib/utils/pico-account';
import { tick } from 'svelte';
import { expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	afterNavigate: () => {}
}));
vi.mock('$lib/services/pico-app.service', { spy: true });

it.runIf(IS_PICO_BUILD)(
	'uses the advertised width for a new app and preserves the frame and prose width on resize',
	async () => {
		const previous = conversationsStore.activeConversation;
		const previousMessages = conversationsStore.activeMessages;
		const wasLoading = serverStore.loading;
		const scope = picoAccountScope(settingsStore.config.apiKey?.toString() ?? '');
		const names = ['show_timeline', 'list_notes'];
		const preferredWidth = 1100;
		const content = 'Here is your timeline.';

		// A server discovery request can replace the mounted chat with its loading screen.
		vi.spyOn(serverStore, 'fetch').mockResolvedValue(undefined);
		vi.spyOn(serverStore, 'isPicoServer', 'get').mockReturnValue(true);
		const tools = names.map((name) => ({
			app: {
				callable: false,
				preferredWidth: name === names[0] ? preferredWidth : undefined,
				resourceUri: 'ui://pico/' + name,
				serverLabel: 'pico'
			},
			approvalRequired: false,
			name,
			title: name === names[0] ? 'Timeline' : 'Notes'
		}));
		const list = vi.spyOn(ToolsService, 'listPicoTools').mockResolvedValue(tools);

		await toolsStore.fetchPicoTools();
		vi.mocked(readPicoApp).mockResolvedValue({
			actions: [],
			html: `<script>
		addEventListener('message', ({data}) => {
			if (data.id === 1 && data.result) parent.postMessage({jsonrpc:'2.0', method:'ui/notifications/initialized'}, '*');
		});
		parent.postMessage({jsonrpc:'2.0', id:1, method:'ui/initialize', params:{protocolVersion:'2026-01-26'}}, '*');
	</script>`,
			links: {}
		});

		try {
			serverStore.loading = false;
			conversationsStore.activeConversation = {
				currNode: 'reply',
				id: 'app-layout',
				lastModified: 0,
				name: 'Week'
			};
			conversationsStore.activeMessages = [
				{
					children: [],
					content,
					convId: 'app-layout',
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
			const timeline = pane.querySelector('iframe[title="Timeline"]')!;
			const notes = pane.querySelector('iframe[title="Notes"]')!;
			const prose = screen.getByText(content, { exact: true }).element();
			const transcript = pane.querySelector('.chat-messages')!;

			function checkGeometry() {
				const bounds = transcript.getBoundingClientRect();
				const frame = timeline.getBoundingClientRect();
				const readingWidth = Math.min(768, bounds.width);

				expect(frame.left).toBeCloseTo(bounds.left, 0);
				expect(frame.right).toBeCloseTo(bounds.right, 0);
				const other = notes.getBoundingClientRect();

				expect(other.width).toBeCloseTo(Math.min(1024, bounds.width), 0);
				expect(other.left + other.width / 2).toBeCloseTo(bounds.left + bounds.width / 2, 0);
				expect(prose.getBoundingClientRect().width).toBeCloseTo(readingWidth, 0);
				expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

				return frame.width;
			}

			const expand = screen.getByRole('button', { name: 'Expand Timeline' });

			expect(checkGeometry()).toBe(1248);
			await expect.element(expand).not.toBeInTheDocument();
			// A sidebar and a second panel reduce the chat pane at the same window width.
			pane.style.marginInlineStart = '256px';
			expect(checkGeometry()).toBe(992);
			await expect.element(expand).toBeVisible();
			await expect
				.element(screen.getByRole('button', { name: 'Expand Notes' }))
				.not.toBeInTheDocument();
			pane.style.marginInlineEnd = '320px';
			expect(checkGeometry()).toBe(672);
			const frameWindow = (timeline as HTMLIFrameElement).contentWindow;
			const reads = vi.mocked(readPicoApp).mock.calls.length;

			await expect.element(expand).toBeVisible();
			expand.element().focus();
			await userEvent.keyboard('{Enter}');
			const close = screen.getByRole('button', { name: 'Close Timeline' });

			await expect.element(close).toHaveFocus();
			const dialog = timeline.closest('dialog')!;

			// Opening Tools during a chat must not remount the saved app or collapse its dialog.
			let complete!: (result: typeof tools) => void;

			list.mockReturnValueOnce(new Promise((resolve) => (complete = resolve)));
			const refresh = toolsStore.fetchPicoTools();

			await tick();
			expect(toolsStore.picoToolsLoading).toBe(true);
			expect(dialog.matches(':modal')).toBe(true);
			expect(timeline.isConnected).toBe(true);
			complete(tools);
			await refresh;
			await tick();
			expect(dialog.matches(':modal')).toBe(true);
			expect(timeline.getBoundingClientRect().width).toBeGreaterThanOrEqual(preferredWidth);
			await userEvent.keyboard('{Escape}');
			await expect.element(expand).toHaveFocus();
			expect(dialog.matches(':modal')).toBe(false);
			expect(checkGeometry()).toBe(672);

			await expand.click();
			await close.click();
			await expect.element(expand).toHaveFocus();
			expect(pane.querySelector('iframe[title="Timeline"]')).toBe(timeline);
			expect((timeline as HTMLIFrameElement).contentWindow).toBe(frameWindow);
			expect(vi.mocked(readPicoApp).mock.calls).toHaveLength(reads);

			pane.style.marginInline = '0';
			await page.viewport(390, 844);
			expect(checkGeometry()).toBe(358);
			await expect.element(expand).not.toBeInTheDocument();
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
