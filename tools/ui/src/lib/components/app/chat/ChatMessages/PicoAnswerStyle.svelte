<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { SETTINGS_KEYS } from '$lib/constants';
	import { PropsService } from '$lib/services/props.service';
	import { SettingsService } from '$lib/services/settings.service';
	import { settingsStore } from '$lib/stores';
	import {
		instructionScope,
		newChatInstructions,
		proposedInstructions,
		writePersonalInstructions
	} from '$lib/utils/pico-instructions';
	import { onMount, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';

	// The dialog deliberately has no message, file, or conversation input.
	let { onclose }: { onclose: () => void } = $props();
	const currentScope = () => instructionScope(settingsStore.config.apiKey);
	const preference = () =>
		newChatInstructions(settingsStore.config.apiKey, settingsStore.config.systemMessage);
	const scope = untrack(currentScope);
	const original = untrack(preference);
	let inherited = $state<string>();
	const previous = $derived(original ?? inherited ?? '');
	let checking = $state(original === undefined);
	let active = true;
	function close() {
		active = false;
		onclose();
	}
	// A cached default is fine for offline chat, but never for a permanent personal copy.
	const latestDefault = async () => (await PropsService.fetch()).default_system_prompt;
	onMount(() => {
		if (original === undefined)
			void latestDefault()
				.then((value) => {
					if (!active || currentScope() !== scope) return;

					inherited = value;
					checking = false;
				})
				.catch(() => {
					error = 'Pico couldn’t check the server default. Close this window and try again.';
				});

		return () => {
			active = false;
		};
	});
	const stored = scope ? undefined : SettingsService.loadConfig().config;
	const id = $props.id();
	let instruction = $state(
		'Lead with a recommendation. Show the numbers behind it and tell me what to confirm before I decide.'
	);
	let replace = $state(false);
	let error = $state('');
	const result = $derived(proposedInstructions(previous, instruction, replace));

	async function save() {
		if (!active || checking || !result || currentScope() !== scope) return;

		const snapshot = result;

		let updated: string | undefined;

		if (original === undefined) {
			checking = true;
			try {
				updated = await latestDefault();
			} catch {
				error = 'Pico couldn’t check the server default. Try saving again.';

				return;
			} finally {
				checking = false;
			}
		}

		if (!active || !result || result !== snapshot || currentScope() !== scope) return;

		const existing = scope ? undefined : SettingsService.loadConfig().config;

		if (
			preference() !== original ||
			(original === undefined && updated !== inherited) ||
			(!scope &&
				(existing?.apiKey ||
					existing?.systemMessage !== stored?.systemMessage ||
					existing?.systemMessage !== original))
		) {
			error =
				'Your settings changed. Close this window and review the latest instructions in My chat.';

			return;
		}

		let saved = false;

		if (scope) saved = writePersonalInstructions(scope, result);
		else {
			settingsStore.updateConfig(SETTINGS_KEYS.SYSTEM_MESSAGE, result);
			saved = SettingsService.loadConfig().config.systemMessage === result;

			if (!saved) settingsStore.config.systemMessage = original;
		}

		if (!saved) {
			error = 'This browser couldn’t save your instructions. Check storage access and try again.';

			return;
		}

		toast.success('Answer style saved for new chats.');
		close();
	}
	$effect(() => {
		if (currentScope() !== scope) close();
	});
</script>

{#if currentScope() === scope}
	<Dialog.Root
		onOpenChange={(open) => {
			if (!open) close();
		}}
		open
	>
		<Dialog.Content class="max-h-[88dvh] overflow-y-auto sm:max-w-lg">
			<Dialog.Header>
				<Dialog.Title>Keep an answer style</Dialog.Title>

				<Dialog.Description
					>For new chats {scope
						? 'with this account in this browser'
						: 'in this browser, shared by anyone using it without an account'}. This chat stays as
					it is. Edit or remove the instruction in My chat.</Dialog.Description
				>
			</Dialog.Header>

			<div class="rounded-xl bg-muted p-3 text-sm">
				<p class="mb-2 font-medium">Example of this style</p>

				<p>Should we take the train for $46 or drive for $28 plus $25 parking?</p>

				<p class="mt-2">
					Take the train. You’ll save $7 on a $53 drive. Check that the last train leaves after your
					event.
				</p>
			</div>

			{#if checking && !error}<p class="text-sm" role="status">Checking the server default…</p>{/if}

			{#if previous.trim()}
				<div class="space-y-1 text-sm">
					<p class="font-medium">
						{original === undefined ? 'Server default' : 'Current instructions'}
					</p>

					<p class="max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere">{previous}</p>

					{#if original === undefined}<p class="text-xs text-muted-foreground">
							Saving makes a personal copy. Later changes to the server default won’t carry over.
						</p>{/if}
				</div>
			{/if}

			<div class="space-y-1">
				<label class="text-sm font-medium" for={id}>Suggested instruction</label>

				<textarea
					bind:value={instruction}
					class="min-h-24 w-full rounded-lg border bg-transparent p-3 text-sm"
					{id}
				></textarea>

				<p class="text-xs text-muted-foreground">
					This example uses no text from your chat. Your saved instructions are sent to Pico when
					you start a chat.
				</p>
			</div>

			{#if previous.trim()}
				<label class="flex gap-2 text-sm"
					><input bind:checked={replace} type="checkbox" />Replace existing instructions instead of
					adding to them</label
				>
			{/if}

			{#if !result && instruction.trim()}<p class="text-sm" role="status">
					This instruction is already included.
				</p>{/if}

			{#if error}<p class="text-sm text-destructive" role="alert">{error}</p>{/if}

			<Dialog.Footer>
				<Button onclick={close} variant="outline">Cancel</Button>

				<Button disabled={!result || checking} onclick={save}
					>{replace ? 'Replace instructions' : 'Save for new chats'}</Button
				>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
{/if}
