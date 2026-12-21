<script lang="ts">
	import ChatMessageHighlights from './ChatMessageHighlights.svelte';
	import LazyChatMessage from './LazyChatMessage.svelte';
	import PicoInlineError from './PicoInlineError.svelte';
	import { page } from '$app/state';
	import { ChatMessageUserPending } from '$lib/components/app';
	import { IS_PICO_BUILD, LANDING_EAGER_ROWS } from '$lib/constants';
	import { MessageRole } from '$lib/enums';
	import { RouterService } from '$lib/services/router.service';
	import { agenticStore, chatStore, conversationsStore, settingsStore } from '$lib/stores';
	import type { ChatMessageActions } from '$lib/types';
	import {
		buildSiblingInfoMap,
		copyToClipboard,
		formatMessageForClipboard,
		hasAgenticContent
	} from '$lib/utils';

	interface Props {
		messages?: DatabaseMessage[];
		/** Gets a highlighted passage as a Markdown quote, for the composer (Pico) */
		onAskAbout?: (quote: string) => void;
		onMessagesReady?: (messageCount: number, target?: string) => void;
	}

	let { messages = [], onAskAbout, onMessagesReady }: Props = $props();

	let listElement = $state<HTMLElement>();

	let allConversationMessages = $state<DatabaseMessage[]>([]);

	const currentConfig = settingsStore.config;

	const chatActions: ChatMessageActions = {
		confirmSearch: async (message, decision) => {
			await chatStore.confirmSearch(message, decision);
			refreshAllMessages();
		},

		continueAssistantMessage: async (message: DatabaseMessage) => {
			await chatStore.continueAssistantMessage(message.id);
			refreshAllMessages();
		},

		copy: async (message: DatabaseMessage, contentOverride?: string) => {
			const asPlainText = Boolean(currentConfig.copyTextAttachmentsAsPlainText);
			const clipboardContent = formatMessageForClipboard(
				contentOverride ?? message.content,
				message.extra,
				asPlainText
			);

			await copyToClipboard(clipboardContent, 'Message copied to clipboard');
		},

		delete: async (message: DatabaseMessage) => {
			await chatStore.deleteMessage(message.id);
			refreshAllMessages();
		},

		editUserMessagePreserveResponses: async (
			message: DatabaseMessage,
			newContent: string,
			newExtras?: DatabaseMessageExtra[],
			ifVersion?: number
		) => {
			// in-place edit: the store already updated activeMessages and no
			// branch is created, so sibling info stays valid without a refetch
			await chatStore.editUserMessagePreserveResponses(
				message.id,
				newContent,
				newExtras,
				ifVersion
			);
		},

		editWithBranching: async (
			message: DatabaseMessage,
			newContent: string,
			newExtras?: DatabaseMessageExtra[],
			ifVersion?: number
		) => {
			await chatStore.editMessageWithBranching(message.id, newContent, newExtras, ifVersion);
			refreshAllMessages();
		},

		editWithReplacement: async (
			message: DatabaseMessage,
			newContent: string,
			shouldBranch: boolean,
			ifVersion?: number
		) => {
			await chatStore.editAssistantMessage(message.id, newContent, shouldBranch, ifVersion);

			// only a branch changes sibling info; an in-place edit already
			// landed in activeMessages
			if (shouldBranch) refreshAllMessages();
		},

		forkConversation: async (
			message: DatabaseMessage,
			options: { name: string; includeAttachments: boolean }
		) => {
			await conversationsStore.forkConversation(message.id, options);
		},

		navigateToSibling: async (siblingId: string) => {
			await conversationsStore.navigateToSibling(siblingId);
		},

		regenerateCompaction: async (message: DatabaseMessage) => {
			await chatStore.regenerateCompaction(message.id);
			refreshAllMessages();
		},

		regenerateWithBranching: async (
			message: DatabaseMessage,
			modelOverride?: string,
			searchDeeper?: boolean
		) => {
			await chatStore.regenerateMessageWithBranching(message.id, modelOverride, searchDeeper);
			refreshAllMessages();
		}
	};

	function refreshAllMessages() {
		const conversation = conversationsStore.activeConversation;

		if (conversation) {
			// reuse the array loadConversation just read, when present; branch
			// actions fall through to a fresh fetch
			const preloaded = conversationsStore.consumeLastLoadedMessages(conversation.id);

			if (preloaded) {
				allConversationMessages = preloaded;
			} else {
				conversationsStore.getConversationMessages(conversation.id).then((messages) => {
					if (conversationsStore.activeConversation?.id === conversation.id) {
						allConversationMessages = messages;
					}
				});
			}
		} else {
			allConversationMessages = [];
		}
	}

	// Refresh messages whenever the active conversation changes
	$effect(() => {
		if (conversationsStore.activeConversation) {
			refreshAllMessages();
		}
	});

	$effect(() => {
		void allConversationMessages;

		onMessagesReady?.(displayMessages.length, targetRow);
	});

	// A final assistant reply can share a single displayed row with its tool calls.
	const targetRow = $derived.by(() => {
		if (!IS_PICO_BUILD) return;

		const id = RouterService.citedMessage(page.url.hash);

		if (!id) return;

		return displayMessages.find(
			(row) => row.message.id === id || row.toolMessages.some((m) => m.id === id)
		)?.message.id;
	});

	let siblingInfoByMessageId = $derived(buildSiblingInfoMap(allConversationMessages));

	let displayMessages = $derived.by(() => {
		if (!messages.length) {
			return [];
		}

		const filteredMessages =
			IS_PICO_BUILD || currentConfig.showSystemMessage
				? messages
				: messages.filter((msg) => msg.type !== MessageRole.SYSTEM);
		// Build display entries, grouping agentic sessions into single entries.
		// An agentic session = assistant(with tool_calls) → tool → assistant → tool → ... → assistant(final)
		const result: Array<{
			message: DatabaseMessage;
			toolMessages: DatabaseMessage[];
			isLastAssistantMessage: boolean;
			isLastUserMessage: boolean;
			nextAssistantMessage: DatabaseMessage | null;
			siblingInfo: ChatMessageSiblingInfo;
		}> = [];

		for (let i = 0; i < filteredMessages.length; i++) {
			const msg = filteredMessages[i];

			// Skip tool messages - they're grouped with preceding assistant
			if (msg.role === MessageRole.TOOL) continue;

			const toolMessages: DatabaseMessage[] = [];

			if (msg.role === MessageRole.ASSISTANT && hasAgenticContent(msg)) {
				let j = i + 1;

				// a message a scheduled task posted starts an entry of its own
				while (j < filteredMessages.length) {
					const next = filteredMessages[j];

					if (next.role === MessageRole.TOOL) {
						toolMessages.push(next);

						j++;
					} else if (
						next.role === MessageRole.ASSISTANT &&
						!next.scheduledTask &&
						!next.crossChat
					) {
						toolMessages.push(next);

						j++;
					} else {
						break;
					}
				}

				i = j - 1;
			} else if (msg.role === MessageRole.ASSISTANT) {
				let j = i + 1;

				while (j < filteredMessages.length && filteredMessages[j].role === MessageRole.TOOL) {
					toolMessages.push(filteredMessages[j]);
					j++;
				}
			}

			const siblingInfo = siblingInfoByMessageId.get(msg.id) ?? {
				currentIndex: 0,
				message: msg,
				siblingIds: [msg.id],
				totalSiblings: 1
			};

			result.push({
				isLastAssistantMessage: false,
				isLastUserMessage: false,
				message: msg,
				nextAssistantMessage: null,
				siblingInfo,
				toolMessages
			});
		}

		let lastAssistantIdx = -1;

		for (let i = result.length - 1; i >= 0; i--) {
			if (result[i].message.role === MessageRole.ASSISTANT) {
				result[i].isLastAssistantMessage = true;
				lastAssistantIdx = i;

				break;
			}
		}

		if (lastAssistantIdx > 0 && result[lastAssistantIdx - 1].message.role === MessageRole.USER) {
			result[lastAssistantIdx - 1].isLastUserMessage = true;
		}

		for (let i = 0; i < result.length; i++) {
			if (result[i].message.role !== MessageRole.USER) continue;

			for (let j = i + 1; j < result.length; j++) {
				if (result[j].message.role === MessageRole.ASSISTANT) {
					result[i].nextAssistantMessage = result[j].message;

					break;
				}
			}
		}

		return result;
	});
	const responseError = $derived(
		IS_PICO_BUILD && conversationsStore.activeConversation
			? chatStore.getResponseError(conversationsStore.activeConversation.id)
			: null
	);
	const errorEntryId = $derived(
		responseError?.messageId
			? displayMessages.find(
					(entry) =>
						entry.message.id === responseError.messageId ||
						entry.toolMessages.some((message) => message.id === responseError.messageId)
				)?.message.id
			: null
	);

	async function retryError() {
		const error = responseError;

		if (
			!error?.conversationId ||
			chatStore.isLoading ||
			error.conversationId !== conversationsStore.activeConversation?.id
		)
			return;

		chatStore.dismissResponseError(error.conversationId);

		if (error.operation === 'compaction') await chatStore.compactConversation();
		else if (error.messageId) {
			const message = messages.find(
				(message) => message.id === error.messageId && message.convId === error.conversationId
			);

			if (message) await chatActions.regenerateWithBranching(message);
		}
	}

	async function summarizeAfterError() {
		if (!responseError || chatStore.isLoading) return;

		chatStore.dismissResponseError(responseError.conversationId!);
		await chatStore.compactConversation();
	}

	function dismissResponseError() {
		if (responseError?.conversationId) chatStore.dismissResponseError(responseError.conversationId);
	}
