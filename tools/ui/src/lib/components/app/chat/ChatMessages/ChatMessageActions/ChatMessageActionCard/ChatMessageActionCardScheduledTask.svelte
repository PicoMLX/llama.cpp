<script lang="ts">
	import { PICO_SCHEDULING_TOOLS } from '$lib/constants';
	import { DatabaseService } from '$lib/services/database.service';
	import { conversationsStore } from '$lib/stores';
	import type { ApiScheduledTask } from '$lib/types/api';
	import {
		describeEnd,
		describeSchedule,
		describeTaskEdit,
		type ScheduledTaskArguments
	} from '$lib/utils';

	interface Props {
		/** `schedule_task` or `edit_scheduled_task` */
		toolName: string;
		args: ScheduledTaskArguments;
	}

	let { args, toolName }: Props = $props();

	const isEdit = $derived(toolName === PICO_SCHEDULING_TOOLS.EDIT);
	const isRun = $derived(args.instructions !== undefined && args.message === undefined);
	const end = $derived(describeEnd(args));

	/** The task an edit changes, as Pico Server lists it */
	let task = $state<ApiScheduledTask | null>(null);
	let lookup = $state<'reading' | 'found' | 'missing' | 'failed'>('reading');

	const changes = $derived(describeTaskEdit(args, task));
	const inOtherChat = $derived(
		task !== null && task.conversation_id !== conversationsStore.activeConversation?.id
	);

	// an edit can change a task of any chat, so the old values come from the list of all of them
	$effect(() => {
		const id = args.id;
		const store = DatabaseService.serverStore;

		if (!isEdit) return;

		if (!id || !store) {
			lookup = 'failed';

			return;
		}

		let current = true;

		lookup = 'reading';
		store
			.listScheduledTasks()
			.then((tasks) => {
				if (!current) return;

				task = tasks.find((each) => each.id === id) ?? null;
				lookup = task ? 'found' : 'missing';
			})
			.catch(() => {
				if (current) lookup = 'failed';
			});

		return () => {
			current = false;
		};
	});
</script>

{#snippet text(value: string)}
	<pre
		class="max-h-40 overflow-auto font-sans text-xs whitespace-pre-wrap break-words">{value}</pre>
{/snippet}

{#if isEdit}
	Change <span class="font-semibold">{task?.title ?? args.title ?? 'a scheduled task'}</span
	>{#if inOtherChat}&nbsp;in another chat{/if}?

	{#if lookup !== 'found'}
		<span class="mt-1 block text-xs text-muted-foreground">
			{lookup === 'reading'
				? 'Reading the task\u2019s current values...'
				: lookup === 'missing'
					? 'This task isn\u2019t in your list.'
					: 'Couldn\u2019t read the task\u2019s current values.'}
		</span>
	{/if}

	<dl class="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
		{#each changes as change (change.label)}
			<dt class="font-medium">{change.label}</dt>

			<dd class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1">
				{#if change.before !== undefined}
					<span class="text-muted-foreground">Now</span>

					{#if change.isText}{@render text(change.before)}{:else}<span>{change.before}</span>{/if}
				{/if}

				<span class="text-muted-foreground">New</span>

				{#if change.isText}{@render text(change.after)}{:else}<span>{change.after}</span>{/if}
			</dd>
		{/each}
	</dl>
{:else}
	Schedule <span class="font-semibold">{args.title ?? 'a task'}</span> in this chat?

	<dl class="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
		<dt class="font-medium">Kind</dt>

		<dd>
			{#if isRun}
				Run: when it is due, a model follows the instructions with nobody watching and posts its
				answer
			{:else}
				Message: posted as written
			{/if}
		</dd>

		<dt class="font-medium">When</dt>

		<dd>{describeSchedule(args)}</dd>

		{#if end}
			<dt class="font-medium">Ends</dt>

			<dd>{end}</dd>
		{/if}

		{#if args.message !== undefined}
			<dt class="font-medium">Message</dt>

			<dd>{@render text(args.message)}</dd>
		{/if}

		{#if args.instructions !== undefined}
			<dt class="font-medium">Instructions</dt>

			<dd>{@render text(args.instructions)}</dd>
		{/if}
	</dl>
{/if}
