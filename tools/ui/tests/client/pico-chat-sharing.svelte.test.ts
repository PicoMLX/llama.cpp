// Sharing a chat kept on Pico Server: the owner picks people and a link in one menu, readers get
// the live chat without a way to write in it, and nothing of it stays once sharing stops.

import '../../src/app.css';
import PicoChatScreenHarness from './components/PicoChatScreenHarness.svelte';
import PicoNavigationHarness from './components/PicoNavigationHarness.svelte';
import SharedChatHarness from './components/SharedChatHarness.svelte';
import ShareChatMenu from '$lib/components/app/chat/ShareChatMenu.svelte';
import { IS_PICO_BUILD } from '$lib/constants/app.constants';
import { ChatStorageLocation } from '$lib/enums';
import type { ChatSharing, SharedByMe, SharedChatContent } from '$lib/services/shared-chats';
import { chatStorageStore } from '$lib/stores/chat-storage.svelte';
import { conversationsStore } from '$lib/stores/conversations/index.svelte';
import { serverStore } from '$lib/stores/server.svelte';
import { settingsStore } from '$lib/stores/settings/index.svelte';
import { sharedChatsStore } from '$lib/stores/shared-chats.svelte';
import { uiStore } from '$lib/stores/ui.svelte';
import type { ApiLlamaCppServerProps } from '$lib/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	afterNavigate: () => {}
}));

const CHAT = '6f1c2a7e-0d4b-4e8f-9a3c-1b2d3e4f5a6b';
const TOKEN = 'a'.repeat(64);

let sharing: ChatSharing;
let posts: { viewer_ids?: string[]; link?: boolean }[];
let shared: SharedChatContent | null;
let sharedByMe: SharedByMe[];
let sharedList: { id: string; name: string; owner_name: string; last_modified_ms: number }[];
let previousConfig: SettingsConfigType;

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
	previousConfig = { ...settingsStore.config };
	settingsStore.config = { ...settingsStore.config, apiKey: 'alice-key' };
	serverStore.props = { conversation_storage: true } as ApiLlamaCppServerProps;
	chatStorageStore.location = ChatStorageLocation.SERVER;
	sharedChatsStore.sharing = {};
	posts = [];
	sharedByMe = [];
	sharedList = [];
	sharing = {
		lan_url: 'http://192.168.1.20:11434',
		links_allowed: true,
		people: [
			{ email: 'bob@example.com', has_access: false, id: 'bob', name: 'Bob' },
			{ email: 'cara@example.com', has_access: true, id: 'cara', name: 'Cara' }
		]
	};
	shared = {
		id: CHAT,
		last_modified_ms: 1,
		messages: [
			{
				annotations: [],
				attachments: [],
				files: [],
				id: 'q',
				role: 'user',
				text: 'Which quote?',
				timestamp_ms: 1
			},
			{
				annotations: [],
				attachments: [],
				files: [],
				id: 'a',
				role: 'assistant',
				text: 'The **second** one.',
				timestamp_ms: 2
			}
		],
		name: 'Quotes',
		owner_name: 'Alice'
	};
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const path = new URL(String(input), window.location.origin).pathname;

		if (path === `/v1/conversations/${CHAT}/sharing`) {
			if (init?.method === 'POST') {
				const change = JSON.parse(String(init.body));

				posts.push(change);

				if (change.viewer_ids) {
					sharing.people = sharing.people.map((person) => ({
						...person,
						has_access: change.viewer_ids.includes(person.id)
					}));
				}

				if (change.link !== undefined) sharing.link_token = change.link ? TOKEN : undefined;
			}

			return json(sharing);
		}

		if (path === '/v1/pico/shared_chats')
			return json({ data: sharedList, shared_by_me: sharedByMe });

		if (path === `/v1/pico/shared_chats/${CHAT}` && shared) return json(shared);

		return json({ error: { code: 'not_found', message: 'Not found' } }, 404);
	});
});

