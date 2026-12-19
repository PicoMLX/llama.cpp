<script lang="ts">
	import { goto, replaceState } from '$app/navigation';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { DialogModelNotAvailable } from '$lib/components/app';
	import { APP_NAME, IS_PICO_BUILD, ROUTES, URL_PARAMS } from '$lib/constants';
	import { RouterService } from '$lib/services/router.service';
	import { chatStore, conversationsStore, modelsStore, serverStore } from '$lib/stores';

	let chatId = $derived(page.params.id);
	let currentChatId: string | undefined = undefined;
	const citation = $derived(IS_PICO_BUILD ? RouterService.citedMessage(page.url.hash) : undefined);
	let currentCitation: string | undefined;

	// URL parameters for prompt and model selection
	let qParam = $derived(page.url.searchParams.get(URL_PARAMS.QUERY));
	let modelParam = $derived(page.url.searchParams.get(URL_PARAMS.MODEL));

	// Dialog state for model not available error
	let showModelNotAvailable = $state(false);
	let requestedModelName = $state('');
	let availableModelNames = $derived(modelsStore.models.map((m) => m.model));

	// Track if URL params have been processed for this chat
	let urlParamsProcessed = $state(false);

	/**
	 * Clear URL params after message is sent to prevent re-sending on refresh
	 */
	function clearUrlParams() {
		const url = new URL(page.url);

		url.searchParams.delete(URL_PARAMS.QUERY);
		url.searchParams.delete(URL_PARAMS.MODEL);
		replaceState(url.toString(), {});
	}

	async function handleUrlParams() {
		// Ensure models are loaded first
		await modelsStore.fetch();

		// Handle model parameter - select model if provided
		if (modelParam && (!serverStore.isPicoServer || serverStore.supportsModelSelection)) {
			const model = modelsStore.findModelByName(modelParam);

			if (model) {
				try {
					await modelsStore.selectModelById(model.id, { fromLink: true });
				} catch (error) {
					console.error('Failed to select model:', error);
					requestedModelName = modelParam;
					showModelNotAvailable = true;

					return;
				}
			} else {
				// Model not found - show error dialog
				requestedModelName = modelParam;
				showModelNotAvailable = true;

				return;
			}
		}

		// Handle ?q= parameter - send message in current conversation
		if (qParam !== null) {
			await chatStore.sendMessage(qParam);
			// Clear URL params after message is sent
			clearUrlParams();
		} else if (modelParam) {
			// Clear params even if no message was sent (just model selection)
			clearUrlParams();
		}

		urlParamsProcessed = true;
	}

	afterNavigate(() => {
		if (IS_PICO_BUILD) return;

		setTimeout(() => {
			void modelsStore.selectModelFromLastAssistantResponse();
		}, 100);
	});

	$effect(() => {
		const id = chatId;
		const target = citation;
		const changedChat = id !== currentChatId;
		const changedCitation = target !== currentCitation;

		currentCitation = target;

		if (id && (changedChat || changedCitation)) {
			currentChatId = id;

			if (changedChat) urlParamsProcessed = false;

			// Skip loading if this conversation is already active (e.g., just created)
			if (
				conversationsStore.activeConversation?.id === id &&
				(!target || conversationsStore.activeMessages.some((m) => m.id === target))
			) {
				void chatStore.discoverActiveStream(id);

				if ((qParam !== null || modelParam !== null) && !urlParamsProcessed) {
					handleUrlParams();
				}

				return;
			}

			(async () => {
				const isCurrent = () => chatId === id && citation === target;
				const success = await conversationsStore.loadConversation(id, target, isCurrent);

				if (!isCurrent()) return;

				if (!success) {
					await goto(ROUTES.START);

					return;
				}

				chatStore.syncLoadingStateForChat(id);
				// server probe (with localStorage fallback) and attach
				await chatStore.discoverActiveStream(id);

				if (!isCurrent()) return;

				// a message queued here may have finished its turn while another chat was open
				await chatStore.flushPendingMessage(id);

				if (!isCurrent()) return;

				if ((qParam !== null || modelParam !== null) && !urlParamsProcessed) {
					await handleUrlParams();
				}
			})();
		}
	});

	$effect(() => {
		if (typeof window === 'undefined' || typeof document === 'undefined') return;

		// when the tab comes back to the foreground, re-run discovery to catch any race
		// where the initial mount probe missed an active session
		const onVisibility = () => {
			if (document.visibilityState !== 'visible') return;

			if (!chatId) return;

			void chatStore.discoverActiveStream(chatId);
		};

		document.addEventListener('visibilitychange', onVisibility);

		return () => document.removeEventListener('visibilitychange', onVisibility);
	});
</script>

<svelte:head>
	<title>{conversationsStore.activeConversation?.name || 'Chat'} - {APP_NAME}</title>
</svelte:head>

<DialogModelNotAvailable
	bind:open={showModelNotAvailable}
	availableModels={availableModelNames}
	modelName={requestedModelName}
/>
