import { examplePrompts } from '$lib/components/app/chat/ChatScreen/explore-pico';
import ExplorePicoHelp from '$lib/components/app/chat/ChatScreen/ExplorePicoHelp.svelte';
import { ChatStorageLocation, ServerRole } from '$lib/enums';
import { chatStorageStore, serverStore, toolsStore } from '$lib/stores';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';

afterEach(() => {
	cleanup();
	serverStore.clear();
	chatStorageStore.location = ChatStorageLocation.BROWSER;
	vi.restoreAllMocks();
});

describe('Explore Pico Help', () => {
	it('uses the current model picker and actual chat storage even with server storage available', async () => {
		serverStore.role = ServerRole.MODEL;
		vi.spyOn(chatStorageStore, 'available', 'get').mockReturnValue(true);
		const screen = render(ExplorePicoHelp, {
			mapsAvailable: false,
			onprompt: vi.fn(),
			view: 'guide'
		});
		const models = screen.getByRole('button', { name: 'Can I switch models?' });

		await models.click();
		await expect.element(screen.getByText(/one default model/)).toBeVisible();
		serverStore.role = ServerRole.ROUTER;
		await expect.element(screen.getByText(/Yes. Open the model picker/)).toBeVisible();
		await screen.getByRole('button', { name: 'Where are my chats saved?' }).click();
		await expect.element(models).toHaveAttribute('aria-expanded', 'false');
		await expect.element(screen.getByText(/This browser saves/)).toBeVisible();
		chatStorageStore.location = ChatStorageLocation.SERVER;
		await expect.element(screen.getByText(/under your account/)).toBeVisible();
	});

	it('keeps search and focus in place and drafts only the selected prompt', async () => {
		const onprompt = vi.fn();
		const screen = render(ExplorePicoHelp, { mapsAvailable: false, onprompt, view: 'guide' });
		const search = screen.getByRole('searchbox');
		const topic = screen.getByRole('button', { name: 'How do I ask about a PDF?' });

		await search.fill('pdf');
		await topic.click();
		await expect.element(topic).toHaveAttribute('aria-expanded', 'true');
		await topic.click();
		await expect.element(search).toHaveValue('pdf');
		await expect.element(topic).toHaveFocus();
		await topic.click();
		expect(onprompt).not.toHaveBeenCalled();
		await screen.getByRole('button', { name: 'Draft a PDF question' }).click();
		expect(onprompt).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('attached PDF'), true);
		await expect.element(search).not.toBeInTheDocument();
	});

	it('shows only the relevant question on the welcome surface and names attached files locally', async () => {
		const onattach = vi.fn();
		const screen = render(ExplorePicoHelp, {
			attachments: ['Proposal.pdf'],
			mapsAvailable: false,
			onattach,
			onprompt: vi.fn(),
			topicId: 'pdf',
			view: 'home'
		});

		await expect
			.element(screen.getByRole('button', { name: 'Where are my chats saved?' }))
			.not.toBeInTheDocument();
		await screen.getByRole('button', { name: 'How do I ask about a PDF?' }).click();
		await expect.element(screen.getByText(/Attached here · Proposal.pdf/)).toBeVisible();
		await expect.element(screen.getByText(/For scanned pages/)).toBeVisible();
		await screen.getByRole('button', { name: 'Add files' }).click();
		expect(onattach).toHaveBeenCalledOnce();
	});
	it('keeps local diagnostics available offline without advertising live tools or asking the model', async () => {
		const onprompt = vi.fn();
		const screen = render(ExplorePicoHelp, {
			mapsAvailable: true,
			offline: true,
			onprompt,
			view: 'guide'
		});

		await screen.getByRole('button', { name: 'Why did my last request fail?' }).click();
		await expect.element(screen.getByText(/can’t reach a ready server/)).toBeVisible();
		await expect
			.element(screen.getByRole('button', { name: 'Which tools can I use?' }))
			.not.toBeInTheDocument();
		await expect
			.element(screen.getByRole('button', { name: 'Ask about this error' }))
			.not.toBeInTheDocument();
		expect(onprompt).not.toHaveBeenCalled();
	});

	it.each([true, false])(
		'uses a matching example when Maps availability is %s',
		async (mapsAvailable) => {
			const onprompt = vi.fn();
			const screen = render(ExplorePicoHelp, { mapsAvailable, onprompt, view: 'guide' });

			await screen.getByRole('button', { name: 'Which tools can I use?' }).click();
			await screen
				.getByRole('button', { name: mapsAvailable ? 'Try Maps' : 'Try a chart' })
				.click();
			expect(onprompt).toHaveBeenCalledExactlyOnceWith(
				mapsAvailable ? examplePrompts.maps : examplePrompts.sales
			);
		}
	);

	it('only offers server settings instructions when the account can configure Pico', async () => {
		serverStore.role = ServerRole.MODEL;
		vi.spyOn(toolsStore, 'getPicoTool').mockReturnValue({
			app: { callable: false, resourceUri: 'ui://pico/settings-change', serverLabel: 'pico' },
			approvalRequired: true,
			name: 'pico_change_setting'
		});
		const screen = render(ExplorePicoHelp, {
			mapsAvailable: false,
			onprompt: vi.fn(),
			view: 'guide'
		});

		await screen.getByRole('button', { name: 'Can I switch models?' }).click();
		await expect.element(screen.getByText(/Allow users to switch models/)).toBeVisible();
	});
});
