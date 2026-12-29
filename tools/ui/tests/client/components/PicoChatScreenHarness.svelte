<script lang="ts">
	import NewChatPage from '../../../src/routes/(chat)/+page.svelte';
	import ChatScreen from '$lib/components/app/chat/ChatScreen/ChatScreen.svelte';
	import * as Tooltip from '$lib/components/ui/tooltip';

	let { mountPage = false } = $props();
</script>

<Tooltip.Provider>
	<ChatScreen showCenteredEmpty />

	{#if mountPage}
		<NewChatPage />
	{/if}
</Tooltip.Provider>
