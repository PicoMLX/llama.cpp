<script lang="ts">
	import { Users } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button';
	import { conversationsStore, sharedChatsStore, uiStore } from '$lib/stores';

	const chatId = $derived(conversationsStore.activeConversation?.id);
	const sharing = $derived(chatId ? sharedChatsStore.sharedByMe[chatId] : undefined);
</script>

{#if chatId && sharing}
	<div
		class="pointer-events-auto mx-auto mb-2 flex w-fit max-w-full items-center gap-2 rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground"
		role="status"
	>
		<Users class="size-3.5 shrink-0" />

		<span class="truncate"
			>{sharing.has_link
				? 'Anyone with the link can see new messages'
				: `Shared with ${sharing.people.length} ${sharing.people.length === 1 ? 'person' : 'people'}`}</span
		>

		<Button
			class="h-auto px-2 py-1 text-xs"
			onclick={(event) => uiStore.toggleShareChat(chatId, event.currentTarget as HTMLElement)}
			variant="ghost">Manage</Button
		>
	</div>
{/if}
