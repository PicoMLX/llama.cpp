<script lang="ts">
	import { CalendarClock, CircleAlert } from '@lucide/svelte';
	import { cn } from '$lib/components/ui/utils';
	import { ScheduledTaskKind } from '$lib/enums';
	import type { DatabaseMessageScheduledTask } from '$lib/types/database';
	import { formatTaskTime } from '$lib/utils';

	interface Props {
		/** The scheduled task that posted the message */
		task: DatabaseMessageScheduledTask;
	}

	let { task }: Props = $props();

	const Icon = $derived(task.isFailure ? CircleAlert : CalendarClock);
	const kind = $derived(
		task.isFailure
			? 'Run failed'
			: task.kind === ScheduledTaskKind.RUN
				? 'Scheduled run'
				: 'Scheduled message'
	);
</script>

<div
	class={cn(
		'mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs',
		task.isFailure ? 'text-destructive' : 'text-muted-foreground'
	)}
>
	<span
		class={cn(
			'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-medium',
			task.isFailure
				? 'border-destructive/40 bg-destructive/10'
				: 'border-border bg-muted/50 text-foreground'
		)}
	>
		<Icon class="size-3.5 shrink-0" />
		{task.title}
	</span>

	<span>{kind}</span>

	{#if task.isLate}
		<span>Due {formatTaskTime(task.dueAt)}, posted late</span>
	{/if}
</div>
