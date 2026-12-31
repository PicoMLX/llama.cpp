<script lang="ts">
	import { Check, Link, Loader2, Unlink } from '@lucide/svelte';
	import { base } from '$app/paths';
	import { PersonInitials } from '$lib/components/app';
	import * as Drawer from '$lib/components/ui/drawer';
	import * as Popover from '$lib/components/ui/popover';
	import { ROUTES, UI_DATA_ATTRS } from '$lib/constants';
	import {
		chatStorageStore,
		conversationsStore,
		deviceStore,
		serverStore,
		sharedChatsStore,
		uiStore
	} from '$lib/stores';
	import { copyToClipboard } from '$lib/utils';
	import { Popover as PopoverPrimitive } from 'bits-ui';

	const chatId = $derived(uiStore.shareChat?.id ?? null);
	const anchor = $derived(uiStore.shareChat?.anchor ?? null);
	const name = $derived(
		conversationsStore.conversations.find((chat) => chat.id === chatId)?.name ??
			conversationsStore.activeConversation?.name
	);
	const accounts = $derived(serverStore.props?.conversation_storage === true);
	const sharing = $derived(chatId ? sharedChatsStore.sharing[chatId] : undefined);
	const onThisMac = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
	/** Changes run one after another. */
	let changes: Promise<void> = Promise.resolve();
	let problem = $state('');

	$effect(() => {
		void chatId;

		problem = '';
	});

	// read again on every notice: a change sends everyone who has access, so it must not start from an old list
	$effect(() => {
		const id = chatId;

		void sharedChatsStore.revision;

		if (!id || !chatStorageStore.isServer) return;

		sharedChatsStore.loadSharing(id).catch((error: unknown) => show(error));
	});

	function close(open: boolean) {
		if (!open) uiStore.shareChat = null;
	}

	function show(error: unknown) {
		problem = error instanceof Error ? error.message : String(error);
	}

	/** Saves a change once the ones before it are saved; `next` reads who has access then, so none is undone. */
	function change(
		id: string,
		next: () => { viewer_ids?: string[]; link?: boolean }
	): Promise<void> {
		problem = '';
		changes = changes.then(async () => {
			try {
				await sharedChatsStore.changeSharing(id, next());
			} catch (error) {
				if (chatId === id) show(error);
			}
		});

		return changes;
	}

	function setAccess(id: string, personId: string, access: boolean) {
		void change(id, () => {
			const others = (sharedChatsStore.sharing[id]?.people ?? [])
				.filter((person) => person.has_access && person.id !== personId)
				.map((person) => person.id);

			return { viewer_ids: access ? [...others, personId] : others };
		});
	}

	/** The chat's link, turned on first when it isn't yet. The menu may show another chat by then. */
	async function linkUrl(id: string): Promise<string> {
		// one of them may turn the link off
		await changes;

		if (!sharedChatsStore.sharing[id]?.link_token) await change(id, () => ({ link: true }));

		const linked = sharedChatsStore.sharing[id];

		if (!linked?.link_token) throw new Error('The link is off');

		// a link made on the Mac itself must not say localhost, which is another device to whoever opens it
		const origin = (onThisMac && linked.lan_url) || location.origin;

		return `${origin}${base}/${ROUTES.SHARE_LINK}/${linked.link_token}`;
	}

	function copyLink() {
		if (!chatId) return;

		void copyToClipboard(linkUrl(chatId), 'Link copied', "Couldn't copy the link. Try again.");
	}
</script>

