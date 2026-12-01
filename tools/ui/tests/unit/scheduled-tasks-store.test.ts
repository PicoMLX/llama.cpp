// The Scheduled panel's list of tasks: a cancel and the list reads around it.

import { ScheduledTaskKind } from '$lib/enums';
import { scheduledTasksStore } from '$lib/stores/scheduled-tasks.svelte';
import type { ApiScheduledTask } from '$lib/types/api';
import { ApiError } from '$lib/utils/api-fetch';
import { afterEach, describe, expect, it, vi } from 'vitest';

const serverStore = vi.hoisted(() => ({
	cancelScheduledTask: vi.fn(),
	listScheduledTasks: vi.fn()
}));

vi.mock('$lib/services/database.service', () => ({ DatabaseService: { serverStore } }));

function task(id: string): ApiScheduledTask {
	return {
		conversation_id: 'chat',
		created_at_ms: 0,
		ends_at_ms: null,
		id,
		kind: ScheduledTaskKind.MESSAGE,
		last_run_at_ms: null,
		message: id,
		next_due_ms: 0,
		object: 'scheduled_task',
		repeat: null,
		run_count: 0,
		time_zone: 'UTC',
		title: id
	};
}

function shownIds(): string[] {
	return scheduledTasksStore.tasks.map((each) => each.id);
}

afterEach(() => {
	scheduledTasksStore.close();
	vi.resetAllMocks();
});

describe('scheduledTasksStore', () => {
	it('keeps a cancelled task out when a list read from before the cancel ends after it', async () => {
		let answerOldRead!: (tasks: ApiScheduledTask[]) => void;

		serverStore.listScheduledTasks
			.mockResolvedValueOnce([task('pizza'), task('tea')])
			.mockReturnValueOnce(new Promise((resolve) => (answerOldRead = resolve)))
			.mockResolvedValueOnce([task('pizza')]);
		serverStore.cancelScheduledTask.mockResolvedValue(undefined);

		await scheduledTasksStore.open('chat');
		// a change notice starts a read that the server answers before the cancel
		scheduledTasksStore.handleChange('chat');
		await scheduledTasksStore.cancel('tea');
		answerOldRead([task('pizza'), task('tea')]);
		await Promise.resolve();

		expect(serverStore.cancelScheduledTask).toHaveBeenCalledWith('tea');
		expect(shownIds()).toEqual(['pizza']);
	});

	it('drops a task that is already gone and keeps the list when a cancel fails', async () => {
		serverStore.listScheduledTasks
			.mockResolvedValueOnce([task('pizza'), task('tea')])
			.mockResolvedValueOnce([task('pizza')]);
		serverStore.cancelScheduledTask
			.mockRejectedValueOnce(new ApiError('gone', 404))
			.mockRejectedValueOnce(new ApiError('down', 500));

		await scheduledTasksStore.open('chat');
		await scheduledTasksStore.cancel('tea');

		expect(shownIds()).toEqual(['pizza']);

		await scheduledTasksStore.cancel('pizza');

		expect(shownIds()).toEqual(['pizza']);
		expect(scheduledTasksStore.note).toBe("Couldn't cancel the task. Try again.");
		expect(serverStore.listScheduledTasks).toHaveBeenCalledTimes(2);
	});
});
