<script lang="ts">
	import '../app.css';
	import { browser } from '$app/environment';
	import { afterNavigate, goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import {
		DialogRecordingNotice,
		ServerLoadingSplash,
		ShareChatMenu,
		SidebarNavigation
	} from '$lib/components/app';
	import PicoModelDownloads, {
		type PicoDownloadStatus
	} from '$lib/components/app/server/PicoModelDownloads.svelte';
	import { PwaMetaTags, PwaRefreshAlert } from '$lib/components/pwa';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import {
		DASHBOARD_ROUTE_ID,
		FAVICON_PATHS,
		FAVICON_SELECTORS,
		HEADERS,
		IS_PICO_BUILD,
		MODELS_ROUTE_ID,
		NEW_CHAT_TAB_ID,
		SETTINGS_KEYS,
		SHARE_LINK_ROUTE_ID,
		TOOLTIP_DELAY_DURATION
	} from '$lib/constants';
	import { useKeyboardShortcuts } from '$lib/hooks/use-keyboard-shortcuts.svelte';
	import { usePwa } from '$lib/hooks/use-pwa.svelte';
	import { useSharedChatNotices } from '$lib/hooks/use-shared-chat-notices.svelte';
	import { i18n } from '$lib/i18n';
	import { RouterService } from '$lib/services/router.service';
	import {
		chatStorageStore,
		chatStore,
		conversationsStore,
		deviceStore,
		mcpStore,
		modelsStore,
		recordingNoticeStore,
		serverStore,
		settingsStore,
		sharedChatsStore,
		tabsStore,
		toolsStore,
		uiStore,
		versionStore
	} from '$lib/stores';
	import { initStores } from '$lib/stores/init';
	import { ApiError, apiFetch } from '$lib/utils/api-fetch';
	import { getAuthHeaders } from '$lib/utils/api-headers';
	import { removeInviteApiKeyFromUrl } from '$lib/utils/invite-api-key';
	import { removePicoSetupTicketFromUrl } from '$lib/utils/pico-setup-sign-in';
	import { ModeWatcher } from 'mode-watcher';
	import { untrack } from 'svelte';
	import { onMount } from 'svelte';
	import { Toaster } from 'svelte-sonner';
	import { pwaAssetsHead } from 'virtual:pwa-assets/head';

	let { children } = $props();

	let storesInitialized = $state(false);
	let downloadStatus = $state<PicoDownloadStatus | null>(null);
	let checkingFirstModel = $state(true);
	let reconnectingDownloads = $state(false);

	let checkFirstModel = $derived(
		IS_PICO_BUILD &&
			serverStore.isPicoServer &&
			page.status < 400 &&
			(page.route.id === '/(chat)' || page.route.id === '/(chat)/chat/[id]')
	);
	let showDownloads = $derived(checkFirstModel && downloadStatus?.has_chat_model === false);
	let showModelCheck = $derived(checkFirstModel && checkingFirstModel);

	// a chat opened by its share link stands alone: its reader may have no account, so nothing else of the app starts
	let isShareLink = $derived(page.route.id === SHARE_LINK_ROUTE_ID);

	// migrations and store startup, ordered explicitly instead of import side effects
	$effect.pre(() => {
		if (isShareLink) return;

		untrack(() => {
			void initStores().then(() => {
				storesInitialized = true;
			});
		});
	});
	i18n.init();

	let innerHeight = $state<number | undefined>();
	let innerWidth = $state(browser ? window.innerWidth : 0);

	let chatSidebar: { editActiveConversation?: () => void } | undefined = $state();

	let showBuildVersion = $derived(
		settingsStore.config[SETTINGS_KEYS.SHOW_BUILD_VERSION] as boolean
	);

	// Keep the hook object intact: destructuring needRefreshByStorage reads the getter once and freezes it
	const pwa = usePwa();
	const { needRefresh, updateServiceWorker } = pwa;

	function updateFavicon() {
		const dark = deviceStore.systemTheme.isDark;

		let icoLink = document.querySelector(FAVICON_SELECTORS.ICO_48X48) as HTMLLinkElement | null;

		if (icoLink) {
			icoLink.href = dark ? FAVICON_PATHS.ICO_DARK : FAVICON_PATHS.ICO_LIGHT;
		}

		let svgLink = document.querySelector(FAVICON_SELECTORS.SVG_ANY) as HTMLLinkElement | null;

		if (svgLink) {
			svgLink.href = dark ? FAVICON_PATHS.SVG_DARK : FAVICON_PATHS.SVG_LIGHT;
		}
	}

	function navigateToTab(direction: -1 | 1) {
		// only makes sense with conversation tabs enabled
		if (IS_PICO_BUILD || !settingsStore.config.conversationTabs) return;

		const openTabs = tabsStore.openTabs;

		if (openTabs.length === 0) return;

		const activeId = page.params.id ?? NEW_CHAT_TAB_ID;
		const idx = openTabs.indexOf(activeId);
		// active tab not in list (e.g. a non-chat route): start from an edge
		const targetIdx =
			idx === -1
				? direction === 1
					? 0
					: openTabs.length - 1
				: (idx + direction + openTabs.length) % openTabs.length;

		void tabsStore.activate(openTabs[targetIdx]);
	}

	function navigateToConversation(direction: -1 | 1) {
		const allConvs = conversationsStore.conversations;

		if (allConvs.length === 0) return;

		const currentId = page.params.id;

		if (!currentId) {
			goto(RouterService.chat(allConvs[direction === 1 ? 0 : allConvs.length - 1].id));

			return;
		}

		const idx = allConvs.findIndex((c) => c.id === currentId);

		if (idx === -1) return;

		const targetIdx = idx + direction;

		if (targetIdx >= 0 && targetIdx < allConvs.length) {
			goto(RouterService.chat(allConvs[targetIdx].id));
		} else {
			conversationsStore.openNewChat();
		}
	}

	// the models page returns to wherever it was reached from, by any kind of navigation
	afterNavigate(() => {
		removeInviteApiKeyFromUrl();

		if (IS_PICO_BUILD) removePicoSetupTicketFromUrl();

		uiStore.rememberModelsReturnRoute();
	});

	// Global keyboard shortcuts
	const { handleKeydown } = useKeyboardShortcuts({
		editActiveConversation: () => chatSidebar?.editActiveConversation?.(),
		navigateToNextConversation: () => navigateToConversation(1),
		navigateToNextTab: () => navigateToTab(1),
		navigateToPrevConversation: () => navigateToConversation(-1),
		navigateToPrevTab: () => navigateToTab(-1)
	});

	function checkApiKey() {
		const apiKey = settingsStore.config.apiKey;

		// Without a stored key there is nothing to re-validate here; the keyless
		// 401 case is handled by validateApiKey() at navigation time, and the
		// reload below must never fire in a keyless loop.
		if (!apiKey || apiKey.trim() === '') {
			return;
		}

		untrack(() => {
			if (
				(page.route.id === '/(chat)' ||
					page.route.id === '/(chat)/chat/[id]' ||
					page.route.id === MODELS_ROUTE_ID ||
					page.route.id === DASHBOARD_ROUTE_ID) &&
				page.status !== 401 &&
				page.status !== 403
			) {
				const headers: Record<string, string> = {
					'Content-Type': 'application/json',
					[HEADERS.AUTHORIZATION]: `${HEADERS.BEARER}${apiKey.trim()}`
				};

				fetch(`${base}/props`, { headers })
					.then((response) => {
						if (response.status === 401 || response.status === 403) {
							window.location.reload();
						}
					})
					.catch((e) => {
						console.error('Error checking API key:', e);
					});
			}
		});
	}

	onMount(() => {
		updateFavicon();

		// snapshot of every backend running stream on first load, populates the sidebar spinners
		// so the user sees each conv that has a live inference, even ones not opened yet
		if (!isShareLink) void chatStore.syncRemoteRunningStreams();
	});

	// refresh that snapshot when the tab returns to the foreground, a stream may have advanced
	// or ended while it was hidden. snapshot only, no polling
	function handleVisibilityChange() {
		if (document.visibilityState !== 'visible' || isShareLink) return;

		void chatStore.syncRemoteRunningStreams();

		if (IS_PICO_BUILD) sharedChatsStore.handleChange();
	}

	$effect(() => {
		void deviceStore.systemTheme.isDark;

		updateFavicon();
	});

	// Initialize server properties on app load (run once)
	$effect(() => {
		if (!storesInitialized) return;

		// Only fetch if we don't already have props
		if (!serverStore.props) {
			untrack(() => {
				serverStore.fetch();
			});
		}
	});

	$effect(() => {
		if (!checkFirstModel) return;

		void settingsStore.config.apiKey;
		checkingFirstModel = true;
		downloadStatus = null;
		reconnectingDownloads = false;

		const controller = new AbortController();

		let timer: ReturnType<typeof setTimeout> | undefined;
		let inFlight = false;
		let retryInitialCheck = false;

		async function checkDownloads() {
			if (inFlight || controller.signal.aborted || document.hidden) return;

			inFlight = true;
			clearTimeout(timer);

			try {
				const next = await apiFetch<PicoDownloadStatus>('/api/download-status', {
					authOnly: true,
					cache: 'no-store',
					signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
				});

				if (controller.signal.aborted) return;

				// Older servers return status only for explicitly requested model IDs.
				if (typeof next?.has_chat_model !== 'boolean' || !Array.isArray(next.models)) {
					retryInitialCheck = false;

					return;
				}

				if (next.has_chat_model && (showDownloads || retryInitialCheck)) {
					await serverStore.fetch({ background: true });

					if (controller.signal.aborted) return;

					if (!serverStore.error) await modelsStore.fetch(true);

					if (controller.signal.aborted) return;

					if (serverStore.error || modelsStore.error) {
						reconnectingDownloads = true;

						return;
					}
				}

				downloadStatus = next;
				retryInitialCheck = false;
				reconnectingDownloads = false;
			} catch (error) {
				if (!controller.signal.aborted) {
					reconnectingDownloads = showDownloads;
					retryInitialCheck =
						downloadStatus === null &&
						(!(error instanceof ApiError) ||
							error.status === 408 ||
							error.status === 429 ||
							(error.status >= 500 && error.status !== 501));
				}
			} finally {
				inFlight = false;

				if (!controller.signal.aborted) {
					checkingFirstModel = retryInitialCheck;

					if ((showDownloads || retryInitialCheck) && !document.hidden) {
						timer = setTimeout(checkDownloads, 1500);
					}
				}
			}
		}

		function handleDownloadVisibility() {
			if (document.hidden) clearTimeout(timer);
			else void checkDownloads();
		}

		document.addEventListener('visibilitychange', handleDownloadVisibility);
		window.addEventListener('pageshow', checkDownloads);
		void checkDownloads();

		return () => {
			controller.abort();
			clearTimeout(timer);
			document.removeEventListener('visibilitychange', handleDownloadVisibility);
			window.removeEventListener('pageshow', checkDownloads);
		};
	});

	$effect(() => {
		if (!IS_PICO_BUILD || !storesInitialized) return;

		serverStore.dashboardAvailable = null;

		if (!serverStore.isPicoServer || page.status >= 400) return;

		const controller = new AbortController();

		// Dashboard requests stay on this Mac, including on a cluster member.
		void fetch(base + '/api/dashboard/access', {
			cache: 'no-store',
			credentials: 'omit',
			headers: getAuthHeaders(),
			redirect: 'error',
			signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
		})
			.then((response) => {
				if (controller.signal.aborted) return;

				const access = response.headers.get('X-Pico-Dashboard-Access');

				serverStore.dashboardAvailable =
					response.status === 204 && (access === 'full' || access === 'overview');
			})
			.catch(() => {
				if (!controller.signal.aborted) serverStore.dashboardAvailable = false;
			});

		return () => controller.abort();
	});

	// List Pico Server's own tools once its props say it is Pico, and again for a new API key
	$effect(() => {
		if (!storesInitialized || !serverStore.isPicoServer) return;

		void settingsStore.config.apiKey;

		untrack(() => {
			void toolsStore.fetchPicoTools();
		});
	});

	// Tell people what Pico Server records once the UI can reach it, after sign-in when it asks for one
	$effect(() => {
		if (!storesInitialized || !serverStore.isPicoServer) return;

		if (page.status === 401 || page.status === 403) return;

		void settingsStore.config.apiKey;

		untrack(() => {
			void recordingNoticeStore.load();
		});
	});

	// Keep chats in the store the saved choice, the server props and the API key call for
	$effect(() => {
		if (!storesInitialized) return;

		void serverStore.props;
		void settingsStore.config.apiKey;

		untrack(() => {
			void chatStorageStore.sync();
		});
	});

	// List the chats others share with this account, and again for a new API key
	$effect(() => {
		if (!IS_PICO_BUILD || !storesInitialized) return;

		void serverStore.props;
		void settingsStore.config.apiKey;

		untrack(() => {
			void sharedChatsStore.load();
		});
	});

	useSharedChatNotices(() => IS_PICO_BUILD && storesInitialized && !isShareLink);

	// Sync settings when server props are loaded
	$effect(() => {
		const serverProps = serverStore.props;

		if (serverProps) {
			untrack(() => {
				settingsStore.syncWithServerDefaults();
			});
		}
	});

	// Inject custom CSS at runtime through an action on the head style node
	// textContent keeps the value as text, never parsed as HTML
	function customCss(node: HTMLStyleElement) {
		$effect(() => {
			node.textContent = (settingsStore.config.customCss as string | undefined) ?? '';
		});
	}

	// Fetch router models when in router mode (for status and modalities)
	// Wait for models to be loaded first, run only once
	let routerModelsFetched = false;

	$effect(() => {
		const isRouter = serverStore.isRouterMode;
		const modelsCount = modelsStore.models.length;

		// Only fetch router models once when we have models loaded and in router mode
		if (isRouter && modelsCount > 0 && !routerModelsFetched) {
			routerModelsFetched = true;

			untrack(() => {
				modelsStore.fetchRouterModels();
			});
		}
	});

	// Live model status and load progress via the /models/sse feed (router mode)
	$effect(() => {
		if (!browser) return;

		if (!serverStore.isRouterMode) return;

		untrack(() => {
			modelsStore.status.subscribe();
		});

		return () => {
			modelsStore.status.unsubscribe();
		};
	});

	// Background MCP server health checks on app load.
	// Health-check every configured server with a URL - including disabled ones -
	// so the /mcp-servers page can display health metadata for servers that are
	// currently turned off. Disabled servers never get promoted to active
	// connections (see runHealthCheck), so their tools/prompts/resources stay
	// out of the chat-side stores.
	// Only IDLE servers are checked; already-resolved (SUCCESS / ERROR) servers
	// keep their existing state, so adding or removing a server does not flash
	// every other card back through skeleton state.
	$effect(() => {
		if (!browser) return;

		const mcpServers = mcpStore.getServers();
		const serversWithUrls = mcpServers.filter((s) => s.url.trim());

		if (serversWithUrls.length > 0) {
			untrack(() => {
				// Run health checks in background (don't await)
				mcpStore.runHealthChecksForServers(serversWithUrls, true).catch((error) => {
					console.warn('[layout] MCP health checks failed:', error);
				});
			});
		}
	});

	// Monitor API key changes and redirect to error page if removed or changed when required
	$effect(() => {
		checkApiKey();
	});
</script>

<svelte:head>
	{#if pwaAssetsHead.themeColor}
		<meta content={pwaAssetsHead.themeColor.content} name="theme-color" />
	{/if}

	{#if settingsStore.config.customCss}
		<style use:customCss></style>
	{/if}

	{#each pwaAssetsHead.links as link (link.href)}
		<link {...link} />
	{/each}

	<PwaMetaTags />
</svelte:head>

<svelte:window
	bind:innerHeight
	bind:innerWidth
	onkeydown={showDownloads || showModelCheck || isShareLink ? undefined : handleKeydown}
/>
<svelte:document onvisibilitychange={handleVisibilityChange} />

<Tooltip.Provider delayDuration={TOOLTIP_DELAY_DURATION}>
	{#if isShareLink}
		{@render children?.()}
	{:else if showDownloads && downloadStatus}
		<PicoModelDownloads reconnecting={reconnectingDownloads} status={downloadStatus} />
	{:else if showModelCheck}
		<ServerLoadingSplash class="min-h-dvh" />
	{:else}
		<div class="flex flex-col md:flex-row">
			<SidebarNavigation />

			<!-- min-w-0 lets the chat column shrink below its content width, so wide
			     code blocks and tables scroll inside their own containers instead of
			     stretching the page into a horizontal scrollbar -->
			<div class="min-w-0 flex-1">
				{@render children?.()}
			</div>
		</div>

		<DialogRecordingNotice />

		{#if IS_PICO_BUILD}
			<ShareChatMenu />
		{/if}
	{/if}

	<ModeWatcher />

	<Toaster closeButton richColors />
</Tooltip.Provider>

<!-- PWA update prompt + version -->
<div class="fixed right-4 bottom-4 z-9999 flex flex-col items-end gap-1">
	{#if showBuildVersion && versionStore.build}
		<span class="text-[10px] tabular-nums text-muted-foreground">{versionStore.build}</span>
	{/if}

	<PwaRefreshAlert
		forceReload={pwa.needRefreshByStorage}
		needRefresh={$needRefresh || pwa.needRefreshByStorage}
		{updateServiceWorker}
	/>
</div>
