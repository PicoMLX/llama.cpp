<script lang="ts">
	import { SharedChat } from '$lib/components/app';
	import { useSharedChatNotices } from '$lib/hooks/use-shared-chat-notices.svelte';
	import { sharedChatsStore } from '$lib/stores';

	let { path }: { path: string } = $props();

	useSharedChatNotices(() => true);
</script>

<SharedChat {path} revision={sharedChatsStore.revision}>
	{#snippet footer(chat)}Only {chat.owner_name} can write in this chat.{/snippet}
</SharedChat>
