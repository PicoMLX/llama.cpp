<!-- Opens a chat by its share link. No page load checks the API key here: the reader may have no account. -->
<script lang="ts">
	import { page } from '$app/state';
	import { SharedChat } from '$lib/components/app';
	import { ROUTES } from '$lib/constants';
	import { watchConversationEvents } from '$lib/services/server-chat-store';
	import { shareLinkPath } from '$lib/services/shared-chats';

	const path = $derived(shareLinkPath(page.params.token ?? ''));
	let revision = $state(0);
	let stream: AbortController | undefined;

	$effect(() => {
		const current = new AbortController();
		const refresh = () => void revision++;

		stream = current;
		void watchConversationEvents(`${path}/events`, {}, current.signal, refresh, refresh);

		return () => current.abort();
	});
</script>

<SharedChat onEnded={() => stream?.abort()} {path} {revision}>
	{#snippet footer()}
		<p>Shared from <a class="underline underline-offset-2" href={ROUTES.START}>Pico</a></p>

		<p class="mt-1">Want to ask your own questions? Ask your admin for an account.</p>
	{/snippet}
</SharedChat>