afterEach(() => {
	uiStore.shareChat = null;
	sharedChatsStore.sharedByMe = {};
	serverStore.props = null;
	chatStorageStore.location = ChatStorageLocation.BROWSER;
	settingsStore.config = previousConfig;
	vi.restoreAllMocks();
});

describe('Share menu', () => {
	it('adds one person and keeps the people who already have access', async () => {
		uiStore.toggleShareChat(CHAT, document.body);
		render(ShareChatMenu);

		const bob = page.getByRole('button', { name: 'Share with Bob' });

		await expect
			.element(page.getByRole('button', { name: 'Share with Cara' }))
			.toHaveAttribute('aria-pressed', 'true');
		await expect.element(bob).toHaveAttribute('aria-pressed', 'false');
		await bob.click();
		await expect.element(bob).toHaveAttribute('aria-pressed', 'true');
		expect(posts).toEqual([{ viewer_ids: ['cara', 'bob'] }]);
	});

	it('turns on and copies a link other devices can open, and turns it off', async () => {
		let copied = '';

		vi.spyOn(navigator.clipboard, 'write').mockImplementation(async ([item]) => {
			copied = await (await item.getType('text/plain')).text();
		});

		uiStore.toggleShareChat(CHAT, document.body);
		render(ShareChatMenu);

		await page.getByRole('button', { name: 'Copy link' }).click();
		// the test page is on localhost, so the link takes the server's network address
		await vi.waitFor(() => expect(copied).toBe(`http://192.168.1.20:11434/#/shared/${TOKEN}`));
		await page.getByRole('button', { name: 'Turn off link' }).click();
		await expect
			.element(page.getByRole('button', { name: 'Turn off link' }))
			.not.toBeInTheDocument();
		expect(posts).toEqual([{ link: true }, { link: false }]);
	});

	it('copies on a plain http address, where browsers have no clipboard API', async () => {
		let copied = '';

		vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(undefined as unknown as Clipboard);
		vi.spyOn(document, 'execCommand').mockImplementation(() => {
			copied = (document.activeElement as HTMLTextAreaElement).value;

			return true;
		});
		sharing.link_token = TOKEN;
		uiStore.toggleShareChat(CHAT, document.body);
		render(ShareChatMenu);

		await page.getByRole('button', { name: 'Copy link' }).click();
		await vi.waitFor(() => expect(copied).toContain(TOKEN));
	});

	it('offers no link when the admin turned links off', async () => {
		sharing.links_allowed = false;
		uiStore.toggleShareChat(CHAT, document.body);
		render(ShareChatMenu);

		await expect.element(page.getByText('Your Pico admin turned off links.')).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Copy link' })).not.toBeInTheDocument();
	});

	it('says sharing needs accounts, without asking the server', async () => {
		serverStore.props = { conversation_storage: false } as ApiLlamaCppServerProps;
		chatStorageStore.location = ChatStorageLocation.BROWSER;
		uiStore.toggleShareChat(CHAT, document.body);
		render(ShareChatMenu);

		await expect.element(page.getByText('Sharing needs user accounts.')).toBeVisible();
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});
});

describe('Shared chat', () => {
	it('shows the messages with no way to write, and follows new ones', async () => {
		const view = render(SharedChatHarness, {
			path: `/v1/pico/shared_chats/${CHAT}`,
			revision: 0
		});

		await expect.element(page.getByText('Shared by Alice. Read-only.')).toBeVisible();
		await expect.element(page.getByText('Which quote?')).toBeVisible();
		await expect.element(page.getByText('second')).toBeVisible();
		await expect.element(page.getByRole('textbox')).not.toBeInTheDocument();

		shared!.messages.push({ ...shared!.messages[0], id: 'q2', text: 'Why that one?' });
		await view.rerender({ revision: 1 });
		await expect.element(page.getByText('Why that one?')).toBeVisible();
	});

	it('clears the chat once sharing stops', async () => {
		const view = render(SharedChatHarness, {
			path: `/v1/pico/shared_chats/${CHAT}`,
			revision: 0
		});

		await expect.element(page.getByText('Which quote?')).toBeVisible();
		shared = null;
		await view.rerender({ revision: 1 });
		await expect.element(page.getByText("This chat isn't shared anymore")).toBeVisible();
		await expect.element(page.getByText('Which quote?')).not.toBeInTheDocument();
	});
});

