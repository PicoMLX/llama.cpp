<script lang="ts">
	import * as AlertDialog from '$lib/components/ui/alert-dialog';
	import { i18n, t } from '$lib/i18n';
	import { recordingNoticeStore } from '$lib/stores/recording-notice.svelte';
	import { recordingNoticeText } from '$lib/utils/recording-notice';

	let notice = $derived(recordingNoticeStore.notice);
	let text = $derived(
		notice ? recordingNoticeText(notice, i18n.locale, i18n.messages[i18n.locale]) : ''
	);
	// the server only sends http(s) addresses; anything else is not a link
	let privacyPolicyUrl = $derived(
		notice?.privacy_policy_url && /^https?:\/\//i.test(notice.privacy_policy_url)
			? notice.privacy_policy_url
			: null
	);

	function handleOpenChange(open: boolean) {
		if (!open) void recordingNoticeStore.dismiss();
	}
</script>

<AlertDialog.Root onOpenChange={handleOpenChange} open={notice !== null}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>{t('pico.recording.title')}</AlertDialog.Title>

			<AlertDialog.Description>{text}</AlertDialog.Description>
		</AlertDialog.Header>

		{#if privacyPolicyUrl}
			<a
				class="text-sm text-primary underline underline-offset-4"
				href={privacyPolicyUrl}
				rel="noopener noreferrer"
				target="_blank"
			>
				{t('pico.recording.privacy_policy')}
			</a>
		{/if}

		<AlertDialog.Footer>
			<AlertDialog.Action onclick={() => handleOpenChange(false)}>
				{t('pico.recording.dismiss')}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
