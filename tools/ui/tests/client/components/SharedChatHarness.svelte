<script lang="ts">
	import { SharedChat } from '$lib/components/app';

	let { path, revision }: { path: string; revision: number } = $props();
</script>

<SharedChat {path} {revision}>
	{#snippet footer(chat)}Only {chat.owner_name} can write in this chat.{/snippet}
</SharedChat>