</script>

<!-- Re-created per conversation, so each one starts from fresh rows that
     mount eagerly at its bottom. -->
{#key conversationsStore.activeConversation?.id ?? 'new'}
	<div bind:this={listElement} class="chat-messages">
		{#each displayMessages as { isLastAssistantMessage, isLastUserMessage, message, nextAssistantMessage, siblingInfo, toolMessages }, index (message.id)}
			<LazyChatMessage
				{chatActions}
				class="mx-auto mt-12 w-full max-w-3xl"
				eager={message.id === targetRow || index >= displayMessages.length - LANDING_EAGER_ROWS}
				{isLastAssistantMessage}
				{isLastUserMessage}
				{message}
				{nextAssistantMessage}
				{siblingInfo}
				{toolMessages}
			/>

			{#if responseError && errorEntryId === message.id}
				<PicoInlineError
					disabled={chatStore.isLoading}
					error={responseError}
					onDismiss={dismissResponseError}
					onRetry={retryError}
					onSummarize={chatStore.canCompact(messages) ? summarizeAfterError : undefined}
				/>
			{/if}
		{/each}

		{#if responseError && !responseError.messageId}
			<PicoInlineError
				disabled={chatStore.isLoading}
				error={responseError}
				onDismiss={dismissResponseError}
				onRetry={responseError.operation === 'compaction' ? retryError : undefined}
				onSummarize={chatStore.canCompact(messages) ? summarizeAfterError : undefined}
			/>
		{/if}

		{#if conversationsStore.activeConversation && agenticStore.getPendingSteeringMessageContent(conversationsStore.activeConversation!.id)}
			{@const convId = conversationsStore.activeConversation!.id}
			{@const pendingContent = agenticStore.getPendingSteeringMessageContent(convId)}

			{#if pendingContent}
				<ChatMessageUserPending
					class="mx-auto mt-12 w-full max-w-[48rem]"
					content={pendingContent}
					extras={agenticStore.getPendingSteeringMessageExtras(convId)}
					onDelete={() => agenticStore.clearSteeringMessage(convId)}
					onEdit={(newContent, extras) =>
						agenticStore.injectSteeringMessage(convId, newContent, extras)}
					onSendImmediately={() => chatStore.abortCurrentFlow(convId)}
				/>
			{/if}
		{:else if conversationsStore.activeConversation && chatStore.getPendingMessageContent(conversationsStore.activeConversation!.id)}
			{@const convId = conversationsStore.activeConversation!.id}
			{@const pendingContent = chatStore.getPendingMessageContent(convId)}

			{#if pendingContent}
				<ChatMessageUserPending
					class="mx-auto mt-12 w-full max-w-[48rem]"
					content={pendingContent}
					extras={chatStore.getPendingMessageExtras(convId)}
					onDelete={() => chatStore.clearPendingMessage(convId)}
					onEdit={(newContent, extras) =>
						chatStore.injectPendingMessage(convId, newContent, extras)}
					onSendImmediately={() => chatStore.abortCurrentFlow(convId)}
				/>
			{/if}
		{/if}
	</div>

	{#if IS_PICO_BUILD}
		<ChatMessageHighlights {messages} onAsk={onAskAbout} root={listElement} />
	{/if}
{/key}

<style>
	/* Compositor-friendly opacity fade; the keyed block re-creates the list per
	 * conversation, so the animation plays on every navigation into a chat. */
	.chat-messages {
		animation: chat-messages-fade-in 150ms ease-out;
	}

	@keyframes chat-messages-fade-in {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.chat-messages {
			animation: none;
		}
	}
</style>
