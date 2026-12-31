<script lang="ts">
	import ChatMessagePicoToolFile from './ChatMessages/ChatMessagePicoToolFile.svelte';
	import { ChatMessageUserBubble, MarkdownContent } from '$lib/components/app';
	import { Button } from '$lib/components/ui/button';
	import { readSharedChat, type SharedChatContent } from '$lib/services/shared-chats';
	import { isAbortError } from '$lib/utils/abort';
	import { ApiError } from '$lib/utils/api-fetch';
	import { inlineWebCitations } from '$lib/utils/pico-web-citations';
	import type { Snippet } from 'svelte';

	interface Props {
		/** Leaves room for the button that opens the sidebar on a phone. */
		besideSidebar?: boolean;
		/** What a reader can do next, under the last message. */
		footer: Snippet<[SharedChatContent]>;
		/** Runs when the chat is not shared anymore. */
		onEnded?: () => void;
		/** The chat's API path: one shared with this account, or a share link's. */
		path: string;
		/** The chat is read again whenever this changes. */
		revision: number;
	}

	let { besideSidebar = false, footer, onEnded, path, revision }: Props = $props();

	let chat = $state.raw<SharedChatContent>();
	let shownPath = '';
	let problem = $state<'denied' | 'ended' | 'unreachable' | null>(null);
	let attempt = $state(0);

	$effect(() => {
		void revision;
		void attempt;

		const current = path;
		const controller = new AbortController();

		if (shownPath !== current) {
			chat = undefined;
			problem = null;
			shownPath = current;
		}

		readSharedChat(current, controller.signal)
			.then((read) => {
				if (controller.signal.aborted) return;

				chat = read;
				problem = null;
			})
			.catch((error) => {
				if (controller.signal.aborted || isAbortError(error)) return;

				if (error instanceof ApiError && error.status === 404) {
					// nothing of the chat stays on screen once sharing stops
					chat = undefined;
					problem = 'ended';
					onEnded?.();
				} else if (error instanceof ApiError && [401, 403].includes(error.status)) {
					chat = undefined;
					problem = 'denied';
				} else {
					problem = 'unreachable';
				}
			});

		return () => controller.abort();
	});
</script>

<svelte:head>
	<title>{chat?.name || 'Shared chat'}</title>
</svelte:head>

<main class="mx-auto flex min-h-dvh w-full max-w-[48rem] flex-col px-4 pb-8">
	{#if chat}
		<header
			class={[
				'sticky top-0 z-[5] -mx-4 bg-background/95 px-4 py-3 backdrop-blur-sm',
				besideSidebar && 'max-md:pl-14'
			]}
		>
			<h1 class="truncate text-base font-semibold">{chat.name || 'Untitled chat'}</h1>

			<p class="truncate text-sm text-muted-foreground">Shared by {chat.owner_name}. Read-only.</p>
		</header>
	{/if}

	{#if problem === 'ended'}
		<div class="m-auto max-w-sm text-center" role="status">
			<h1 class="text-lg font-semibold">This chat isn't shared anymore</h1>

			<p class="mt-2 text-sm text-muted-foreground">
				Its owner stopped sharing it, or the link is wrong. Ask them to share it again.
			</p>
		</div>
	{:else if problem === 'denied'}
		<div class="m-auto max-w-sm text-center" role="status">
			<h1 class="text-lg font-semibold">You can't open this chat</h1>

			<p class="mt-2 text-sm text-muted-foreground">
				Pico no longer accepts your access key. Ask your admin for a new one.
			</p>
		</div>
	{:else if problem === 'unreachable'}
		<div
			class={[
				'flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm',
				!chat && 'm-auto'
			]}
			role="status"
		>
			<span>Pico can't be reached. {chat ? 'New messages may be missing.' : ''}</span>

			<Button onclick={() => attempt++} size="sm" variant="outline">Try again</Button>
		</div>
	{:else if !chat}
		<p class="m-auto text-sm text-muted-foreground" role="status">Loading chat...</p>
	{/if}

	{#if chat}
		<div class="flex flex-1 flex-col gap-6 py-4">
			{#each chat.messages as message (message.id)}
				{#if message.role === 'user'}
					<div
						aria-label="Message from {chat.owner_name}"
						class="flex flex-col items-end"
						role="group"
					>
						<ChatMessageUserBubble attachments={message.attachments} content={message.text} />
					</div>
				{:else}
					<div aria-label="Answer from Pico" class="min-w-0 space-y-3" role="group">
						{#if message.text.trim()}
							<MarkdownContent
								attachments={message.attachments}
								content={inlineWebCitations(
									{ annotations: message.annotations, content: message.text },
									message.text
								)}
							/>
						{/if}

						{#each message.files as file (file.id)}
							<ChatMessagePicoToolFile
								contentPath="{path}/files/{encodeURIComponent(file.id)}/content"
								{file}
							/>
						{/each}
					</div>
				{/if}
			{:else}
				<p class="m-auto text-sm text-muted-foreground">No messages yet.</p>
			{/each}
		</div>

		<footer class="border-t border-border/50 pt-4 text-center text-sm text-muted-foreground">
			{@render footer(chat)}
		</footer>
	{/if}
</main>
