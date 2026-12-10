import project from './fixtures/pico-json-render.json';
import MarkdownContent from '$lib/components/app/content/MarkdownContent/MarkdownContent.svelte';
import { AttachmentType } from '$lib/enums';
import { dispatchOpenUICardAction } from '$lib/pico-cards/renderers/openui/chat-action';
import type { PicoCardAction } from '$lib/pico-cards/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';

// Project review is the example shipped in PicoMarkdownView's JSONRender.md.
const source = JSON.stringify(project);
const fence = (body: string, lang = 'json-render') => [`\`\`\`${lang}`, body, '```'].join('\n');
const preview = '[data-pico-card="json-render"] [data-pico-preview]';
const notes = project.elements.notes.props.text;

afterEach(cleanup);

describe('JSON Render in the chat Markdown pipeline', () => {
	it('renders the native project only after the fence closes and keeps its source', async () => {
		const open = `Before\n\n\`\`\`json-render\n${source}\n`;
		const screen = render(MarkdownContent, { content: open });

		await expect.poll(() => document.body.textContent).toContain('showNotes');
		expect(document.querySelector('[data-pico-card]')).toBeNull();

		await screen.rerender({ content: `${open}\`\`\`\n\nAfter` });
		await expect
			.poll(() => document.querySelector(preview)?.textContent)
			.toContain('Prototype review');
		const submit = page.getByRole('button', { name: 'Send review request' });

		await expect.element(submit).toBeDisabled();
		await page.getByRole('button', { name: 'Show Code' }).click();
		const sourceView = document.querySelector<HTMLElement>('[data-pico-source-view]')!;

		expect(sourceView.hidden).toBe(false);
		expect(sourceView.textContent).toBe(source + '\n');
		expect(sourceView.closest('[data-pico-card]')?.getAttribute('data-pico-source')).toBe(source);
		expect(document.body.textContent).toContain('After');
	});

	it('keeps an ordinary JSON fence as code even when the data describes a valid UI', async () => {
		render(MarkdownContent, { content: fence(source, 'json') });
		await expect.poll(() => document.querySelector('pre')?.textContent).toContain('showNotes');
		expect(document.querySelector('[data-pico-card]')).toBeNull();
	});

	it.each(['BarChart', 'LineChart'])(
		'renders signed, scientific, and formatted %s values in the accessible data table',
		async (type) => {
			const props = {
				data: [
					{ x: 'Before', y: -3 },
					{ x: 'After', y: 5 },
					{ x: 'Large', y: '1e3' },
					{ x: 'Small', y: '2.5e-3' },
					{ x: 'Signed', y: '-2E+2' },
					{ x: 'Amount', y: '$1,234.50' }
				],
				title: 'Net change'
			};
			const body = JSON.stringify({ elements: { chart: { props, type } }, root: 'chart' });

			render(MarkdownContent, { content: fence(body) });
			await expect.element(page.getByRole('img', { name: 'Net change' })).toBeVisible();
			await page.getByText('Chart data', { exact: true }).click();
			await expect.element(page.getByRole('row', { name: 'Before -3' })).toBeVisible();
			await expect.element(page.getByRole('row', { name: 'After 5' })).toBeVisible();
			await expect.element(page.getByRole('row', { name: 'Large 1000' })).toBeVisible();
			await expect.element(page.getByRole('row', { name: 'Small 0.0025' })).toBeVisible();
			await expect.element(page.getByRole('row', { name: 'Signed -200' })).toBeVisible();
			await expect.element(page.getByRole('row', { name: 'Amount 1234.5' })).toBeVisible();
		}
	);

	it('resolves a named raster image from the current message attachments', async () => {
		const png =
			'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jC0kAAAAASUVORK5CYII=';
		const image = { props: { alt: 'Sample dot', src: 'dot.png' }, type: 'Image' };
		const body = JSON.stringify({ elements: { image }, root: 'image' });

		render(MarkdownContent, {
			attachments: [{ base64Url: png, name: 'dot.png', type: AttachmentType.IMAGE }],
			content: fence(body)
		});
		await expect
			.poll(() => document.querySelector<HTMLImageElement>(preview + ' img[alt="Sample dot"]')?.src)
			.toBe(png);
	});

	it.each([
		['malformed JSON', '{"root":'],
		[
			'unsupported component',
			'{"root":"item","elements":{"item":{"type":"UnknownComponent","props":{}}}}'
		]
	])('keeps the original source visible for %s', async (_name, body) => {
		render(MarkdownContent, { content: fence(body) });
		await expect
			.poll(() => document.querySelector('[data-pico-card]')?.getAttribute('aria-busy'))
			.toBe('false');
		const sourceView = document.querySelector<HTMLElement>('[data-pico-source-view]')!;

		expect(sourceView.hidden).toBe(false);
		expect(sourceView.textContent).toBe(body + '\n');
		expect(document.querySelector<HTMLElement>(preview)?.hidden).toBe(true);
	});

	it('isolates repeated cards, preserves local state across later text, and routes an explicit press to chat', async () => {
		const sendMessage = vi.fn<(content: string) => Promise<void>>().mockResolvedValue(undefined);
		const onCardAction = (action: PicoCardAction) => {
			void dispatchOpenUICardAction(action, {
				activeConversationId: 'chat',
				conversationId: 'chat',
				openURL: vi.fn(),
				sendMessage,
				streaming: false,
				userActivation: true
			});
		};
		const content = [fence(source), fence(source)].join('\n\n');
		const screen = render(MarkdownContent, { content, onCardAction });
		const switches = page.getByRole('switch', { name: 'Show project notes' });

		await expect.element(switches.nth(1)).not.toBeChecked();
		expect(
			[...document.querySelectorAll(preview)].every((card) => !card.textContent?.includes(notes))
		).toBe(true);
		await switches.first().click();
		await expect.element(switches.first()).toBeChecked();
		await screen.rerender({ content: `${content}\n\nLater text`, onCardAction });
		await expect.poll(() => document.body.textContent).toContain('Later text');
		const cards = document.querySelectorAll(preview);

		expect(cards[0].textContent).toContain(notes);
		expect(cards[1].textContent).not.toContain(notes);
		await expect.element(switches.nth(1)).not.toBeChecked();
		expect(sendMessage).not.toHaveBeenCalled();
		await page.getByRole('button', { name: 'Send review request' }).first().click();
		expect(sendMessage).toHaveBeenCalledExactlyOnceWith('Review requested for the prototype.');
	});
});