{#if deviceStore.isMobile}
	<Drawer.Root bind:open={() => chatId !== null, close}>
		<Drawer.Content aria-label="Share chat">
			<div class="flex flex-col gap-3 overflow-y-auto p-4">{@render content()}</div>
		</Drawer.Content>
	</Drawer.Root>
{:else}
	<Popover.Root bind:open={() => chatId !== null, close}>
		<Popover.Content
			aria-label="Share chat"
			class="w-80 rounded-2xl p-0 text-sm shadow-xl"
			customAnchor={anchor}
			side={anchor?.hasAttribute(UI_DATA_ATTRS.CONVERSATION_ROW) ? 'right' : 'bottom'}
		>
			<!-- the arrow stays outside what scrolls when a sideways phone is too low for the menu -->
			<div
				class="flex max-h-[calc(var(--bits-popover-content-available-height)-1rem)] flex-col gap-3 overflow-y-auto p-3"
			>
				{@render content()}
			</div>

			<PopoverPrimitive.Arrow
				class="text-popover drop-shadow-[0_1px_0_var(--border)]"
				height={8}
				width={18}
			/>
		</Popover.Content>
	</Popover.Root>
{/if}

{#snippet content()}
	<div class="px-1">
		<p class="truncate font-semibold">{name || 'Untitled chat'}</p>

		{#if accounts && chatStorageStore.isServer}
			<p class="text-xs text-muted-foreground">Others can follow along, but not reply.</p>
		{/if}
	</div>

	{#if !accounts}
		<div class="px-1">
			<p class="font-medium">Sharing needs user accounts.</p>

			<p class="mt-1 text-muted-foreground">
				{onThisMac
					? 'In the Pico app on this Mac, open Settings and invite people under People. Sign-in is turned on under Advanced.'
					: 'Ask your Pico admin to turn them on.'}
			</p>
		</div>
	{:else if !chatStorageStore.isServer}
		<p class="px-1 text-muted-foreground">
			This chat is kept in this browser only. Chats kept on Pico Server can be shared.
		</p>
	{:else if sharing}
		{#if sharing.people.length}
			<ul class="grid max-h-60 grid-cols-4 gap-1 overflow-y-auto border-t border-border/50 pt-3">
				{#each sharing.people as person (person.id)}
					<li>
						<button
							aria-label="Share with {person.name}"
							aria-pressed={person.has_access}
							class="flex w-full cursor-pointer flex-col items-center gap-1 rounded-lg p-1.5 transition-colors hover:bg-foreground/5"
							onclick={() => chatId && setAccess(chatId, person.id, !person.has_access)}
							title={person.email}
							type="button"
						>
							<span class="relative">
								<PersonInitials class="size-11 text-sm" name={person.name} />

								{#if person.has_access}
									<span
										class="absolute -right-0.5 -bottom-0.5 grid size-4.5 place-items-center rounded-full border-2 border-popover bg-blue-600 text-white"
									>
										<Check class="size-2.5" strokeWidth={4} />
									</span>
								{/if}
							</span>

							<span class="line-clamp-2 w-full text-center text-[11px] leading-tight break-words"
								>{person.name}</span
							>
						</button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="border-t border-border/50 px-1 pt-3 text-muted-foreground">
				No one else has an account on this server yet.
			</p>
		{/if}

		<div class="overflow-hidden rounded-xl bg-foreground/5">
			{#if sharing.links_allowed}
				<button
					class="flex min-h-11 w-full cursor-pointer items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-foreground/5"
					onclick={copyLink}
					type="button"
				>
					<span class="min-w-0 flex-1">
						<span class="block">Copy link</span>

						<span class="block text-xs text-muted-foreground"
							>{sharing.link_token
								? 'Anyone on your network with the link can read this chat.'
								: 'Lets anyone on your network with the link read this chat, without an account.'}</span
						>
					</span>

					<Link class="size-4 shrink-0" />
				</button>
			{:else}
				<p class="px-3 py-2.5 text-muted-foreground">Your Pico admin turned off links.</p>
			{/if}

			{#if sharing.link_token}
				<button
					class="flex min-h-11 w-full cursor-pointer items-center gap-3 border-t border-border/50 px-3 text-left text-destructive transition-colors hover:bg-foreground/5"
					onclick={() => chatId && void change(chatId, () => ({ link: false }))}
					type="button"
				>
					<span class="flex-1">Turn off link</span>

					<Unlink class="size-4 shrink-0" />
				</button>
			{/if}
		</div>

		{#if sharing.link_token && sharing.links_allowed && onThisMac && !sharing.lan_url}
			<p class="px-1 text-xs">
				Only this Mac can open the link now. Turn on network access in the Pico app to let others
				in.
			</p>
		{/if}

		<p class="px-1 text-xs text-muted-foreground">
			They see attachments and new messages too. Answers may quote private documents.
		</p>
	{:else if !problem}
		<Loader2 aria-label="Loading" class="mx-auto size-5 animate-spin" />
	{/if}

	{#if problem}
		<p class="px-1 text-destructive" role="alert">{problem}</p>
	{/if}
{/snippet}
