<script lang="ts">
	import { goto } from '$app/navigation';
	import {
		ChatMessageAssistant,
		ChatMessageCompaction,
		ChatMessageMcpPrompt,
		ChatMessageSynthetic,
		ChatMessageSystem,
		ChatMessageUser
	} from '$lib/components/app/chat';
	import {
		AGENTIC_TEXT_COPY_SEPARATOR,
		REASONING_TAGS,
		ROUTES,
		SYSTEM_MESSAGE_PLACEHOLDER
	} from '$lib/constants';
	import { IS_PICO_BUILD } from '$lib/constants/app.constants';
	import { setChatMessageActionsContext, setChatMessageEditContext } from '$lib/contexts';
	import {
		AgenticSectionType,
		AttachmentType,
		ErrorDialogType,
		MessageRole,
		MessageType
	} from '$lib/enums';
	import { DatabaseService } from '$lib/services/database.service';
	import {
		agenticStore,
		chatStore,
		conversationsStore,
		deviceStore,
		settingsStore
	} from '$lib/stores';
	import { chatStorageStore } from '$lib/stores/chat-storage.svelte';
	import type {
		ChatMessageActions,
		ChatMessageDeletionInfo,
		DatabaseMessageExtraMcpPrompt
	} from '$lib/types';
	import { deriveAgenticSections } from '$lib/utils';
	import { ApiError } from '$lib/utils/api-fetch';
	import { parseFilesToMessageExtras } from '$lib/utils/browser-only';

	interface Props {
		class?: string;
		chatActions: ChatMessageActions;
		message: DatabaseMessage;
		toolMessages?: DatabaseMessage[];
		isLastAssistantMessage?: boolean;
		isLastUserMessage?: boolean;
		nextAssistantMessage?: DatabaseMessage | null;
		siblingInfo?: ChatMessageSiblingInfo | null;
	}

	let {
		chatActions,
		class: className = '',
		isLastAssistantMessage = false,
		isLastUserMessage = false,
		message,
		nextAssistantMessage = null,
		siblingInfo = null,
		toolMessages = []
	}: Props = $props();

	let deletionInfo = $state<ChatMessageDeletionInfo | null>(null);
	// The system message placeholder must never surface as editable content; keeping
	// it in the derived (not just in handleEdit) guards against prop invalidation
	// reverting the override while editing
	let editedContent = $derived(
		message.role === MessageRole.SYSTEM && message.content === SYSTEM_MESSAGE_PLACEHOLDER
			? ''
			: message.content
	);

	// Synthetic cwd-change messages render with the folder-row UI instead
	// of a user bubble. The persisted flag is the single source of truth.
	let isSynthetic = $derived(Boolean(message.isSynthetic));
	let isCompaction = $derived(message.type === MessageType.COMPACTION);

	let rawEditContent = $derived.by(() => {
		if (message.role !== MessageRole.ASSISTANT) return undefined;

		const sections = deriveAgenticSections(message, toolMessages, [], false);
		const parts: string[] = [];

		for (const section of sections) {
			switch (section.type) {
				case AgenticSectionType.REASONING:
				case AgenticSectionType.REASONING_PENDING:
					parts.push(`${REASONING_TAGS.START}\n${section.content}\n${REASONING_TAGS.END}`);

					break;

				case AgenticSectionType.TEXT:
					parts.push(section.content);

					break;

				case AgenticSectionType.TOOL_CALL:
				case AgenticSectionType.TOOL_CALL_PENDING:
				case AgenticSectionType.TOOL_CALL_STREAMING: {
					const callObj: Record<string, unknown> = { name: section.toolName };

					if (section.toolArgs) {
						try {
							callObj.arguments = JSON.parse(section.toolArgs);
						} catch {
							callObj.arguments = section.toolArgs;
						}
					}

					parts.push(JSON.stringify(callObj, null, 2));

					if (section.toolResult) {
						parts.push(`[Tool Result]\n${section.toolResult}`);
					}

					break;
				}
			}
		}

		return parts.join('\n\n\n');
	});
	let editedExtras = $derived<DatabaseMessageExtra[]>(message.extra ? [...message.extra] : []);
	let editedUploadedFiles = $state<ChatUploadedFile[]>([]);
	let isEditing = $state(false);
	// the message's version when the edit began, sent with the save so an edit made elsewhere since is not overwritten
	let editVersion: Promise<{ version: number | undefined } | { error: unknown }> = Promise.resolve({
		version: undefined
	});
	let editOnServer = false;
	let editAccount = '';
	let showDeleteDialog = $state(false);
	let showForkDialog = $state(false);
	let shouldBranchAfterEdit = $state(false);
	let textareaElement: HTMLTextAreaElement | undefined = $state();

	let showSaveOnlyOption = $derived(message.role === MessageRole.USER);
	let showBranchAfterEditOption = $derived(message.role === MessageRole.ASSISTANT);

	setChatMessageEditContext({
		cancel: handleCancelEdit,
		get conversationId() {
			return message.convId;
		},
		get editedContent() {
			return editedContent;
		},
		get editedExtras() {
			return editedExtras;
		},
		get editedUploadedFiles() {
			return editedUploadedFiles;
		},
		get isEditing() {
			return isEditing;
		},
		get messageRole() {
			return message.role;
		},
		get originalContent() {
			return message.role === MessageRole.ASSISTANT
				? (rawEditContent ?? message.content)
				: message.content;
		},
		get originalExtras() {
			return message.extra || [];
		},
		get rawEditContent() {
			return rawEditContent;
		},
		save: handleSaveEdit,
		saveOnly: handleSaveEditOnly,
		setContent: (content: string) => {
			editedContent = content;
		},
		setExtras: (extras: DatabaseMessageExtra[]) => {
			editedExtras = extras;
		},
		setShouldBranchAfterEdit: (value: boolean) => {
			shouldBranchAfterEdit = value;
		},
		setUploadedFiles: (files: ChatUploadedFile[]) => {
			editedUploadedFiles = files;
		},
		get shouldBranchAfterEdit() {
			return shouldBranchAfterEdit;
		},
		get showBranchAfterEditOption() {
			return showBranchAfterEditOption;
		},
		get showSaveOnlyOption() {
			return showSaveOnlyOption;
		},
		startEdit: handleEdit
	});

	setChatMessageActionsContext({
		confirmDelete: handleConfirmDelete,
		copy: handleCopy,
		get deletionInfo() {
			return deletionInfo;
		},
		get forkConversation() {
			const isForkableUser = message.role === MessageRole.USER && !mcpPromptExtra;

			return isForkableUser || message.role === MessageRole.ASSISTANT
				? handleForkConversation
				: undefined;
		},
		navigateToSibling: handleNavigateToSibling,
		requestDelete: handleDelete,
		setShowDeleteDialog: handleShowDeleteDialogChange,
		setShowForkDialog: (show: boolean) => {
			showForkDialog = show;
		},
		get showDeleteDialog() {
			return showDeleteDialog;
		},
		get showForkDialog() {
			return showForkDialog;
		},
		get siblingInfo() {
			return siblingInfo;
		}
	});

	let mcpPromptExtra = $derived.by(() => {
		if (message.role !== MessageRole.USER) return null;

		if (message.content.trim()) return null;

		if (!message.extra || message.extra.length !== 1) return null;

		const extra = message.extra[0];

		if (extra.type === AttachmentType.MCP_PROMPT) {
			return extra as DatabaseMessageExtraMcpPrompt;
		}

		return null;
	});

	$effect(() => {
		const pendingId = chatStore.pendingEditMessageId;

		if (pendingId && pendingId === message.id && !isEditing) {
			handleEdit();
			chatStore.clearPendingEditMessageId();
		}
	});

	async function handleCancelEdit() {
		if (message.role === MessageRole.SYSTEM && message.content === SYSTEM_MESSAGE_PLACEHOLDER) {
			try {
				const version = await versionForSave();

				if (editOnServer) {
					if (!canEditOrigin()) return;

					await saveSystemContent('', version);
				} else {
					const conversationDeleted = await chatStore.removeSystemPromptPlaceholder(message.id);

					if (conversationDeleted) goto(ROUTES.START);
				}
			} catch (error) {
				if (editOnServer && error instanceof ApiError && error.code === 'stale_version') {
					isEditing = false;
				}

				showEditError(error);

				return;
			}
		}

		isEditing = false;
		editedContent =
			message.role === MessageRole.ASSISTANT
				? rawEditContent || message.content || ''
				: message.content;
		editedExtras = message.extra ? [...message.extra] : [];
		editedUploadedFiles = [];
	}

	function handleCopy() {
		// Agentic sessions render as a single entry anchored on the first assistant
		// turn, whose own content is typically just the first tool call. Copy the
		// text sections of the whole session so the clipboard matches the visible
		// response instead of the anchor turn.
		if (message.role === MessageRole.ASSISTANT) {
			const sections = deriveAgenticSections(message, toolMessages, [], false);
			const text = sections
				.filter((section) => section.type === AgenticSectionType.TEXT)
				.map((section) => section.content)
				.join(AGENTIC_TEXT_COPY_SEPARATOR);

			if (text) {
				chatActions.copy(message, text);

				return;
			}
		}

		chatActions.copy(message);
	}

	async function handleConfirmDelete() {
		if (message.role === MessageRole.SYSTEM) {
			const conversationDeleted = await chatStore.removeSystemPromptPlaceholder(message.id);

			if (conversationDeleted) {
				goto(ROUTES.START);
			}
		} else {
			chatActions.delete(message);
		}

		showDeleteDialog = false;
	}

	async function handleDelete() {
		deletionInfo = await chatStore.getDeletionInfo(message.id);
		showDeleteDialog = true;
	}

	function handleEdit() {
		if (!canEditOrigin()) return;

		isEditing = true;
		editOnServer = chatStorageStore.isServer;
		editAccount = String(settingsStore.config.apiKey ?? '').trim();
		editVersion = DatabaseService.versionForEdit(message).then(
			(version) => ({ version }),
			(error: unknown) => ({ error })
		);

		// Clear temporary placeholder content for system messages
		if (message.role === MessageRole.SYSTEM && message.content === SYSTEM_MESSAGE_PLACEHOLDER) {
			editedContent = '';
		} else if (message.role === MessageRole.ASSISTANT) {
			editedContent = rawEditContent || message.content || '';
		} else {
			editedContent = message.content;
		}

		textareaElement?.focus({ preventScroll: true });
		editedExtras = message.extra ? [...message.extra] : [];
		editedUploadedFiles = [];

		setTimeout(() => {
			if (textareaElement) {
				textareaElement.focus();
				textareaElement.setSelectionRange(
					textareaElement.value.length,
					textareaElement.value.length
				);
			}
		}, 0);
	}

	function handleRegenerate(modelOverride?: string, searchDeeper?: boolean) {
		if (searchDeeper) chatActions.regenerateWithBranching(message, modelOverride, true);
		else chatActions.regenerateWithBranching(message, modelOverride);
	}

	function handleRegenerateCompaction() {
		chatActions.regenerateCompaction(message);
	}

	function handleContinue() {
		chatActions.continueAssistantMessage(message);
	}

	function handleForkConversation(options: { name: string; includeAttachments: boolean }) {
		chatActions.forkConversation(message, options);
	}

	function handleNavigateToSibling(siblingId: string) {
		chatActions.navigateToSibling(siblingId);
	}

	// After the system message flow ends, hand focus to the main chat form
	function focusMainChatForm() {
		if (deviceStore.isMobile) return;

		document.querySelector<HTMLTextAreaElement>('.chat-screen-form-wrapper textarea')?.focus();
	}

	async function handleSaveEdit() {
		if (!canEditOrigin()) return;

		try {
			const version = await versionForSave();

			if (!canEditOrigin()) return;

			if (message.role === MessageRole.SYSTEM) {
				const newContent = editedContent.trim();

				if (!newContent && !editOnServer) {
					const conversationDeleted = await chatStore.removeSystemPromptPlaceholder(message.id);

					if (conversationDeleted) {
						goto(ROUTES.START);
					} else {
						focusMainChatForm();
					}
				} else {
					await saveSystemContent(newContent, version);
					focusMainChatForm();
				}
			} else if (message.role === MessageRole.USER) {
				const finalExtras = await getMergedExtras();

				if (!canEditOrigin()) return;

				chatActions.editWithBranching(message, editedContent.trim(), finalExtras, version);
			} else {
				// Keep trailing whitespace for Continue.
				chatActions.editWithReplacement(message, editedContent, shouldBranchAfterEdit, version);
			}
		} catch (error) {
			showEditError(error);

			return;
		}

		isEditing = false;
		shouldBranchAfterEdit = false;
		editedUploadedFiles = [];
	}

	async function handleSaveEditOnly() {
		if (!canEditOrigin()) return;

		try {
			if (message.role === MessageRole.USER) {
				const finalExtras = await getMergedExtras();
				const version = await versionForSave();

				if (!canEditOrigin()) return;

				chatActions.editUserMessagePreserveResponses(
					message,
					editedContent.trim(),
					finalExtras,
					version
				);
			}
		} catch (error) {
			showEditError(error);

			return;
		}

		isEditing = false;
		editedUploadedFiles = [];
	}

	async function versionForSave(): Promise<number | undefined> {
		const result = await editVersion;

		if ('error' in result) throw result.error;

		if (editOnServer && editAccount !== String(settingsStore.config.apiKey ?? '').trim()) {
			throw new Error('Chat storage changed. Reopen the message before saving.');
		}

		if (editOnServer !== chatStorageStore.isServer)
			throw new Error('Chat storage changed. Reopen the message before saving.');

		if (editOnServer && result.version === undefined)
			throw new Error('The message version is unavailable. Reopen the message before saving.');

		return result.version;
	}

	async function saveSystemContent(content: string, version: number | undefined) {
		await DatabaseService.updateMessage(message.id, { content }, { ifVersion: version });
		const index = conversationsStore.findMessageIndex(message.id);

		if (index !== -1) conversationsStore.updateMessageAtIndex(index, { content });
	}

	function showEditError(error: unknown) {
		chatStore.showErrorDialog({
			message: error instanceof Error ? error.message : String(error),
			type: ErrorDialogType.SERVER
		});
	}

	function canEditOrigin(): boolean {
		return (
			!IS_PICO_BUILD ||
			(!chatStore.isChatLoadingInternal(message.convId) &&
				!agenticStore.isRunning(message.convId) &&
				!chatStore.activity.isRemote(message.convId))
		);
	}

	async function getMergedExtras(): Promise<DatabaseMessageExtra[]> {
		if (editedUploadedFiles.length === 0) {
			return editedExtras;
		}

		const plainFiles = $state.snapshot(editedUploadedFiles);
		const result = await parseFilesToMessageExtras(plainFiles);
		const newExtras = result?.extras || [];

		return [...editedExtras, ...newExtras];
	}

	function handleShowDeleteDialogChange(show: boolean) {
		showDeleteDialog = show;
	}
</script>

<div>
	{#if message.role === MessageRole.SYSTEM}
		<ChatMessageSystem bind:textareaElement class={className} {message} />
	{:else if mcpPromptExtra}
		<ChatMessageMcpPrompt class={className} mcpPrompt={mcpPromptExtra} {message} />
	{:else if isCompaction}
		<ChatMessageCompaction class={className} {message} onRegenerate={handleRegenerateCompaction} />
	{:else if isSynthetic}
		<ChatMessageSynthetic class={className} {message} />
	{:else if message.role === MessageRole.USER}
		<ChatMessageUser class={className} {isLastUserMessage} {message} {nextAssistantMessage} />
	{:else}
		<ChatMessageAssistant
			bind:textareaElement
			class={className}
			{isLastAssistantMessage}
			{message}
			onConfirmSearch={chatActions.confirmSearch}
			onContinue={handleContinue}
			onRegenerate={handleRegenerate}
			{toolMessages}
		/>
	{/if}
</div>
