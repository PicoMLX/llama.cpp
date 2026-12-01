<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { ScheduledTaskKind } from '$lib/enums';
	import { scheduledTasksStore } from '$lib/stores';
	import type { ApiScheduledTask } from '$lib/types/api';
	import { describeNextDue, describeRepeat, formatTaskTime } from '$lib/utils';
	import { untrack } from 'svelte';

	interface Props {
		open?: boolean;
		/** The chat whose tasks to list */
		conversationId: string | null;
	}

	let { conversationId, open = $bindable(false) }: Props = $props();

	const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

	$effect(() => {
		const id = open ? conversationId : null;

		untrack(() => (id ? void scheduledTasksStore.open(id) : scheduledTasksStore.close()));
	});

	function schedule(task: ApiScheduledTask): string {
		const parts = [`Next: ${describeNextDue(task)}`];

		if (task.repeat) {
			// daily times are read in the task's own zone
			const zone =
				'daily_at' in task.repeat && task.time_zone !== browserTimeZone
					? ` (${task.time_zone})`
					: '';

			parts.push(`Repeats ${describeRepeat(task.repeat)}${zone}`);
		}

		if (task.ends_at_ms !== null) parts.push(`Ends ${formatTaskTime(task.ends_at_ms)}`);

		return parts.join(' | ');
	}
</script>

{#snippet text(value: string)}
	<p class="max-h-32 overflow-y-auto text-sm whitespace-pre-wrap break-words">{value}</p>
{/snippet}

<Dialog.Root bind:open>
	<Dialog.Content class="w-[calc(100vw-2rem)] max-w-lg">
		<Dialog.Header>
			<Dialog.Title>Scheduled tasks</Dialog.Title>

			<Dialog.Description
				>What this chat posts later. Pico asks before it adds one.</Dialog.Description
			>
		</Dialog.Header>

		{#if scheduledTasksStore.note}
			<p class="text-sm text-muted-foreground" role="status">{scheduledTasksStore.note}</p>
		{/if}

		{#if scheduledTasksStore.tasks.length > 0}
			<ul aria-label="Scheduled tasks" class="max-h-[60vh] space-y-3 overflow-y-auto">
				{#each scheduledTasksStore.tasks as task (task.id)}
					<li class="rounded-lg border border-border/30 p-3">
						<div class="flex items-start justify-between gap-3">
							<div class="min-w-0">
								<p class="text-sm font-medium break-words">{task.title}</p>

								<p class="text-xs text-muted-foreground">
									{task.kind === ScheduledTaskKind.RUN ? 'Run' : 'Message'}
								</p>
							</div>

							<Button
								aria-label={`Cancel ${task.title}`}
								class="shrink-0"
								disabled={scheduledTasksStore.cancelling.has(task.id)}
								onclick={() => scheduledTasksStore.cancel(task.id)}
								size="sm"
								variant="outline">Cancel</Button
							>
						</div>

						<div class="mt-2">
							{@render text(task.message ?? task.instructions ?? '')}
						</div>

						<p class="mt-2 text-xs text-muted-foreground">{schedule(task)}</p>

						{#if task.kind === ScheduledTaskKind.RUN}
							<div class="mt-2 border-t border-border/30 pt-2">
								<p class="mb-1 text-xs text-muted-foreground">Last answer</p>

								{#if task.last_answer}
									{@render text(task.last_answer)}
								{:else}
									<p class="text-sm text-muted-foreground">Not run yet.</p>
								{/if}
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{:else if !scheduledTasksStore.loading && !scheduledTasksStore.note}
			<p class="text-sm text-muted-foreground">Nothing is scheduled in this chat.</p>
		{/if}
	</Dialog.Content>
</Dialog.Root>
