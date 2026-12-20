<script lang="ts">
	import ModelLoadHighlight from '../ModelLoadHighlight.svelte';
	import PicoResponseSettings from './PicoResponseSettings.svelte';
	import { ChevronDown, Loader2 } from '@lucide/svelte';
	import {
		ModelId,
		ModelsSelectorDrawer,
		ModelsSelectorDropdown,
		ModelsSelectorList,
		ModelsSelectorOption,
		ModelsSelectorTriggerIcon
	} from '$lib/components/app';
	import * as Popover from '$lib/components/ui/popover';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import {
		DROPDOWN_MENU_CONTENT_SEARCH_SELECTOR,
		IS_PICO_BUILD,
		MODEL_ICON,
		SETTINGS_KEYS
	} from '$lib/constants';
	import { KeyboardKey, ServerModelStatus } from '$lib/enums';
	import { useChatFormModel } from '$lib/hooks/use-chat-form-model.svelte';
	import { useModelsSelector } from '$lib/hooks/use-models-selector.svelte';
	import { useReasoningMenu } from '$lib/hooks/use-reasoning-menu.svelte';
	import { t } from '$lib/i18n';
	import {
		conversationsStore,
		deviceStore,
		modelsStore,
		serverStore,
		settingsStore,
		uiStore
	} from '$lib/stores';
	import { type ModelItem, modelLoadFraction } from '$lib/utils';
	import { untrack } from 'svelte';

	interface Props {
		/** Model to show, when the caller owns it, e.g. the model of one message. */
		currentModel?: string | null;
		disabled?: boolean;
		forceForegroundText?: boolean;
		onModelChange?: (modelId: string, modelName: string) => Promise<boolean> | boolean | void;
		useGlobalSelection?: boolean;
	}

	let {
		currentModel = null,
		disabled = false,
		forceForegroundText = false,
		onModelChange,
		useGlobalSelection = false
	}: Props = $props();

	// one setting for every model id in the selector: the trigger and the rows
	let showOrgName = $derived(settingsStore.config[SETTINGS_KEYS.SHOW_MODEL_ORG_NAME] ?? true);

	// a phone opens the picker in a drawer, a desktop keeps the anchored dropdown
	let isMobile = $derived(deviceStore.isMobile);
	let isOffline = $derived(!!serverStore.error);

	let isOpen = $state(false);
	let highlightedId = $state<string | null>(null);

	const formModel = useChatFormModel({ synchronizeSelection: () => !IS_PICO_BUILD });
	const summaryId = $props.id();
	// Only the composer owns chat preferences. Retry pickers change one reply.
	const reasoning =
		IS_PICO_BUILD && untrack(() => useGlobalSelection) ? useReasoningMenu() : undefined;
	const responseSettings = $derived.by(() => {
		if (!reasoning) return;

		const documents =
			serverStore.supportsSearchSource('documents') &&
			conversationsStore.preferences.canSearch('documents');
		const web =
			serverStore.supportsSearchSource('web') && conversationsStore.preferences.canSearch('web');

		if (reasoning.modelSupportsThinking || documents || web)
			return { documents, reasoning, summaryId, web };
	});

	// the store's pick wins while it differs from the conversation's model: the
	// trigger follows the model the user just picked, whose load state and
	// progress it reports, not the one the last answer came from
	let selectorModel = $derived.by(() => {
		const storeModel = modelsStore.selectedModelName;

		if (storeModel && storeModel !== formModel.conversationModel) {
			return storeModel;
		}

		return formModel.conversationModel;
	});

	// the caller's model comes first, then the pick, then the conversation's
	let displayModel = $derived(currentModel ?? selectorModel);

	const ms = useModelsSelector({
		currentModel: () => displayModel,
		onModelChange: () => onModelChange,
		onOpenChange: (open) => {
			isOpen = open;
			highlightedId = null;
		},
		useGlobalSelection: () => useGlobalSelection
	});

	const selectedOption = $derived(ms.getDisplayOption());
	const triggerModel = $derived(selectedOption?.model ?? null);

	let triggerStatus = $derived(
		triggerModel
			? modelsStore.routerModels.find((m) => m.id === triggerModel)?.status?.value
			: undefined
	);
	let triggerLoading = $derived(
		!!triggerModel &&
			(triggerStatus === ServerModelStatus.LOADING ||
				modelsStore.status.isOperationInProgress(triggerModel))
	);
	let triggerLoadPercent = $derived(
		triggerModel && triggerLoading
			? Math.round(modelLoadFraction(modelsStore.status.getLoadProgress(triggerModel)) * 100)
			: 0
	);

	$effect(() => {
		void ms.searchTerm;
		highlightedId = null;
	});

	function renderedModelRows(event: KeyboardEvent): HTMLElement[] {
		const picker = (event.currentTarget as HTMLElement).closest(
			'[data-slot="dropdown-menu-content"], [data-slot="drawer-content"]'
		);

		return picker
			? [...picker.querySelectorAll<HTMLElement>('[role="option"][data-model-id]')].filter(
					(row) =>
						!row.closest(
							'.collapsible-region[data-expanded="false"], [inert], [aria-hidden="true"]'
						) &&
						row.getClientRects().length > 0 &&
						getComputedStyle(row).visibility !== 'hidden'
				)
			: [];
	}

	function moveHighlight(direction: 1 | -1, rows: HTMLElement[]) {
		const len = rows.length;

		if (len === 0) {
			highlightedId = null;

			return;
		}

		let index = rows.findIndex((row) => row.dataset.modelId === highlightedId);

		if (index === -1) {
			index = direction === 1 ? 0 : len - 1;
		} else {
			index = (index + direction + len) % len;
		}

		highlightedId = rows[index].dataset.modelId ?? null;
		rows[index].scrollIntoView({ block: 'nearest' });
	}

	// Alt+Enter only unloads and keeps the picker open.
	async function handleModelKeyAction(modelId: string, unload: boolean) {
		if (IS_PICO_BUILD || !unload) {
			void ms.handleSelect(modelId);

			return;
		}

		const status = modelsStore.getModelStatus(modelId);

		if (status === ServerModelStatus.LOADING) return;

		await modelsStore.status.unload(modelId);
	}

	function handleSearchKeyDown(event: KeyboardEvent) {
		if (event.isComposing) return;

		if (event.key === KeyboardKey.TAB && responseSettings && !event.shiftKey) {
			// Allow keyboard focus to enter the preferences before the model list.
			event.stopPropagation();
		} else if (event.key === KeyboardKey.ARROW_DOWN) {
			event.preventDefault();
			moveHighlight(1, renderedModelRows(event));
		} else if (event.key === KeyboardKey.ARROW_UP) {
			event.preventDefault();
			moveHighlight(-1, renderedModelRows(event));
		} else if (event.key === KeyboardKey.ENTER) {
			event.preventDefault();
			const rows = renderedModelRows(event);

			if (highlightedId && rows.some((row) => row.dataset.modelId === highlightedId)) {
				void handleModelKeyAction(highlightedId, event.altKey);
			} else {
				highlightedId = rows[0]?.dataset.modelId ?? null;
			}
		}
	}

	// the details drawer's chat actions finish the pick, so an open picker closes too
	$effect(() => {
		if (!uiStore.modelsSelectorCloseSignal) return;

		untrack(() => {
			if (isOpen) ms.handleOpenChange(false);
		});
	});

	let lastOpenSignal = untrack(() => uiStore.modelsSelectorOpenSignal);

	$effect(() => {
		const signal = uiStore.modelsSelectorOpenSignal;

		if (signal === lastOpenSignal) return;

		lastOpenSignal = signal;

		if (IS_PICO_BUILD && useGlobalSelection) untrack(() => ms.handleOpenChange(true));
	});

	// bits-ui auto-focuses the opened content, which can yank the page scroll: the
	// content prevents that and this focuses the search input instead
	$effect(() => {
		if (!isOpen || isMobile) return;

		let frames = 0;
		let handle = requestAnimationFrame(function focusSearch() {
			const input = document.querySelector<HTMLElement>(DROPDOWN_MENU_CONTENT_SEARCH_SELECTOR);

			if (input) {
				input.focus({ preventScroll: true });

				return;
			}

			if (frames++ < 20) handle = requestAnimationFrame(focusSearch);
		});

		return () => cancelAnimationFrame(handle);
	});

	export function open() {
		ms.handleOpenChange(true);
	}
