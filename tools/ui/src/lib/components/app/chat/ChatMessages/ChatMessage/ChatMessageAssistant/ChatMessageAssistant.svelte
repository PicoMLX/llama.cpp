<script lang="ts">
	import PicoDocumentReferences from '../../PicoDocumentReferences.svelte';
	import PicoSearchConfirmation from '../../PicoSearchConfirmation.svelte';
	import { Forward } from '@lucide/svelte';
	import {
		ChatMessageActionIcons,
		ChatMessageAgenticContent,
		ChatMessageAssistantModel,
		ChatMessageAssistantProcessingInfo,
		ChatMessageAssistantRawOutput,
		ChatMessageAssistantScheduledTask,
		ChatMessageAssistantStatistics,
		ChatMessageContextMenu,
		ChatMessageEditForm
	} from '$lib/components/app';
	import { IS_PICO_BUILD } from '$lib/constants/app.constants';
	import { getChatMessageEditContext } from '$lib/contexts';
	import { MessageRole } from '$lib/enums';
	import { useProcessingState } from '$lib/hooks/use-processing-state.svelte';
	import { RouterService } from '$lib/services/router.service';
	import {
		agenticStore,
		chatStore,
		conversationsStore,
		modelsStore,
		serverStore,
		settingsStore
	} from '$lib/stores';
	import type { ChatMessageActions } from '$lib/types';
	import { modelLoadProgressText } from '$lib/utils';
	import { hasAgenticContent } from '$lib/utils';
	import { documentSearchForAnswer, hasPrivateEvidence } from '$lib/utils/pico-document-search';

	interface Props {
		class?: string;
		isLastAssistantMessage?: boolean;
		message: DatabaseMessage;
		toolMessages?: DatabaseMessage[];
		onConfirmSearch?: ChatMessageActions['confirmSearch'];
		onContinue?: () => void;
		onRegenerate: (modelOverride?: string, searchDeeper?: boolean) => void;
		textareaElement?: HTMLTextAreaElement;
	}

	let {
		class: className = '',
		isLastAssistantMessage = false,
		message,
		onConfirmSearch,
		onContinue,
		onRegenerate,
		textareaElement = $bindable(),
		toolMessages = []
	}: Props = $props();

	let expanded = $state(false);
	let forwardedText = $state<HTMLParagraphElement>();
	let overflows = $state(false);
	$effect(() => {
		const text = forwardedText;

		if (!text) return;

		const observer = new ResizeObserver(() => {
			if (!expanded) overflows = text.scrollHeight > text.clientHeight;
		});

		observer.observe(text);

		return () => observer.disconnect();
	});

	const sourceChat = $derived(
		message.crossChat &&
			conversationsStore.conversations.find((c) => c.id === message.crossChat?.sourceId)
	);

	// Get edit context
	const editCtx = getChatMessageEditContext();

	const isAgentic = $derived(hasAgenticContent(message, toolMessages));
	const processingState = useProcessingState();

	let currentConfig = $derived(settingsStore.config);
	let isRouter = $derived(serverStore.isRouterMode);

	let showRawOutput = $state(false);

	let displayedModel = $derived(message.model ?? null);

	let isCurrentlyLoading = $derived(chatStore.isLoading);
	let isStreaming = $derived(chatStore.isStreaming());
	let hasNoContent = $derived(!message?.content?.trim());
	let isActivelyProcessing = $derived(isCurrentlyLoading || isStreaming);
	// A compaction summary reports its own progress on the compaction row, so
	// this turn stays quiet while it runs instead of duplicating the indicator.
	let isCompacting = $derived(chatStore.isCompacting(message.convId));
	let streamingResponseId = $derived(
		(agenticStore.isRunning(message.convId)
			? agenticStore.getFlowRootMessageId(message.convId)
			: null) ?? chatStore.getChatStreaming(message.convId)?.messageId
	);
	let responseTargetId = $derived(
		streamingResponseId ?? conversationsStore.activeMessages.at(-1)?.id
	);
	let isResponseGenerating = $derived(
		(Boolean(streamingResponseId) || isLastAssistantMessage) &&
			!isCompacting &&
			(!responseTargetId ||
				responseTargetId === message.id ||
				toolMessages.some((toolMessage) => toolMessage.id === responseTargetId)) &&
			(chatStore.isChatLoadingInternal(message.convId) ||
				agenticStore.isRunning(message.convId) ||
				chatStore.activity.isRemote(message.convId))
	);
	let hasDecodedOutput = $derived(
		Boolean(message.content || message.reasoningContent) || isAgentic
	);

	const searchConfirmation = $derived(
		IS_PICO_BUILD &&
			isLastAssistantMessage &&
			!isResponseGenerating &&
			!isActivelyProcessing &&
			!showRawOutput &&
			!editCtx.isEditing &&
			!message.crossChat &&
			!message.scheduledTask &&
			serverStore.supportsSearchSource('web') &&
			serverStore.supportsSearchSource('documents') &&
			conversationsStore.preferences.canSearch('web') &&
			conversationsStore.preferences.canSearch('documents')
			? chatStore.getSearchConfirmation(message)?.confirmation
			: undefined
	);

	const documentSearch = $derived(
		IS_PICO_BUILD &&
			message.timestamp &&
			!isResponseGenerating &&
			!showRawOutput &&
			!editCtx.isEditing
			? documentSearchForAnswer(message, toolMessages)
			: undefined
	);
	const canSearchDeeper = $derived.by(() => {
		const source = documentSearch?.retrySource;

		if (
			!source ||
			!serverStore.supportsSearchSource(source) ||
			!conversationsStore.preferences.canSearch(source)
		)
			return false;

		const path = conversationsStore.activeMessages;
		const parent = path.findIndex(
			(item) => item.id === message.parent && item.role === MessageRole.USER && !item.isSynthetic
		);

		return parent >= 0 && (source !== 'web' || !path.slice(0, parent + 1).some(hasPrivateEvidence));
	});

	// during a router auto-load the message has no model yet: target the model frozen in the
	// persisted stream state (survives a reload), then fall back to the dropdown selection
	let loadTargetModel = $derived(
		message.model ?? chatStore.getResumeModel(message.convId) ?? modelsStore.selectedModelName
	);
	let modelLoadProgress = $derived(
		isRouter && loadTargetModel ? modelsStore.status.getLoadProgress(loadTargetModel) : null
	);
	let modelLoadingText = $derived(modelLoadProgressText(modelLoadProgress));

	let showProcessingInfoTop = $derived(
		message?.role === MessageRole.ASSISTANT &&
			isActivelyProcessing &&
			!isCompacting &&
			hasNoContent &&
			!isAgentic &&
			(!IS_PICO_BUILD || !hasDecodedOutput) &&
			isLastAssistantMessage
	);

	let showProcessingInfoBottom = $derived(
		!IS_PICO_BUILD &&
			message?.role === MessageRole.ASSISTANT &&
			isActivelyProcessing &&
			!isCompacting &&
			(!hasNoContent || isAgentic) &&
			isLastAssistantMessage
	);

	let assistantEl: HTMLDivElement | undefined = $state();
	let lastUserMessageHeight = $state(0);
	let assistantMarginTop = $state(0);

	// The measured CSS vars feed the :last-child min-height rule only, so only
	// the last assistant message needs them. Reading isLastAssistantMessage
	// here also re-runs the effect when this message stops being the last.
	$effect(() => {
		if (!assistantEl || !isLastAssistantMessage) return;

		assistantMarginTop = Math.round(parseFloat(getComputedStyle(assistantEl).marginTop));

		const chatMessageEl = assistantEl.closest('.chat-message');
		const previousChatMessage = chatMessageEl?.previousElementSibling;
		const userMessageEl = previousChatMessage?.querySelector(
			'.chat-message-user'
		) as HTMLElement | null;

		if (!previousChatMessage || !userMessageEl) {
			lastUserMessageHeight = 0;

			return;
		}

		// a first exchange opened only by synthetic rows (e.g. the working
		// directory notice) must fit the screen as well, so they count as part
		// of the user turn; real earlier messages still scroll away above it
		const leadingRows: Element[] = [];

		for (
			let row = previousChatMessage.previousElementSibling;
			row;
			row = row.previousElementSibling
		) {
			leadingRows.unshift(row);
		}

		const leadingRowsAreSynthetic =
			leadingRows.length > 0 &&
			leadingRows.every((row) => row.classList.contains('chat-message--synthetic'));
		const updateHeight = () => {
			const rect = userMessageEl.getBoundingClientRect();
			const marginTop = Math.round(parseFloat(getComputedStyle(userMessageEl).marginTop));
			const leadingHeight = leadingRowsAreSynthetic
				? previousChatMessage.getBoundingClientRect().top -
					leadingRows[0].getBoundingClientRect().top
				: 0;

			lastUserMessageHeight = Math.round(rect.height + marginTop + leadingHeight);
		};

		updateHeight();

		const resizeObserver = new ResizeObserver(updateHeight);

		resizeObserver.observe(userMessageEl);

		if (leadingRowsAreSynthetic) {
			for (const row of leadingRows) resizeObserver.observe(row);
		}

		return () => {
			resizeObserver.disconnect();
		};
	});

	$effect(() => {
		if (showProcessingInfoTop || showProcessingInfoBottom) {
			processingState.startMonitoring();
		}
	});
