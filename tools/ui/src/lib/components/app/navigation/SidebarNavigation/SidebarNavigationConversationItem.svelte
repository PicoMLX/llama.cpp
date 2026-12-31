<script lang="ts">
	import SidebarNavigationGroupSubmenu from './SidebarNavigationGroupSubmenu.svelte';
	import {
		Archive,
		Download,
		FolderInput,
		GitBranch,
		Link,
		ListChecks,
		Loader2,
		MoreHorizontal,
		PanelTopOpen,
		Pencil,
		Pin,
		PinOff,
		Share,
		Square,
		Trash2,
		Unlink
	} from '@lucide/svelte';
	import { ContextMenuActions, DropdownMenuActions } from '$lib/components/app';
	import { PersonInitials, TruncatedText } from '$lib/components/app';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import {
		FORK_TREE_DEPTH_PADDING,
		ICON_CLASS_DEFAULT,
		IS_PICO_BUILD,
		SHORTCUT_DELETE_CONVERSATION,
		SHORTCUT_EDIT_CONVERSATION,
		SHORTCUT_EXPORT_CONVERSATION,
		UI_DATA_ATTRS
	} from '$lib/constants';
	import type { MenuKind } from '$lib/enums';
	import { DatabaseService } from '$lib/services/database.service';
	import { RouterService } from '$lib/services/router.service';
	import {
		chatStore,
		conversationsStore,
		deviceStore,
		groupsStore,
		settingsStore,
		sharedChatsStore,
		sidebarDragStore,
		tabsStore,
		uiStore
	} from '$lib/stores';
	import type { MenuAction } from '$lib/types';
	import { onMount } from 'svelte';

	interface Props {
		isActive?: boolean;
		depth?: number;
		conversation: DatabaseConversation;
		isSelectionMode?: boolean;
		isSelected?: boolean;
		onDelete?: (id: string) => void;
		onEdit?: (id: string) => void;
		onSelect?: (id: string) => void;
		onStop?: (id: string) => void;
		onToggleSelect?: (id: string) => void;
		onEnterSelectionMode?: (id: string) => void;
		onSelectionClick?: (id: string, options: { shiftKey: boolean }) => void;
		onRowMouseDown?: (id: string, event: MouseEvent) => void;
	}

	let {
		conversation,
		depth = 0,
		isActive = false,
		isSelected = false,
		isSelectionMode = false,
		onDelete,
		onEdit,
		onEnterSelectionMode,
		onRowMouseDown,
		onSelect,
		onSelectionClick,
		onStop,
		onToggleSelect
	}: Props = $props();

	let renderActionsDropdown = $state(false);
	let dropdownOpen = $state(false);
	let contextMenuOpen = $state(false);
	let row = $state<HTMLElement | null>(null);

	let isLoading = $derived(chatStore.getAllLoadingChats().includes(conversation.id));
	/** Who else can read the chat, if anyone. */
	let sharing = $derived(IS_PICO_BUILD ? sharedChatsStore.sharedByMe[conversation.id] : undefined);
	let sharedWith = $derived(
		[
			...(sharing?.people.map((person) => person.name) ?? []),
			...(sharing?.has_link ? ['anyone with the link'] : [])
		].join(', ')
	);
	let isLanding = $derived(sidebarDragStore.landingConvId === conversation.id);

	// the row's own controls (the fork link, stop, its menu) keep their press
	function handlePointerDown(event: PointerEvent) {
		if (isSelectionMode) return;

		const control = (event.target as Element).closest(
			'a, button, [role="button"], [data-slot$="-trigger"]'
		);

		if (control && control !== event.currentTarget) return;

		sidebarDragStore.pressConversation(event, conversation.id);
	}

	function handleEdit(event: Event) {
		event.stopPropagation();
		onEdit?.(conversation.id);
	}

	function handleDelete(event: Event) {
		event.stopPropagation();
		onDelete?.(conversation.id);
	}

	function handleStop(event: Event) {
		event.stopPropagation();
		onStop?.(conversation.id);
	}

	let canOpenInNewTab = $derived(!IS_PICO_BUILD && Boolean(settingsStore.config.conversationTabs));

	function openInNewTab() {
		void tabsStore.openInNewTab(conversation.id);
	}

	// middle-click opens a background tab, like a link in a browser
	function handleAuxClick(event: MouseEvent) {
		if (event.button !== 1 || isSelectionMode || !canOpenInNewTab) return;

		event.preventDefault();
		openInNewTab();
	}

	function setGroup(groupId: string | null) {
		void conversationsStore.setConversationGroup(conversation.id, groupId);
	}

	// a group the chat points at may be gone; then it is in none
	let groupId = $derived(groupsStore.groupIdOf(conversation));

	// the picker stands in for the submenu where a phone's menu shows no flyouts
	function handlePickGroup(event: Event) {
		event.stopPropagation();
		uiStore.openGroupPicker({ currentGroupId: groupId, onSelect: setGroup });
	}

	// a chat in a group can move to another one or leave it, a loose chat can join one
	let groupActions = $derived<MenuAction[]>([
		{
			icon: FolderInput,
			label: 'Move to group',
			onclick: handlePickGroup,
			submenu: groupSubmenu
		},
		...(groupId
			? [
					{
						icon: Unlink,
						label: 'Remove from group',
						onclick: (event: Event) => {
							event.stopPropagation();
							setGroup(null);
						}
					}
				]
			: [])
	]);

	// the "more actions" dropdown and the right-click menu offer the same actions; the
	// shortcuts act on the active conversation, so only its row shows them
	let actions = $derived<MenuAction[]>([
		...(canOpenInNewTab
			? [
					{
						icon: PanelTopOpen,
						label: 'Open in new tab',
						onclick: (e: Event) => {
							e.stopPropagation();
							openInNewTab();
						}
					}
				]
			: []),
		{
			icon: conversation.pinned ? PinOff : Pin,
			label: conversation.pinned ? 'Unpin' : 'Pin',
			onclick: (e: Event) => {
				e.stopPropagation();
				handleTogglePin();
			},
			separator: canOpenInNewTab
		},
		{
			icon: Pencil,
			label: IS_PICO_BUILD ? 'Rename' : 'Edit',
			onclick: handleEdit,
			shortcut: isActive ? SHORTCUT_EDIT_CONVERSATION : undefined
		},
		...(IS_PICO_BUILD
			? [
					{
						icon: Share,
						label: 'Share',
						onclick: (event: Event) => {
							event.stopPropagation();
							// the menu that holds this action has to close first
							setTimeout(() => uiStore.toggleShareChat(conversation.id, row), 0);
						}
					}
				]
			: []),
		...groupActions,
		...(IS_PICO_BUILD && DatabaseService.serverStore
			? [
					{
						icon: Archive,
						label: 'Archive',
						onclick: (event: Event) => {
							event.stopPropagation();
							void conversationsStore.setArchived(conversation.id, true);
						}
					}
				]
			: []),
		{
			icon: Download,
			label: 'Export',
			onclick: (e: Event) => {
				e.stopPropagation();
				conversationsStore.downloadConversation(conversation.id);
			},
			shortcut: isActive ? SHORTCUT_EXPORT_CONVERSATION : undefined
		},
		...(!IS_PICO_BUILD
			? [
					{
						icon: ListChecks,
						label: 'Select',
						onclick: handleEnterSelectionMode
					}
				]
			: []),
		{
			icon: Trash2,
			label: 'Delete',
			onclick: handleDelete,
			separator: true,
			shortcut: isActive ? SHORTCUT_DELETE_CONVERSATION : undefined,
			variant: 'destructive'
		}
	]);

	function handleTogglePin() {
		conversationsStore.toggleConversationPin(conversation.id);
	}

	function handleEnterSelectionMode(event: Event) {
		event.stopPropagation();
		onEnterSelectionMode?.(conversation.id);
	}

	function handleGlobalEditEvent(event: Event) {
		const customEvent = event as CustomEvent<{ conversationId: string }>;

		if (customEvent.detail.conversationId === conversation.id && isActive) {
			handleEdit(event);
		}
	}

	function handleMouseLeave() {
		if (!dropdownOpen) {
			renderActionsDropdown = false;
		}
	}

	function handleMouseOver() {
		if (isSelectionMode) return;

		renderActionsDropdown = true;
	}

	function handleSelect(event: MouseEvent) {
		if (isSelectionMode) {
			onSelectionClick?.(conversation.id, { shiftKey: event.shiftKey });
		} else if ((event.metaKey || event.ctrlKey) && canOpenInNewTab) {
			openInNewTab();
		} else {
			onSelect?.(conversation.id);
		}
	}

	function handleCheckboxClick(event: MouseEvent) {
		event.stopPropagation();

		if (isSelectionMode) {
			onSelectionClick?.(conversation.id, { shiftKey: event.shiftKey });
		} else {
			onToggleSelect?.(conversation.id);
		}
	}

	function handleRowMouseDown(event: MouseEvent) {
		onRowMouseDown?.(conversation.id, event);
	}

	function handleCheckboxKeydown(event: KeyboardEvent) {
		if (event.key !== ' ' && event.key !== 'Enter') return;

		event.stopPropagation();
		event.preventDefault();

		if (isSelectionMode) {
			onSelectionClick?.(conversation.id, { shiftKey: event.shiftKey });
		} else {
			onToggleSelect?.(conversation.id);
		}
	}

	$effect(() => {
		if (!dropdownOpen) {
			renderActionsDropdown = false;
		}
	});

	onMount(() => {
		document.addEventListener('edit-active-conversation', handleGlobalEditEvent as EventListener);

		return () => {
			document.removeEventListener(
				'edit-active-conversation',
				handleGlobalEditEvent as EventListener
			);
		};
	});