</script>

{#snippet selectorTriggerInner()}
	<ModelsSelectorTriggerIcon
		class="mr-0.375 size-3.5 max-md:size-4 shrink-0"
		option={selectedOption}
	/>

	<span class="flex min-w-0 items-center gap-0.5">
		{#if selectedOption}
			<ModelId
				aliases={IS_PICO_BUILD ? selectedOption.aliases : undefined}
				class="min-w-0 overflow-hidden"
				hideOrgName={!showOrgName}
				hideQuantization
				hideTags={IS_PICO_BUILD ? true : undefined}
				modelId={selectedOption.model}
				readableName={IS_PICO_BUILD}
			/>
		{:else}
			<span class="min-w-0 font-medium">Select model</span>
		{/if}

		{#if responseSettings}
			<PicoResponseSettings {...responseSettings} summary />
		{/if}
	</span>

	{#if ms.updating || ms.isLoadingModel || triggerLoading}
		<Loader2 class="h-3 w-3.5 shrink-0 animate-spin" />
	{:else}
		<ChevronDown class="h-3 w-3.5 shrink-0" />
	{/if}

	{#if triggerLoading}
		<ModelLoadHighlight percent={triggerLoadPercent} />
	{/if}
{/snippet}

{#snippet modelOption(item: ModelItem, hideOrgName: boolean)}
	{@const { option } = item}
	{@const isSelected =
		ms.activeId === option.id || (IS_PICO_BUILD && displayModel === option.model)}
	{@const isHighlighted = option.id === highlightedId}
	{@const isFav = ms.isFavorite(option.model)}

	<ModelsSelectorOption
		{hideOrgName}
		{isFav}
		{isHighlighted}
		{isSelected}
		onKeyDown={(event) => {
			if (event.key === KeyboardKey.ENTER || event.key === KeyboardKey.SPACE) {
				event.preventDefault();
				void handleModelKeyAction(option.id, event.altKey);
			}
		}}
		onMouseEnter={() => (highlightedId = option.id)}
		onSelect={ms.handleSelect}
		{option}
		showVariant={ms.ambiguousModelIds.has(option.id)}
	/>
{/snippet}

{#snippet pickerList(listClass: string)}
	<div class={['models-list', listClass]}>
		{#if !ms.isCurrentModelInCache && displayModel}
			<!-- Show unavailable model as first option (disabled) -->
			<button
				aria-disabled="true"
				aria-selected="true"
				class="flex w-full cursor-not-allowed items-center bg-red-400/10 p-2 text-left text-sm text-red-400"
				disabled
				role="option"
				type="button"
			>
				<ModelId
					class="flex-1"
					hideOrgName={!showOrgName}
					hideQuantization
					modelId={displayModel}
					readableName={IS_PICO_BUILD}
				/>

				<span class="ml-2 text-xs whitespace-nowrap opacity-70">(not available)</span>
			</button>
		{/if}

		{#if ms.isEmpty}
			<p class="px-4 py-3 text-sm text-muted-foreground">{ms.emptyMessage}</p>
		{/if}

		<ModelsSelectorList
			activeId={ms.activeId}
			currentModel={displayModel}
			favorites={ms.favoriteItems}
			groups={ms.groupedFilteredOptions}
			loaded={ms.loadedItems}
			onSelect={ms.handleSelect}
			renderOption={modelOption}
			sectionHeaderClass="[&:not(:first-child)]:mt-2 mb-1 px-2 py-2.5 text-sm font-semibold text-foreground/80 select-none"
			{showOrgName}
		/>
	</div>
{/snippet}

{#snippet manageModelsFooter()}
	<button
		class="w-full rounded-md px-3 py-3 text-left text-sm hover:bg-accent"
		onclick={() => {
			ms.handleOpenChange(false);
			uiStore.openModelsManager();
		}}
		type="button">Manage models</button
	>
{/snippet}

{#snippet fixedModel()}
	<span
		aria-label="Response model"
		class="inline-flex min-w-0 items-center px-1.5 py-1 text-xs text-muted-foreground"
	>
		{#if modelsStore.activeModelId}
			<ModelId
				hideOrgName
				hideQuantization
				hideTags
				modelId={modelsStore.activeModelId}
				readableName
			/>
		{:else}
			{t('pico.models.empty')}
		{/if}
	</span>
{/snippet}

{#if IS_PICO_BUILD && !ms.isMultiModel}
	{#if responseSettings}
		<Popover.Root>
			<Popover.Trigger
				aria-describedby={summaryId}
				aria-label="Response settings"
				class="flex min-w-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-xs hover:bg-accent max-md:min-h-9"
				disabled={disabled || isOffline}
			>
				{@render fixedModel()}

				<PicoResponseSettings {...responseSettings} summary />

				<ChevronDown class="size-3.5 shrink-0" />
			</Popover.Trigger>

			<Popover.Content align="end" class="w-80 max-w-[calc(100vw-2rem)] rounded-xl p-0">
				<PicoResponseSettings {...responseSettings} />
			</Popover.Content>
		</Popover.Root>
	{:else}
		{@render fixedModel()}
	{/if}
{:else if ms.loading && ms.options.length === 0 && (ms.isMultiModel || IS_PICO_BUILD)}
	<div class="flex items-center gap-2 text-xs text-muted-foreground">
		<Loader2 class="h-3.5 w-3.5 animate-spin" />

		Loading models...
	</div>
{:else if ms.options.length === 0 && (ms.isMultiModel || IS_PICO_BUILD)}
	{#if displayModel}
		<span
			class="inline-flex items-center gap-1.5 rounded-sm bg-muted-foreground/10 px-1.5 py-1 text-xs text-muted-foreground"
			style="max-width: min(calc(100cqw - 10rem), 48rem)"
		>
			{#if IS_PICO_BUILD}
				<ModelId hideOrgName hideQuantization hideTags modelId={displayModel} readableName />
			{:else}
				<MODEL_ICON class="h-3.5 w-3.5 shrink-0" />
			{/if}
		</span>
	{:else}
		<span class="text-xs text-muted-foreground"
			>{IS_PICO_BUILD ? t('pico.models.empty') : 'No models yet.'}</span
		>
	{/if}
{:else if ms.isMultiModel || IS_PICO_BUILD}
	{#if isMobile}
		<button
			aria-describedby={responseSettings?.summaryId}
			aria-label={IS_PICO_BUILD ? 'Model for the next response' : undefined}
			class="relative inline-grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1 rounded-sm bg-background px-1.5 py-1 text-xs shadow-sm transition hover:bg-muted-foreground/20 max-md:gap-1.5 max-md:h-7 max-md:px-2.25 max-md:py-1 max-md:text-[13px] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-muted-foreground/15 dark:text-secondary-foreground"
			disabled={disabled || ms.updating}
			onclick={() => ms.handleOpenChange(true)}
			style="max-width: min(calc(100vw-4rem), 32rem)"
			type="button"
		>
			{@render selectorTriggerInner()}
		</button>

		<ModelsSelectorDrawer
			bind:open={isOpen}
			emptyMessage={ms.emptyMessage}
			footer={IS_PICO_BUILD ? manageModelsFooter : undefined}
			isEmpty={ms.isEmpty && ms.isCurrentModelInCache}
			onOpenChange={ms.handleOpenChange}
			onSearchChange={(v) => ms.setSearchTerm(v)}
			onSearchKeyDown={handleSearchKeyDown}
			searchTerm={ms.searchTerm}
		>
			{#if responseSettings}
				<PicoResponseSettings {...responseSettings} />
			{/if}

			{@render pickerList('px-2.5')}
		</ModelsSelectorDrawer>
	{:else}
		<ModelsSelectorDropdown
			bind:open={isOpen}
			currentModel={displayModel}
			disabled={disabled || isOffline}
			{highlightedId}
			{ms}
			onHighlight={(id) => (highlightedId = id)}
			onModelKeyAction={(id, unload) => void handleModelKeyAction(id, unload)}
			onSearchKeyDown={handleSearchKeyDown}
			{responseSettings}
			{showOrgName}
		/>
	{/if}
{:else if isMobile}
	<!-- a phone has no manager: the single model still gets the drawer, so its
	     load control, actions and information stay reachable -->
	<button
		class="relative inline-grid cursor-pointer grid-cols-[1fr_auto_1fr] items-center gap-1 rounded-sm bg-background px-1.5 py-1 text-xs shadow-sm transition hover:bg-muted-foreground/20 max-md:gap-1.5 max-md:h-7 max-md:px-2.25 max-md:py-1 max-md:text-[13px] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-muted-foreground/15 dark:text-secondary-foreground"
		disabled={disabled || ms.updating}
		onclick={() => ms.handleOpenChange(true)}
		style="max-width: min(calc(100vw-4rem), 32rem)"
		type="button"
	>
		{@render selectorTriggerInner()}
	</button>

	<ModelsSelectorDrawer
		bind:open={isOpen}
		emptyMessage={ms.emptyMessage}
		isEmpty={ms.isEmpty && ms.isCurrentModelInCache}
		onOpenChange={ms.handleOpenChange}
		onSearchChange={(v) => ms.setSearchTerm(v)}
		onSearchKeyDown={handleSearchKeyDown}
		searchTerm={ms.searchTerm}
	>
		{@render pickerList('px-2.5')}
	</ModelsSelectorDrawer>
{:else}
	<!-- a lone llama.cpp server has nothing to choose from: the trigger opens the
	     manager instead, so the button is its own affordance -->
	<Tooltip.Root>
		<Tooltip.Trigger>
			<!-- prevent another nested button element -->
			{#snippet child({ props })}
				<button
					{...props}
					class={[
						`inline-flex cursor-pointer items-center gap-1.5 rounded-sm bg-background px-1.5 py-1 text-xs shadow-sm transition hover:bg-muted-foreground/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-muted-foreground/15 dark:text-secondary-foreground`,
						!ms.isCurrentModelInCache
							? 'bg-red-400/10 text-red-400! hover:bg-red-400/20 hover:text-red-400'
							: forceForegroundText
								? 'text-foreground'
								: 'text-foreground',
						isOpen && 'text-foreground'
					]}
					disabled={disabled || ms.updating}
					onclick={() => ms.handleOpenChange(true)}
					style="max-width: min(calc(100cqw - 6.5rem), 32rem)"
				>
					<ModelsSelectorTriggerIcon class="mr-0.375 size-3.5 shrink-0" option={selectedOption} />

					{#if selectedOption}
						<ModelId
							class="min-w-0 overflow-hidden"
							hideOrgName={!showOrgName}
							hideQuantization
							modelId={selectedOption.model}
						/>
					{/if}

					{#if ms.updating}
						<Loader2 class="h-3 w-3.5 shrink-0 animate-spin" />
					{/if}
				</button>
			{/snippet}
		</Tooltip.Trigger>
	</Tooltip.Root>
{/if}
