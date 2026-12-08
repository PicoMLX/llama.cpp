<script lang="ts">
	// The real message list on the real conversations store, as the chat screen shows it.
	import ChatMessages from '$lib/components/app/chat/ChatMessages/ChatMessages.svelte';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import { conversationsStore } from '$lib/stores/conversations/index.svelte';

	interface Props {
		onAskAbout?: (quote: string) => void;
	}

	let { onAskAbout }: Props = $props();
</script>

<Tooltip.Provider>
	<ChatMessages messages={conversationsStore.activeMessages} {onAskAbout} />
</Tooltip.Provider>
