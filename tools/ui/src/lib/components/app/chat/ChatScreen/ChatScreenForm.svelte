<script lang="ts">
	import type { ExampleID } from './explore-pico';
	import QuoteExample from './QuoteExample.svelte';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { ChatForm } from '$lib/components/app';
	import { IS_PICO_BUILD } from '$lib/constants';
	import { useDraftMessages } from '$lib/hooks/use-draft-messages.svelte';
	import { deviceStore } from '$lib/stores';
	import { mcpResourceStore } from '$lib/stores/mcp/resources.svelte';
	import { onMount, tick } from 'svelte';

	interface Props {
		class?: string;
		disabled?: boolean;
		isLoading?: boolean;
		onFileRemove?: (fileId: string) => void;
		onFileUpload?: (files: File[]) => void;
		followUp?: string;
		onSend?: (message: string, files?: ChatUploadedFile[], example?: ExampleID) => Promise<boolean>;
		onStop?: () => void;
		onSystemPromptAdd?: (draft: { message: string; files: ChatUploadedFile[] }) => void;
		uploadedFiles?: ChatUploadedFile[];
	}

	let {
		class: className,
		disabled = false,
		followUp,
		isLoading = false,
		onFileRemove,
		onFileUpload,
		onSend,
		onStop,
		onSystemPromptAdd,
		uploadedFiles = $bindable([])
	}: Props = $props();

	let chatFormRef: ChatForm | undefined = $state(undefined);

	let formWrapperEl: HTMLDivElement | undefined = $state();
	let chatId = $derived(page.params.id as string | undefined);

	$effect(() => {
		if (!formWrapperEl) return;

		const formEl = formWrapperEl.querySelector('form') as HTMLElement | null;

		if (!formEl) return;

		const updateHeight = () => {
			const height = Math.round(formEl.getBoundingClientRect().height);

			document.documentElement.style.setProperty('--chat-form-height', `${height}px`);
		};

		updateHeight();

		const resizeObserver = new ResizeObserver(updateHeight);

		resizeObserver.observe(formEl);

		return () => {
			resizeObserver.disconnect();
			document.documentElement.style.removeProperty('--chat-form-height');
		};
	});
	let hasLoadingAttachments = $derived(uploadedFiles.some((f) => f.isLoading));
	let message = $state('');
	let lastExample: { before: string; after: string; id?: ExampleID } | undefined;
	let previousIsLoading = $derived(isLoading);

	const { clearDraft } = useDraftMessages({
		getChatId: () => chatId,
		getFiles: () => uploadedFiles,
		getMessage: () => message,
		setFiles: (f) => (uploadedFiles = f),
		setMessage: (m) => (message = m)
	});

	function handleFilesAdd(files: File[]) {
		onFileUpload?.(files);
	}

	function chooseAnswer(answer: string) {
		if (!canTransfer() || disabled || isLoading) return;

		message = answer;
		void handleSubmit();
	}

	async function handleSubmit() {
		if ((!message.trim() && uploadedFiles.length === 0) || disabled || hasLoadingAttachments)
			return;

		if (!chatFormRef?.checkModelSelected()) return;

		const example =
			lastExample?.after === message &&
			(canTransfer(false) ||
				(lastExample.id === 'quotes' &&
					uploadedFiles.length === 3 &&
					uploadedFiles.every((file) => file.id.startsWith('northstar-')) &&
					!mcpResourceStore.hasAttachments))
				? lastExample.id
				: undefined;

		lastExample = undefined;
		const messageToSend = message.trim();
		const filesToSend = [...uploadedFiles];

		message = '';
		uploadedFiles = [];
		clearDraft();

		chatFormRef?.resetTextareaHeight();

		const success = await onSend?.(messageToSend, filesToSend, example);

		if (!success) {
			message = messageToSend;
			uploadedFiles = filesToSend;
		}
	}

	function handleSystemPromptClick() {
		onSystemPromptAdd?.({ files: uploadedFiles, message });
	}

	export function chooseFiles() {
		if (!disabled && !isLoading) chatFormRef?.handleFileUpload();
	}
	export function draftHelp(prompt: string, pdf: boolean) {
		if (
			disabled ||
			isLoading ||
			message ||
			mcpResourceStore.hasAttachments ||
			(!pdf && uploadedFiles.length)
		)
			return false;

		void useExample(prompt);

		return true;
	}
	export function editInstructions() {
		handleSystemPromptClick();
	}

	export function hasWork() {
		return !!(
			uploadedFiles.length ||
			mcpResourceStore.hasAttachments ||
			(message && (!lastExample?.id || message !== lastExample.after))
		);
	}
	export function canTransfer(requireBlank = true) {
		return (
			!isLoading &&
			(!requireBlank || !message) &&
			!uploadedFiles.length &&
			!mcpResourceStore.hasAttachments
		);
	}
	/** Only swap an intact example in an otherwise clean composer. */
	export function canStageExample() {
		return !(
			disabled ||
			isLoading ||
			uploadedFiles.length ||
			mcpResourceStore.hasAttachments ||
			(message && (message !== lastExample?.after || lastExample.before))
		);
	}

	export function stageExample(prompt: string, id?: ExampleID) {
		if (!canStageExample()) return false;

		void useExample(prompt, id);

		return true;
	}

	/** An untouched suggestion can be swapped. Keep the user's own draft and attachments. */
	export async function useExample(prompt: string, id?: ExampleID) {
		if (disabled || isLoading) return;

		const draft = lastExample?.after === message ? lastExample.before : message.trimEnd();

		message = draft ? `${draft}\n\n${prompt}` : prompt;
		lastExample = { after: message, before: draft, id };
		await tick();
		chatFormRef?.focusEnd();
	}

	/** Adds a Markdown quote to the draft, on a paragraph of its own, for the reader's question. */
	export async function appendQuote(quote: string) {
		const draft = message.trimEnd();

		message = draft ? `${draft}\n\n${quote}\n\n` : `${quote}\n\n`;
		await tick();
		chatFormRef?.focusEnd();
	}

	function handleUploadedFileRemove(fileId: string) {
		onFileRemove?.(fileId);
	}

	// Auto-focus must not steal focus already claimed elsewhere (e.g. the system
	// message editor opened just before a navigation)
	function focusFormUnlessCaptured() {
		const active = document.activeElement;

		if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) return;

		chatFormRef?.focus();
	}

	onMount(() => {
		if (!deviceStore.isMobile) {
			setTimeout(focusFormUnlessCaptured, 100);
		}
	});

	afterNavigate((navigation) => {
		lastExample = undefined;

		if (navigation?.from != null && !deviceStore.isMobile) {
			setTimeout(focusFormUnlessCaptured, 100);
		}
	});

	$effect(() => {
		if (previousIsLoading && !isLoading) {
			setTimeout(focusFormUnlessCaptured, 10);
		}

		previousIsLoading = isLoading;
	});
</script>

<div bind:this={formWrapperEl} class="chat-screen-form-wrapper">
	{#if IS_PICO_BUILD && !disabled && !isLoading && canTransfer()}
		<QuoteExample choose={chooseAnswer} custom={() => chatFormRef?.focusEnd()} />
	{/if}

	{#if followUp && !disabled && canTransfer()}
		<button
			class="pointer-events-auto mb-2 rounded-full border bg-background px-4 py-2 text-left text-sm shadow-sm hover:bg-muted"
			onclick={() => followUp && stageExample(followUp)}
			type="button">{followUp}</button
		>
	{/if}

	<ChatForm
		bind:this={chatFormRef}
		bind:uploadedFiles
		bind:value={message}
		class="mx-auto max-w-3xl {className}"
		{disabled}
		{isLoading}
		onFilesAdd={handleFilesAdd}
		{onStop}
		onSubmit={handleSubmit}
		onSystemPromptClick={handleSystemPromptClick}
		onUploadedFileRemove={handleUploadedFileRemove}
	/>
</div>