</script>

<ContextMenuActions bind:open={contextMenuOpen} {actions} disabled={isSelectionMode}>
	<button
		bind:this={row}
		class="group flex min-h-9 w-full cursor-pointer items-center justify-between space-x-3 rounded-lg py-1.5 text-left md:min-h-8 md:py-1 transition-colors hover:bg-foreground/10 hover:text-foreground {isLanding
			? 'invisible'
			: ''} {isActive
			? 'bg-foreground/5 text-accent-foreground'
			: 'text-foreground/75'} {contextMenuOpen ? 'bg-foreground/10' : ''} {isSelected
			? 'bg-primary/10 hover:bg-primary/15'
			: ''} {isSelectionMode ? 'is-selection-mode' : ''} px-2"
		{...{ [UI_DATA_ATTRS.CONVERSATION_ROW]: conversation.id }}
		onauxclick={handleAuxClick}
		onclick={(e) => handleSelect(e)}
		ondragstart={(e) => e.preventDefault()}
		onfocusin={handleMouseOver}
		onfocusout={(e) => {
			if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
				handleMouseLeave();
			}
		}}
		onmousedown={(e) => handleRowMouseDown(e)}
		onmouseleave={handleMouseLeave}
		onmouseover={handleMouseOver}
		onpointerdown={handlePointerDown}
	>
		<div
			style:padding-left="{depth * FORK_TREE_DEPTH_PADDING}px"
			class="flex min-w-0 flex-1 items-center gap-2"
		>
			{#if isSelectionMode}
				<div
					aria-checked={isSelected}
					aria-label={isSelected ? `Deselect ${conversation.name}` : `Select ${conversation.name}`}
					class="shrink-0"
					onclick={(e) => handleCheckboxClick(e)}
					onkeydown={handleCheckboxKeydown}
					role="checkbox"
					tabindex="-1"
				>
					<Checkbox
						aria-label={isSelected
							? `Deselect ${conversation.name}`
							: `Select ${conversation.name}`}
						checked={isSelected}
					/>
				</div>
			{/if}

			{#if depth > 0}
				<Tooltip.Root>
					<Tooltip.Trigger>
						<!-- prevent another nested button element -->
						{#snippet child({ props })}
							<a
								{...props}
								class="flex shrink-0 items-center text-muted-foreground transition-colors hover:text-foreground"
								href={RouterService.chat(conversation.forkedFromConversationId)}
							>
								<GitBranch class="h-3.5 w-3.5" />
							</a>
						{/snippet}
					</Tooltip.Trigger>

					<Tooltip.Content>
						<p>See parent conversation</p>
					</Tooltip.Content>
				</Tooltip.Root>
			{/if}

			{#if isLoading}
				<Tooltip.Root>
					<Tooltip.Trigger>
						<div
							aria-label="Stop generation"
							class="stop-button flex {ICON_CLASS_DEFAULT} shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
							onclick={handleStop}
							onkeydown={(e) => e.key === 'Enter' && handleStop(e)}
							role="button"
							tabindex="0"
						>
							<Loader2 class="loading-icon h-3.5 w-3.5 animate-spin" />

							<Square class="stop-icon hidden h-3 w-3 fill-current text-destructive" />
						</div>
					</Tooltip.Trigger>

					<Tooltip.Content>
						<p>Stop generation</p>
					</Tooltip.Content>
				</Tooltip.Root>
			{/if}

			<TruncatedText class="text-sm" showTooltip={false} text={conversation.name} />
		</div>

		{#if sharing && (!renderActionsDropdown || deviceStore.isMobile)}
			<span
				aria-label="Shared with {sharedWith}"
				class="flex shrink-0 items-center gap-0.5"
				role="img"
				title="Shared with {sharedWith}"
			>
				{#each sharing.people.slice(0, sharing.people.length > 3 ? 2 : 3) as person (person.id)}
					<PersonInitials class="size-5 text-[9px]" name={person.name} />
				{/each}

				{#if sharing.people.length > 3}
					<span
						class="grid size-5 place-items-center rounded-full bg-secondary text-[9px] font-medium text-secondary-foreground"
						>+{sharing.people.length - 2}</span
					>
				{/if}

				{#if sharing.has_link}
					<span
						class="grid size-5 place-items-center rounded-full bg-secondary text-secondary-foreground"
						><Link class="size-2.5" /></span
					>
				{/if}
			</span>
		{/if}

		{#if !isSelectionMode && (renderActionsDropdown || (IS_PICO_BUILD && deviceStore.isMobile))}
			<div class="actions flex items-center">
				<DropdownMenuActions
					bind:open={dropdownOpen}
					{actions}
					triggerIcon={MoreHorizontal}
					triggerTooltip="More actions"
				/>
			</div>
		{/if}
	</button>
</ContextMenuActions>

{#snippet groupSubmenu({ close, kind }: { close: () => void; kind: MenuKind })}
	<SidebarNavigationGroupSubmenu
		currentGroupId={groupId}
		{kind}
		label="Move to group"
		onClose={close}
		onSelect={setGroup}
	/>
{/snippet}

<style>
	button {
		:global([data-slot='dropdown-menu-trigger']:not([data-state='open'])) {
			opacity: 0;
		}

		&:is(:hover) :global([data-slot='dropdown-menu-trigger']),
		&:focus-within :global([data-slot='dropdown-menu-trigger']) {
			opacity: 1;
		}
		@media (max-width: 768px) {
			:global([data-slot='dropdown-menu-trigger']) {
				opacity: 1 !important;
			}
		}

		&.is-selection-mode :global([data-slot='dropdown-menu-trigger']) {
			display: none !important;
		}

		.stop-button {
			:global(.stop-icon) {
				display: none;
			}

			:global(.loading-icon) {
				display: block;
			}
		}

		&:is(:hover) .stop-button {
			:global(.stop-icon) {
				display: block;
			}

			:global(.loading-icon) {
				display: none;
			}
		}
	}
</style>
