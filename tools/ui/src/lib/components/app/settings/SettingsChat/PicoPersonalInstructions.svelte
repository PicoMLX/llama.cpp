<script lang="ts">
	import { serverStore, settingsStore } from '$lib/stores';
	import {
		instructionScope,
		readPersonalInstructions,
		writePersonalInstructions
	} from '$lib/utils/pico-instructions';

	let { scope }: { scope: string } = $props();
	let instruction = $derived(readPersonalInstructions(scope));
	let failed = $state(false);
	const id = $props.id();
	function update(value: string | undefined) {
		if (scope !== instructionScope(settingsStore.config.apiKey)) return;

		instruction = value;
		failed = !writePersonalInstructions(scope, value);
	}
</script>

<section class="space-y-2">
	<label class="text-sm font-medium" for={id}>How should Pico answer?</label>

	<textarea
		class="min-h-24 w-full rounded-lg border bg-transparent p-3 text-sm"
		{id}
		oninput={(e) => update(e.currentTarget.value || undefined)}
		placeholder={instruction === undefined
			? serverStore.defaultSystemPrompt || 'Use the server default'
			: ''}
		value={instruction ?? ''}
	></textarea>

	<p class="text-xs text-muted-foreground">
		For new chats with this account in this browser. Existing chats keep their instructions.
	</p>

	{#if settingsStore.config.systemMessage}<p class="text-xs text-muted-foreground">
			Older browser instructions stay separate. Enter a new preference here to use it with this
			account.
		</p>{/if}

	<label class="flex items-center gap-2 text-sm"
		><input
			checked={instruction === ''}
			onchange={(e) => update(e.currentTarget.checked ? '' : undefined)}
			type="checkbox"
		/>Start new chats without instructions</label
	>

	{#if failed}<p class="text-sm text-destructive" role="alert">
			This browser couldn’t save the change. New chats will use the last saved preference.
		</p>{/if}

	{#if instruction?.trim()}
		<details class="text-sm">
			<summary class="cursor-pointer">Preview new chat instructions</summary>

			<p
				class="mt-2 max-h-48 overflow-auto rounded-lg bg-muted p-3 whitespace-pre-wrap wrap-anywhere"
			>
				{instruction}
			</p>
		</details>
	{/if}
</section>
