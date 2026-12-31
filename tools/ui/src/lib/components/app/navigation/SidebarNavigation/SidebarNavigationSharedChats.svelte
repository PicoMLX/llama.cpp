<script lang="ts">
	import { Users } from '@lucide/svelte';
	import { page } from '$app/state';
	import { TruncatedText } from '$lib/components/app';
	import { RouterService } from '$lib/services/router.service';
	import { sharedChatsStore } from '$lib/stores';

	let { onOpen }: { onOpen: () => void } = $props();
</script>

{#if sharedChatsStore.chats.length}
	<section aria-labelledby="shared-with-me" class="px-2 pt-4">
		<h2
			class="flex h-8 items-center gap-1 pl-2 text-[13px] font-semibold text-foreground"
			id="shared-with-me"
		>
			<Users class="h-3.5 w-3.5 shrink-0" /> Shared with me
		</h2>

		<ul class="flex flex-col gap-4 md:gap-0.5">
			{#each sharedChatsStore.chats as chat (chat.id)}
				{@const isActive = page.params.sharedId === chat.id}

				<li>
					<a
						aria-current={isActive ? 'page' : undefined}
						class={[
							'flex min-h-9 items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-foreground/10 md:min-h-8 md:py-1',
							isActive ? 'bg-foreground/5 text-accent-foreground' : 'text-foreground/75'
						]}
						href={RouterService.sharedChat(chat.id)}
						onclick={onOpen}
					>
						<TruncatedText
							class="text-sm"
							showTooltip={false}
							text={chat.name || 'Untitled chat'}
						/>

						<span class="ml-auto max-w-[40%] shrink-0 truncate text-xs text-muted-foreground"
							>{chat.owner_name}</span
						>
					</a>
				</li>
			{/each}
		</ul>
	</section>
{/if}
