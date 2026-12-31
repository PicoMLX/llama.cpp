<script lang="ts">
	import { page } from '$app/state';
	import { SharedChat } from '$lib/components/app';
	import { sharedChatPath } from '$lib/services/shared-chats';
	import { sharedChatsStore } from '$lib/stores';
</script>

<SharedChat
	besideSidebar
	path={sharedChatPath(page.params.sharedId ?? '')}
	revision={sharedChatsStore.revision}
>
	{#snippet footer(chat)}
		Only {chat.owner_name} can write in this chat.
	{/snippet}
</SharedChat>
