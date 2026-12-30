<script lang="ts">
	import { FolderOpen } from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { ActionIcon, KeyboardShortcutInfo } from '$lib/components/app';
	import { Button } from '$lib/components/ui/button';
	import {
		DASHBOARD_ROUTE_ID,
		ICON_CLASS_DEFAULT,
		ICON_STRIP_TRANSITION_DELAY_MULTIPLIER,
		ICON_STRIP_TRANSITION_DURATION,
		IS_PICO_BUILD,
		SIDEBAR_ACTIONS_ITEMS
	} from '$lib/constants';
	import { SidebarAction, TooltipSide } from '$lib/enums';
	import { t } from '$lib/i18n';
	import { deviceStore, serverStore } from '$lib/stores';
	import type { DesktopIconStripItem } from '$lib/types';
	import type { Component } from 'svelte';
	import { onMount } from 'svelte';
	import { circIn } from 'svelte/easing';
	import { fade } from 'svelte/transition';

	interface Props {
		class: string;
		onAction?: (action: SidebarAction) => void;
		/** Called before following a route item, so a phone can collapse the sidebar. */
		onNavigate?: () => void;
		footer?: boolean;
		iconOnly?: boolean;
	}

	let {
		class: className,
		footer = false,
		iconOnly = false,
		onAction,
		onNavigate
	}: Props = $props();

	// the models manager stays desktop-only: a phone picks its models in the selector
	const actions = $derived.by(() => {
		const items = SIDEBAR_ACTIONS_ITEMS.filter((item) => {
			if (item.activeRouteId === DASHBOARD_ROUTE_ID) {
				return IS_PICO_BUILD && !footer && serverStore.dashboardAvailable === true;
			}

			if (IS_PICO_BUILD) {
				return footer
					? item.action === SidebarAction.SETTINGS
					: item.action === SidebarAction.NEW_CHAT || item.action === SidebarAction.SEARCH;
			}

			return item.action !== SidebarAction.MANAGE_MODELS || !deviceStore.isMobile;
		});

		if (IS_PICO_BUILD && !footer && serverStore.props?.personal_files) {
			items.push({ action: SidebarAction.FILES, icon: FolderOpen, tooltip: 'My Files' });
		}

		return items;
	});
	let initialized = $state(false);
	let showIcons = $state(false);

	onMount(() => {
		showIcons = true;

		setTimeout(() => {
			initialized = true;
		}, ICON_STRIP_TRANSITION_DELAY_MULTIPLIER * actions.length);
	});

	/** Click handler of one icon strip item: a sidebar action or a route. */
	function itemClickHandler(item: DesktopIconStripItem): (() => void) | undefined {
		const { action, route } = item;

		if (action) {
			return () => onAction?.(action);
		}

		if (route) {
			return () => {
				onNavigate?.();
				goto(route);
			};
		}

		return undefined;
	}

	function isItemActive(item: {
		activeRouteId?: string;
		activeRoutePrefix?: string;
		activeUrlIncludes?: string;
	}): boolean {
		if (item.activeRouteId) {
			return page.route.id === item.activeRouteId;
		}

		if (item.activeRoutePrefix) {
			return !!page.route.id?.startsWith(item.activeRoutePrefix);
		}

		if (item.activeUrlIncludes) {
			return page.url?.hash?.includes(item.activeUrlIncludes) ?? false;
		}

		return false;
	}
</script>

{#snippet itemIcon(IconComponent: Component)}
	<IconComponent class={ICON_CLASS_DEFAULT} />
{/snippet}

<div
	class="{className} flex flex-col {iconOnly
		? 'items-center gap-1'
		: 'gap-5 md:gap-1 mt-2 md:mt-0'}"
>
	{#each actions as item, i (item.tooltip)}
		{@const isActive = isItemActive(item)}
		{@const label =
			item.activeRouteId === DASHBOARD_ROUTE_ID ? t('pico.dashboard.title') : item.tooltip}
		{@const itemOnClick = itemClickHandler(item)}
		{@const itemTransition = {
			delay: !initialized ? i * ICON_STRIP_TRANSITION_DELAY_MULTIPLIER : 0,
			duration: ICON_STRIP_TRANSITION_DURATION,
			easing: circIn
		}}

		{#if showIcons}
			<div transition:fade={itemTransition}>
				{#if iconOnly}
					<ActionIcon
						ariaLabel={label}
						class="h-11 w-11 rounded-full pointer-events-auto hover:bg-accent! {isActive
							? 'bg-accent text-accent-foreground'
							: ''}"
						href={item.route}
						icon={item.icon}
						iconSize={ICON_CLASS_DEFAULT}
						onclick={itemOnClick}
						size="lg"
						tooltip={label}
						tooltipSide={TooltipSide.RIGHT}
					/>
				{:else}
					<Button
						aria-current={isActive && item.route ? 'page' : undefined}
						class="w-full min-w-9 justify-between px-2 backdrop-blur-none! hover:[&>kbd]:opacity-100 {isActive
							? 'bg-accent text-accent-foreground'
							: ''}"
						href={item.route}
						onclick={itemOnClick}
						size="default"
						variant="ghost"
					>
						<span class="flex min-w-0 items-center px-0.5 gap-2">
							{@render itemIcon(item.icon)}

							{#if showIcons}
								<span
									in:fade={itemTransition}
									out:fade={itemTransition}
									class="min-w-0 truncate opacity-(--sidebar-fade)">{label}</span
								>
							{/if}
						</span>

						{#if item.keys}
							<KeyboardShortcutInfo keys={item.keys} />
						{/if}
					</Button>
				{/if}
			</div>
		{/if}
	{/each}
</div>
