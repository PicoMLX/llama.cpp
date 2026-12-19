<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { sameTitle } from '$lib/utils/cross-chat';

	let {
		choices,
		onSelect
	}: {
		choices: DatabaseConversation[];
		onSelect: (chat?: DatabaseConversation) => void;
	} = $props();
</script>

<Dialog.Root
	onOpenChange={(open) => {
		if (!open) onSelect();
	}}
	open
>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>Which chat should receive the message?</Dialog.Title>

			<Dialog.Description
				>Select a chat to send your message. The date shows when each chat was last updated.</Dialog.Description
			>
		</Dialog.Header>

		<div class="max-h-72 space-y-2 overflow-auto">
			{#each choices as chat (chat.id)}
				<Button
					class="h-auto w-full flex-col items-start whitespace-normal text-left"
					onclick={() => onSelect(chat)}
					variant="outline"
				>
					<span class="break-all">{chat.name}</span>

					<span class="text-xs text-muted-foreground"
						>{new Date(chat.lastModified).toLocaleString()}</span
					>

					{#if choices.some((other) => other.id !== chat.id && sameTitle(other.name, chat.name))}
						<span class="break-all text-xs text-muted-foreground">{chat.id}</span>
					{/if}
				</Button>
			{/each}
		</div>

		<Dialog.Footer
			><Button onclick={() => onSelect()} variant="outline">Cancel</Button></Dialog.Footer
		>
	</Dialog.Content>
</Dialog.Root>
