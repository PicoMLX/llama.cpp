<script lang="ts">
	import ChatMessagePicoTools from '$lib/components/app/chat/ChatMessages/ChatMessagePicoTools.svelte';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import type { ResponsesMcpItem } from '$lib/types';

	let { conversationId, items }: { conversationId?: string; items: ResponsesMcpItem[] } = $props();
</script>

<Tooltip.Provider>
	<ChatMessagePicoTools {conversationId} isStreaming={false} {items} open={false} />
</Tooltip.Provider>
