<script lang="ts">
	import { Settings, UsersRound } from '@lucide/svelte';
	import { PersonInitials } from '$lib/components/app';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { SETTINGS_SECTION_SLUGS } from '$lib/constants';
	import type { PicoProfile } from '$lib/hooks/use-pico-profile.svelte';

	interface Props {
		onSettings: (section: string) => void;
		profile: PicoProfile;
	}

	let { onSettings, profile }: Props = $props();

	/** Lets the menu close, and give its focus back, before the dialog takes it. */
	function open(section: string) {
		setTimeout(() => onSettings(section), 0);
	}
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger
		aria-label="Account menu for {profile.name}"
		class="pointer-events-auto grid size-11 shrink-0 cursor-pointer place-items-center rounded-full transition-colors hover:bg-foreground/10 data-[state=open]:bg-foreground/10"
	>
		<PersonInitials name={profile.name} />
	</DropdownMenu.Trigger>

	<DropdownMenu.Content align="start" class="w-56" side="top">
		<DropdownMenu.Label class="truncate">{profile.name}</DropdownMenu.Label>

		<DropdownMenu.Separator />

		<DropdownMenu.Item onSelect={() => open(SETTINGS_SECTION_SLUGS.GENERAL)}>
			<Settings /> Settings
		</DropdownMenu.Item>

		{#if profile.admin}
			<DropdownMenu.Item onSelect={() => open('people')}>
				<UsersRound /> People
			</DropdownMenu.Item>
		{/if}
	</DropdownMenu.Content>
</DropdownMenu.Root>
