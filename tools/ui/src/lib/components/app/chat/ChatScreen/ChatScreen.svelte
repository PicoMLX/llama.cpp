<script lang="ts">
	import ChatScreenActionScrollDown from './ChatScreenActionScrollDown.svelte';
	import ChatScreenDialogsAndAlerts from './ChatScreenDialogsAndAlerts.svelte';
	import ChatScreenGreeting from './ChatScreenGreeting.svelte';
	import ChatScreenHeader from './ChatScreenHeader.svelte';
	import {
		type ExampleID,
		examplePrompts,
		nextQuestion,
		transferQuestion,
		visibilityKey
	} from './explore-pico';
	import ExplorePico from './ExplorePico.svelte';
	import PicoAccountControl from './PicoAccountControl.svelte';
	import { quietMode } from './quiet-mode';
	import QuoteExample from './QuoteExample.svelte';
	import RelayDestination from './RelayDestination.svelte';
	import { finishWelcome } from './welcome';
	import { disableScrollHandling, onNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import {
		ChatMessages,
		ChatScreenDragOverlay,
		ChatScreenForm,
		ChatScreenServerError,
		ChatScreenStreamResumeStatus,
		ServerLoadingSplash
	} from '$lib/components/app';
	import {
		CHAT_FORM_MOVE_IN_EASING,
		CHAT_FORM_MOVE_IN_MS,
		CHAT_FORM_MOVE_OUT_EASING,
		CHAT_FORM_MOVE_OUT_MS,
		CHAT_FORM_MOVE_SHIFT_PX,
		CHAT_FORM_MOVE_TO_BOTTOM_IN_MS,
		CHAT_FORM_MOVE_TO_BOTTOM_OUT_MS,
		IS_PICO_BUILD,
		ROUTES
	} from '$lib/constants';
	import { MessageRole } from '$lib/enums';
	import { useChatScreenActiveModel } from '$lib/hooks/use-chat-screen-active-model.svelte';
	import { useChatScreenDragAndDrop } from '$lib/hooks/use-chat-screen-drag-and-drop.svelte';
	import { useChatScreenFileUpload } from '$lib/hooks/use-chat-screen-file-upload.svelte';
	import { useKeyboardShortcuts } from '$lib/hooks/use-keyboard-shortcuts.svelte';
	import { createStickToBottom } from '$lib/hooks/use-stick-to-bottom.svelte';
	import { DatabaseService } from '$lib/services/database.service';
	import {
		chatStore,
		conversationsStore,
		deviceStore,
		serverStore,
		settingsStore
	} from '$lib/stores';
	import { parseFilesToMessageExtras } from '$lib/utils/browser-only';
	import { type DirectRelay, relayCandidates, relayCommand } from '$lib/utils/cross-chat';
	import { onDestroy, tick, untrack } from 'svelte';

	let { showCenteredEmpty = false } = $props();

	let emptyFileNames = $state<string[]>([]);
	let showDeleteDialog = $state(false);
	let showEmptyFileDialog = $state(false);
	let hasResponseError = $derived(
		IS_PICO_BUILD &&
			!!conversationsStore.activeConversation &&
			!!chatStore.getResponseError(conversationsStore.activeConversation.id)
	);
	let isEmpty = $derived(
		(IS_PICO_BUILD
			? !conversationsStore.activeMessages.some((message) => message.role !== MessageRole.SYSTEM)
			: showCenteredEmpty && conversationsStore.activeMessages.length === 0) &&
			!chatStore.isLoading &&
			!hasResponseError
	);
	const hasPropsError = $derived(!!serverStore.error);
	// Pico puts the card and the real composer together in normal page flow.
	// Empty chats can already have a system message, including saved instructions.
	const showExplore = $derived(IS_PICO_BUILD && isEmpty);
	const exampleScope = $derived(visibilityKey(String(settingsStore.config.apiKey ?? '')));
	let accountControl = $state<ReturnType<typeof PicoAccountControl>>();
	let explore = $state<ReturnType<typeof ExplorePico>>();
	// Help owns its settings dialog. Apply the saved layout once the user closes it.
	const quiet = $derived(
		showExplore &&
			!hasPropsError &&
			serverStore.status !== 503 &&
			quietMode(exampleScope) &&
			!explore?.hasOpenSettings()
	);
	let quoteSession = $state.raw<{
		fromSetup?: boolean;
		composerTop?: number;
		messages: typeof conversationsStore.activeMessages;
		scope: string;
	}>();
	const canCompare = $derived(
		showExplore &&
			!hasPropsError &&
			serverStore.status !== 503 &&
			!serverStore.loading &&
			serverStore.isPicoServer &&
			serverStore.props?.example_library === 'quotes-v1'
	);

	// Do not count an automatic welcome suggestion while the setup link is waiting
	// for the new-chat page to reset its messages.
	let setupRequested = $state(
		IS_PICO_BUILD &&
			typeof window !== 'undefined' &&
			new URL(window.location.href).searchParams.get('example') === 'northstar'
	);
	$effect(() => {
		if (
			!setupRequested ||
			!canCompare ||
			!conversationsStore.newChatPageReady ||
			conversationsStore.activeConversation
		)
			return;

		const url = new URL(window.location.href);

		setupRequested = false;

		if (url.searchParams.get('example') !== 'northstar') return;

		url.searchParams.delete('example');
		window.history.replaceState(window.history.state, '', url);
		quoteSession = {
			fromSetup: true,
			messages: conversationsStore.activeMessages,
			scope: exampleScope
		};
	});

	const comparing = $derived(
		canCompare &&
			quoteSession?.messages === conversationsStore.activeMessages &&
			quoteSession?.scope === exampleScope
	);
	$effect(() => {
		if (!comparing && quoteSession) quoteSession = undefined;
	});

	// The standard greeting floats above the centered form after it has faded out.
	let isFormCentered = $state(untrack(() => isEmpty));
	let isFormMoving = false;
	let formWrapper: HTMLElement | undefined = $state();
	let chatScreenForm: ChatScreenForm | undefined = $state();
	let activeErrorDialog = $derived(chatStore.errorDialogState);
	let isServerLoading = $derived(serverStore.loading);
	let isCurrentConversationLoading = $derived(chatStore.isLoading || chatStore.isStreaming());
	let chatFormBottomPosition = $derived.by(() => {
		if (!deviceStore.isMobile) return '1rem';

		if (deviceStore.isStandalone) return '1.5rem';

		if (deviceStore.isIOSSafari) return '0.25rem';

		return '0.5rem';
	});

	// The page is the scroller: it follows new content while the reader sits at
	// the bottom, and otherwise leaves their position alone.
	const stick = createStickToBottom();
	let stickPin: HTMLDivElement | undefined = $state();
	const activeModel = useChatScreenActiveModel();
	const fileUpload = useChatScreenFileUpload({
		activeModelId: () => activeModel.activeModelId,
		capabilities: () => ({
			hasAudio: activeModel.hasAudioModality,
			hasVideo: activeModel.hasVideoModality,
			hasVision: activeModel.hasVisionModality
		})
	});
	const dragAndDrop = useChatScreenDragAndDrop({
		onDrop: (files) => {
			if (!comparing) fileUpload.handleFileUpload(files);
		}
	});
	const { handleKeydown } = useKeyboardShortcuts({
		deleteActiveConversation: () => {
			if (conversationsStore.activeConversation) {
				showDeleteDialog = true;
			}
		}
	});

	async function handleDeleteConfirm() {
		const conversation = conversationsStore.activeConversation;

		if (conversation) {
			await conversationsStore.deleteConversation(conversation.id);
		}

		showDeleteDialog = false;
	}

	let picker = $state.raw<{
		choices: DatabaseConversation[];
		source?: string;
		resolve: (chat?: DatabaseConversation) => void;
	}>();

	function selectDestination(chat?: DatabaseConversation) {
		picker?.resolve(chat);
		picker = undefined;
	}

	$effect(() => {
		const pending = picker;

		if (pending && pending.source !== conversationsStore.activeConversation?.id)
			selectDestination();
	});

	onDestroy(() => selectDestination());

	function useMyFiles(files?: File[]) {
		if (!chatScreenForm?.canTransfer()) return false;

		if (!comparing) {
			chatScreenForm.chooseFiles();

			return true;
		}

		// Keep the conversation open when the user cancels the picker.
		if (!files?.length) return true;

		const session = quoteSession;

		quoteSession = undefined;
		void tick().then(() => {
			if (
				session?.scope === exampleScope &&
				session.messages === conversationsStore.activeMessages &&
				chatScreenForm?.canTransfer()
			) {
				if (chatScreenForm.stageExample(transferQuestion)) void fileUpload.handleFileUpload(files);
			}
		});

		return true;
	}
	let suggestion = $state<{ answerId: string; scope: string; prompt: string }>();
	const followUp = $derived(
		suggestion &&
			suggestion.scope === exampleScope &&
			!hasResponseError &&
			!isCurrentConversationLoading &&
			conversationsStore.activeMessages.at(-1)?.id === suggestion.answerId
			? suggestion.prompt
			: undefined
	);
	$effect(() => {
		if (suggestion && !followUp) suggestion = undefined;
	});

	async function handleSendMessage(
		message: string,
		files?: ChatUploadedFile[],
		example?: ExampleID
	): Promise<boolean> {
		const plainFiles = files ? $state.snapshot(files) : undefined;
		const result = plainFiles
			? await parseFilesToMessageExtras(plainFiles, activeModel.activeModelId ?? undefined)
			: undefined;

		if (result?.emptyFiles && result.emptyFiles.length > 0) {
			emptyFileNames = result.emptyFiles;
			showEmptyFileDialog = true;

			if (files) {
				const emptyFileNamesSet = new Set(result.emptyFiles);

				fileUpload.uploadedFiles = fileUpload.uploadedFiles.filter(
					(file) => !emptyFileNamesSet.has(file.name)
				);
			}

			return false;
		}

		let directRelay: DirectRelay | undefined;

		const source = conversationsStore.activeConversation?.id;
		const previous = conversationsStore.activeMessages.at(-1);
		const command =
			IS_PICO_BUILD &&
			DatabaseService.serverStore &&
			!files?.length &&
			!isCurrentConversationLoading
				? relayCommand(message, previous)
				: undefined;

		if (command) {
			const { choices, exact } = relayCandidates(
				command.destination,
				conversationsStore.conversations.filter((chat) => !chat.archived && chat.id !== source)
			);
			const selected = !exact || choices.length > 1;

			let target = choices[0];

			if (target && selected) {
				const choice = await new Promise<DatabaseConversation | undefined>((resolve) => {
					picker = { choices, resolve, source };
				});

				if (source !== conversationsStore.activeConversation?.id) return true;

				if (!choice || previous?.id !== conversationsStore.activeMessages.at(-1)?.id) return false;

				target = choice;
			}

			if (target)
				directRelay = {
					destination: command.destination,
					id: target.id,
					message: command.message,
					run: command.run,
					selected,
					source,
					title: target.name
				};
		}

		// Sending re-arms following: the reply streams in under the message.
		stick.scrollToBottom();

		suggestion = undefined;
		const scope = exampleScope;
		const staged = showExplore ? example : undefined;

		await chatStore.sendMessage(
			message,
			result?.extras,
			directRelay,
			IS_PICO_BUILD
				? (answerId, answer, plainText) => {
						if (
							scope !== exampleScope ||
							!answer.trim() ||
							conversationsStore.activeMessages.at(-1)?.id !== answerId
						)
							return;

						const intact =
							plainText && staged && examplePrompts[staged] === message ? staged : undefined;

						finishWelcome(scope, intact);

						if (!intact) return;

						const prompt = nextQuestion(intact, answer);

						if (prompt) suggestion = { answerId, prompt, scope };
					}
				: undefined
		);

		return true;
	}

	let lastScrolledConversationId: string | null = null;
	let lastScrolledTarget: string | undefined;

	// Every navigation lands anew: this screen outlives its routes, so coming
	// back to the conversation it last landed on (via the new-chat screen)
	// must not count as already landed. The landing also owns the scroll
	// position, so SvelteKit's own reset (or restore, on back/forward) would
	// only move the previous conversation, still on screen, to its top.
	onNavigate((navigation) => {
		lastScrolledConversationId = null;

		if (navigation.to?.params?.id) disableScrollHandling();
	});

	// Lands at the bottom of a conversation the first time its messages render.
	// The resize observer keeps it there while the list settles (lazy rows,
	// syntax highlighting, images) without polling for a stable height.
	async function handleMessagesReady(messageCount: number, target?: string) {
		if (messageCount === 0 || showExplore) return;

		const id = conversationsStore.activeConversation?.id ?? null;

		// A same-chat citation can resolve after its branch finishes loading.
		if (!id || (id === lastScrolledConversationId && (!target || target === lastScrolledTarget)))
			return;

		lastScrolledTarget = target;

		lastScrolledConversationId = id;
		await tick();

		if (id !== conversationsStore.activeConversation?.id) return;

		const row = target && document.getElementById('message-' + target);

		if (row) stick.scrollToMessage(row);
		else stick.scrollToBottom();
	}

	let lastLeaf: { convId: string; id: string } | null = null;

	// A message a scheduled task posts while the chat is open becomes the end of its branch: show it.
	$effect(() => {
		const conversation = conversationsStore.activeConversation;
		const leafId = conversation?.currNode;
		const leaf = conversationsStore.activeMessages.find((message) => message.id === leafId);
		const arrived =
			(leaf?.scheduledTask || leaf?.crossChat) &&
			lastLeaf?.convId === conversation?.id &&
			lastLeaf?.id !== leafId;

		lastLeaf = conversation && leafId ? { convId: conversation.id, id: leafId } : null;

		if (arrived) void tick().then(() => stick.scrollToBottom('smooth'));
	});

	/**
	 * Moves the form between its centered and bottom positions: it fades out
	 * where it is, drifting toward where it goes, and fades
	 * back in from the other side once it is there. Reduced motion keeps only
	 * the fade. Re-reads `isEmpty` after each move, so a flip back mid-move
	 * ends where the screen is.
	 */
	async function moveForm() {
		if (isFormMoving) return;

		isFormMoving = true;

		while (formWrapper && isFormCentered !== isEmpty) {
			const toCenter = isEmpty;
			const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
			const shift = reduceMotion ? 0 : (toCenter ? -1 : 1) * CHAT_FORM_MOVE_SHIFT_PX;
			const shown = { opacity: 1, transform: 'translateY(0)' };
			// `transform` composes with the `translate` that centers the form
			const leave = formWrapper.animate(
				[shown, { opacity: 0, transform: `translateY(${shift}px)` }],
				{
					duration: toCenter ? CHAT_FORM_MOVE_OUT_MS : CHAT_FORM_MOVE_TO_BOTTOM_OUT_MS,
					easing: CHAT_FORM_MOVE_OUT_EASING,
					fill: 'forwards'
				}
			);

			await leave.finished.catch(() => {});

			isFormCentered = toCenter;
			await tick();

			// cancelled in the same frame the entry starts, so it never flashes
			leave.cancel();
			formWrapper?.animate([{ opacity: 0, transform: `translateY(${-shift}px)` }, shown], {
				duration: toCenter ? CHAT_FORM_MOVE_IN_MS : CHAT_FORM_MOVE_TO_BOTTOM_IN_MS,
				easing: CHAT_FORM_MOVE_IN_EASING
			});
		}

		isFormCentered = isEmpty;
		isFormMoving = false;
	}

	$effect(() => {
		if (!IS_PICO_BUILD && isEmpty !== isFormCentered) untrack(() => void moveForm());
	});

	function handleErrorDialogOpenChange(open: boolean) {
		if (!open) {
			if (IS_PICO_BUILD && activeErrorDialog && !activeErrorDialog.conversationId) {
				chatStore.errorDialogState = null;
			} else {
				chatStore.dismissErrorDialog();
			}
		}
	}

	async function handleSystemPromptAdd(draft: { message: string; files: ChatUploadedFile[] }) {
		await chatStore.addSystemPrompt(draft);
	}

	$effect(() => {
		stick.setEnabled(!showExplore && !settingsStore.config.disableAutoScroll);
	});

	$effect(() => {
		stick.attach(document.documentElement, document.body, stickPin);

		return () => stick.detach();
	});
</script>

{#if dragAndDrop.isDragOver}
	<ChatScreenDragOverlay />
{/if}

<svelte:window onkeydown={handleKeydown} onscroll={() => stick.handleScroll()} />

{#if isServerLoading}
	<ServerLoadingSplash />
{:else}
	<div
		style:--chat-form-bottom-position={chatFormBottomPosition}
		class={[
			'chat-screen flex grow flex-col px-4 md:py-0',
			IS_PICO_BUILD ? 'pt-0' : 'pt-12',
			showExplore
				? 'h-[calc(100dvh-var(--chat-tabs-offset,0px))] pb-4 md:pb-4'
				: 'min-h-[calc(100dvh-1rem)] md:min-h-[calc(100dvh-var(--chat-tabs-offset,0px))] pb-48 md:pb-4'
		]}
		ondragenter={dragAndDrop.dragHandlers.dragenter}
		ondragleave={dragAndDrop.dragHandlers.dragleave}
		ondragover={dragAndDrop.dragHandlers.dragover}
		ondrop={dragAndDrop.dragHandlers.drop}
		role="main"
	>
		{#if IS_PICO_BUILD}
			<PicoAccountControl bind:this={accountControl} />

			<ChatScreenHeader onInstructions={() => chatScreenForm?.editInstructions()} />
		{/if}

		{#if !isEmpty || (IS_PICO_BUILD && conversationsStore.activeMessages.length > 0)}
			<ChatMessages
				messages={conversationsStore.activeMessages}
				onAskAbout={(quote) => chatScreenForm?.appendQuote(quote)}
				onMessagesReady={handleMessagesReady}
			/>
		{/if}

		{#if showExplore}
			<!-- A storage switch reloads messages. Keep Help and its settings dialog
        mounted for this account until the user explicitly starts a new chat. -->
			{#key exampleScope + ':' + (conversationsStore.activeConversation?.id ?? conversationsStore.newChatRevision)}
				{#if comparing}
					<QuoteExample
						composerTop={quoteSession?.composerTop}
						fromSetup={quoteSession?.fromSetup}
						model={activeModel.activeModelId}
						onclose={() => (quoteSession = undefined)}
						oncomplete={() => finishWelcome(exampleScope, 'quotes')}
						onown={useMyFiles}
					/>
				{:else if !quiet}
					<ExplorePico
						bind:this={explore}
						attachments={fileUpload.uploadedFiles.map((file) => file.name)}
						busy={(setupRequested && canCompare) ||
							!chatScreenForm ||
							chatScreenForm.hasWork() ||
							!!activeErrorDialog ||
							isCurrentConversationLoading}
						name={accountControl?.greetingName()}
						offline={hasPropsError || serverStore.status === 503}
						onattach={() => chatScreenForm?.chooseFiles()}
						onexample={(id) => chatScreenForm?.stageExample(examplePrompts[id], id) ?? false}
						onown={useMyFiles}
						onprompt={(prompt, pdf) => chatScreenForm?.draftHelp(prompt, !!pdf) ?? false}
						onquotes={() =>
							(quoteSession = {
								composerTop: formWrapper?.getBoundingClientRect().top,
								messages: conversationsStore.activeMessages,
								scope: exampleScope
							})}
					/>
				{/if}
			{/key}
		{/if}

		<!-- the scroll anchor that keeps the page at its bottom, see createStickToBottom -->
		<div bind:this={stickPin} aria-hidden="true" class="stick-to-bottom-pin"></div>

		<div
			bind:this={formWrapper}
			style:padding-top={showExplore ? '1rem' : 'var(--chat-form-padding-top)'}
			class={[
				'pointer-events-none',
				quiet && !comparing && 'mt-auto',
				showExplore
					? 'shrink-0 mb-auto w-full mx-auto max-w-[646px]'
					: [
							'md:sticky fixed mt-auto md:bottom-4',
							deviceStore.isStandalone
								? 'bottom-6 right-4 left-4'
								: deviceStore.isIOSSafari
									? 'bottom-1 left-2 right-2'
									: 'bottom-2 right-2 left-2'
						],
				!IS_PICO_BUILD && isFormCentered
					? 'md:translate-y-[calc(-50dvh+7rem)] 2xl:translate-y-[calc(-50dvh+4rem)]'
					: ''
			]}
			hidden={comparing}
		>
			{#if !IS_PICO_BUILD}
				<ChatScreenGreeting isEmpty={isFormCentered} />
			{/if}

			<ChatScreenServerError />

			{#if page.params.id}
				<ChatScreenStreamResumeStatus />
			{/if}

			<div class="pointer-events-none flex flex-col gap-6 items-center w-full">
				{#if !showExplore && !stick.atBottom && page.url.hash.includes(ROUTES.CHAT) && page.params.id}
					<ChatScreenActionScrollDown onclick={() => stick.scrollToBottom('smooth')} />
				{/if}
			</div>

			<ChatScreenForm
				bind:this={chatScreenForm}
				bind:uploadedFiles={fileUpload.uploadedFiles}
				class="pointer-events-auto conversation-chat-form"
				disabled={comparing || hasPropsError || chatStore.isEditing()}
				{followUp}
				isLoading={isCurrentConversationLoading}
				onFileRemove={fileUpload.handleFileRemove}
				onFileUpload={fileUpload.handleFileUpload}
				onSend={handleSendMessage}
				onStop={() => chatStore.stopGeneration()}
				onSystemPromptAdd={handleSystemPromptAdd}
			/>
		</div>
	</div>
{/if}

{#if picker}
	<RelayDestination choices={picker.choices} onSelect={selectDestination} />
{/if}

<ChatScreenDialogsAndAlerts
	{activeErrorDialog}
	{emptyFileNames}
	{fileUpload}
	{handleDeleteConfirm}
	{handleErrorDialogOpenChange}
	{showDeleteDialog}
	{showEmptyFileDialog}
/>