describe('Shared with me', () => {
	it('lists chats at once and drops them for another account', async () => {
		sharedList = [{ id: CHAT, last_modified_ms: 1, name: 'Quotes', owner_name: 'Alice' }];
		await sharedChatsStore.load();
		expect(sharedChatsStore.chats.map((chat) => chat.id)).toEqual([CHAT]);

		settingsStore.config = { ...settingsStore.config, apiKey: '' };
		await sharedChatsStore.load();
		expect(sharedChatsStore.chats).toEqual([]);
	});
});

describe.runIf(IS_PICO_BUILD)('Shared by me', () => {
	const conversation: DatabaseConversation = {
		currNode: null,
		id: CHAT,
		lastModified: 1,
		name: 'Quotes'
	};

	beforeEach(async () => {
		await page.viewport(1280, 800);
	});

	it('shows who can read a chat beside its title, and updates when that changes', async () => {
		sharedByMe = [{ has_link: true, id: CHAT, people: [{ id: 'cara', name: 'Cara Diaz' }] }];
		await sharedChatsStore.load();
		const screen = render(PicoNavigationHarness, { conversation });
		const people = screen.getByRole('img', { name: 'Shared with Cara Diaz, anyone with the link' });

		await expect.element(people).toBeVisible();
		expect(people.element().textContent?.trim()).toBe('CD');

		sharedByMe = [];
		await sharedChatsStore.load();
		await expect.element(people).not.toBeInTheDocument();
	});

	it('counts the people who do not fit', async () => {
		const names = ['Ann', 'Bob', 'Cara', 'Dan', 'Eve'];

		sharedByMe = [{ has_link: false, id: CHAT, people: names.map((name) => ({ id: name, name })) }];
		await sharedChatsStore.load();
		const screen = render(PicoNavigationHarness, { conversation });
		const people = screen.getByRole('img', { name: `Shared with ${names.join(', ')}` });

		await expect.element(people).toBeVisible();
		expect(people.element().textContent?.replace(/\s/g, '')).toBe('AB+3');
	});
});

describe.runIf(IS_PICO_BUILD)('Share button', () => {
	it.each([
		{ height: 800, width: 1280 },
		{ height: 390, width: 844 }
	])('opens the menu right below itself at $width x $height', async ({ height, width }) => {
		const { activeConversation } = conversationsStore;
		const { loading } = serverStore;

		vi.spyOn(serverStore, 'fetch').mockResolvedValue(undefined);
		serverStore.loading = false;
		conversationsStore.activeConversation = {
			currNode: null,
			id: CHAT,
			lastModified: 1,
			name: 'Quotes'
		};
		await page.viewport(width, height);

		try {
			render(PicoChatScreenHarness);
			render(ShareChatMenu);
			const button = page.getByRole('button', { name: 'Share chat' });

			await button.click();
			await expect.element(page.getByRole('button', { name: 'Share with Bob' })).toBeVisible();
			const menu = document.querySelector('[data-slot="popover-content"]')!;

			await Promise.all(menu.getAnimations().map((animation) => animation.finished));
			const from = button.element().getBoundingClientRect();
			const box = menu.getBoundingClientRect();
			const arrow = menu.querySelector('[data-arrow]')!.getBoundingClientRect();

			expect(box.top).toBeGreaterThanOrEqual(from.bottom);
			expect(box.top - from.bottom).toBeLessThan(16);
			expect(Math.abs((arrow.left + arrow.right - from.left - from.right) / 2)).toBeLessThan(2);
			expect(box.right).toBeLessThanOrEqual(width);
			expect(box.bottom).toBeLessThanOrEqual(height);
		} finally {
			conversationsStore.activeConversation = activeConversation;
			serverStore.loading = loading;
		}
	});
});