</script>

<div
	bind:this={assistantEl}
	class:failed-run={message.scheduledTask?.isFailure}
	style:--assistant-margin-top={assistantMarginTop > 0 ? `${assistantMarginTop}px` : undefined}
	style:--last-user-message-height={lastUserMessageHeight > 0
		? `${lastUserMessageHeight}px`
		: undefined}
	aria-label="Assistant message with actions"
	class="chat-message-assistant text-md group w-full leading-7.5 {className}"
	role="group"
>
	{#if message.scheduledTask}
		<ChatMessageAssistantScheduledTask task={message.scheduledTask} />
	{/if}

	{#if showProcessingInfoTop}
		<ChatMessageAssistantProcessingInfo {modelLoadingText} position="top" {processingState} />
	{/if}

	{#if message.crossChat && !editCtx.isEditing}
		<div class="ml-auto w-fit max-w-[90%]">
			<div class="mb-1 flex items-center justify-end gap-1 text-sm text-muted-foreground">
				<Forward aria-hidden="true" class="size-4 shrink-0" />
				Sent by Pico from
				{#if sourceChat}
					<a class="truncate text-primary hover:underline" href={RouterService.chat(sourceChat.id)}
						>{sourceChat.name || message.crossChat.sourceTitle}</a
					>
				{:else}
					<span class="truncate">{message.crossChat.sourceTitle}</span>
				{/if}
			</div>

			<div class="rounded-3xl bg-muted px-5 py-3">
				<p
					bind:this={forwardedText}
					class:line-clamp-3={!expanded}
					class="whitespace-pre-wrap wrap-anywhere"
				>
					{message.content}
				</p>

				{#if overflows || expanded}
					<button
						aria-expanded={expanded}
						class="mt-1 text-sm font-medium hover:underline"
						onclick={() => (expanded = !expanded)}
						type="button"
					>
						{expanded ? 'Show less' : 'Show more'}
					</button>
				{/if}
			</div>
		</div>
	{:else if editCtx.isEditing}
		<ChatMessageEditForm />
	{:else}
		<ChatMessageContextMenu
			disabled={!message.timestamp}
			isLoading={chatStore.isLoading}
			onContinue={currentConfig.enableContinueGeneration ? onContinue : undefined}
			{onRegenerate}
			role={MessageRole.ASSISTANT}
		>
			{#if showRawOutput}
				<ChatMessageAssistantRawOutput {message} {toolMessages} />
			{:else}
				<ChatMessageAgenticContent
					{isLastAssistantMessage}
					isStreaming={chatStore.isStreaming()}
					{message}
					{toolMessages}
				/>
			{/if}
		</ChatMessageContextMenu>
	{/if}

	{#if searchConfirmation && onConfirmSearch}
		{#key searchConfirmation.id}
			<PicoSearchConfirmation
				confirmation={searchConfirmation}
				onDecision={(choice) => onConfirmSearch?.(message, choice)}
			/>
		{/key}
	{/if}

	{#if documentSearch && (documentSearch.sources.length || canSearchDeeper || documentSearch.mode === 'thorough' || documentSearch.webLimit)}
		{#key message.id}
			<PicoDocumentReferences
				busy={isCurrentlyLoading ||
					agenticStore.isRunning(message.convId) ||
					chatStore.activity.isRemote(message.convId)}
				onSearchDeeper={canSearchDeeper ? () => onRegenerate(undefined, true) : undefined}
				search={documentSearch}
			/>
		{/key}
	{/if}

	{#if showProcessingInfoBottom}
		<ChatMessageAssistantProcessingInfo {modelLoadingText} position="bottom" {processingState} />
	{/if}

	{#if displayedModel && !IS_PICO_BUILD}
		<div class="info my-6 grid gap-4 tabular-nums">
			<div class="inline-flex flex-wrap items-start gap-2 text-xs text-muted-foreground">
				<ChatMessageAssistantModel
					{displayedModel}
					isLoading={chatStore.isLoading}
					{isRouter}
					{onRegenerate}
				/>

				<ChatMessageAssistantStatistics
					isLoading={chatStore.isLoading}
					{message}
					{processingState}
					showMessageStats={currentConfig.showMessageStats}
				/>
			</div>
		</div>
	{/if}

	{#if message.timestamp && !editCtx.isEditing}
		<ChatMessageActionIcons
			actionsPosition="left"
			allowModelRetry={isRouter}
			hideActions={IS_PICO_BUILD && isResponseGenerating}
			isLoading={chatStore.isLoading}
			justify="start"
			onContinue={currentConfig.enableContinueGeneration ? onContinue : undefined}
			onRawOutputToggle={(enabled) => (showRawOutput = enabled)}
			{onRegenerate}
			rawOutputEnabled={showRawOutput}
			responseModel={displayedModel}
			showRawOutputSwitch={currentConfig.showRawOutputSwitch}
		>
			{#snippet details()}
				<ChatMessageAssistantStatistics
					isLoading={isLastAssistantMessage && chatStore.isLoading}
					{message}
					{processingState}
					showMessageStats={currentConfig.showMessageStats}
				/>
			{/snippet}
		</ChatMessageActionIcons>
	{:else if IS_PICO_BUILD && !editCtx.isEditing && !isResponseGenerating}
		<ChatMessageAssistantStatistics
			isLoading={isLastAssistantMessage && chatStore.isLoading}
			{message}
			{processingState}
			showMessageStats={currentConfig.showMessageStats}
		/>
	{/if}
</div>

<style>
	.failed-run {
		border-left: 2px solid var(--destructive);
		padding-left: 0.75rem;
	}

	:global(.chat-message):last-child .chat-message-assistant {
		--assistant-min-height-offset: calc(
			var(--last-user-message-height, 19rem) + var(--chat-form-height, 6rem) +
				var(--chat-form-bottom-position, 0.5rem) + var(--chat-form-padding-top, 6rem) +
				var(--assistant-margin-top, 3rem) + var(--chat-tabs-offset, 0px)
		);
		min-height: calc(100dvh - var(--assistant-min-height-offset));

		@media (width > 768px) {
			--assistant-min-height-offset: calc(
				var(--last-user-message-height, 18rem) + var(--chat-form-height, 6rem) +
					var(--chat-form-bottom-position, 1rem) + var(--chat-form-padding-top, 6rem) +
					var(--assistant-margin-top, 3rem) + var(--chat-tabs-offset, 0px)
			);
		}
	}
</style>
