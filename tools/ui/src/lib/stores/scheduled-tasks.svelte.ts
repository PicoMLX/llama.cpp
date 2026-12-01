/**
 * scheduledTasksStore - One chat's scheduled tasks on Pico Server, for the Scheduled panel
 *
 * Reads the tasks of the chat the panel shows, again when that chat changes on the server (a one-off task leaves once it posts), and cancels a task.
 * A route that can't answer leaves a short note instead of an error dialog: accounts off (501), signed out (401), or the scheduler not running (503).
 * A chat or task that is gone (404) just leaves the list.
 */

import { DatabaseService } from '$lib/services/database.service';
import type { ApiScheduledTask } from '$lib/types/api';
import { ApiError } from '$lib/utils/api-fetch';
import { SvelteSet } from 'svelte/reactivity';

const NOTES: Record<number, string> = {
	401: 'Sign in to see scheduled tasks.',
	501: 'Scheduled tasks need accounts on this server.',
	503: 'Scheduled tasks are off on this server.'
};
const LOAD_FAILED = "Couldn't load scheduled tasks.";
const CANCEL_FAILED = "Couldn't cancel the task. Try again.";

function isGone(error: unknown): boolean {
	return error instanceof ApiError && error.status === 404;
}

class ScheduledTasksStore {
	/** Tasks a cancel is running for, by id */
	cancelling = new SvelteSet<string>();

	/** The chat the panel shows; null while it is closed */
	conversationId = $state<string | null>(null);

	loading = $state(false);

	/** Why the list is empty or a cancel failed, or null */
	note = $state<string | null>(null);

	tasks = $state<ApiScheduledTask[]>([]);

	/** Bumped by every read and by close; a read that sees another value at its end is stale. */
	private reads = 0;

	/** Cancels a task, then reads the list again; a task that is already gone just leaves it. */
	async cancel(taskId: string): Promise<void> {
		const store = DatabaseService.serverStore;

		if (!store || this.cancelling.has(taskId)) return;

		this.cancelling.add(taskId);

		try {
			await store.cancelScheduledTask(taskId);
		} catch (error) {
			if (!isGone(error)) {
				this.note = (error instanceof ApiError && NOTES[error.status]) || CANCEL_FAILED;

				return;
			}
		} finally {
			this.cancelling.delete(taskId);
		}

		this.tasks = this.tasks.filter((task) => task.id !== taskId);
		// a new read makes a read from before the cancel stale, so it can't bring the task back
		await this.reload();
	}

	close(): void {
		this.reads++;
		this.conversationId = null;
		this.tasks = [];
		this.note = null;
		this.loading = false;
	}

	/** A change notice for `convId`: the open panel reads that chat's tasks again. */
	handleChange(convId: string): void {
		if (convId === this.conversationId) void this.reload();
	}

	async open(convId: string): Promise<void> {
		this.close();
		this.conversationId = convId;
		await this.reload();
	}

	async reload(): Promise<void> {
		const convId = this.conversationId;
		const store = DatabaseService.serverStore;

		if (!convId) return;

		const read = ++this.reads;

		if (!store) {
			this.note = NOTES[501];

			return;
		}

		this.loading = true;

		try {
			const tasks = await store.listScheduledTasks(convId);

			if (read !== this.reads) return;

			this.tasks = tasks;
			this.note = null;
		} catch (error) {
			if (read !== this.reads) return;

			this.tasks = [];
			this.note = isGone(error)
				? null
				: (error instanceof ApiError && NOTES[error.status]) || LOAD_FAILED;
		} finally {
			if (read === this.reads) this.loading = false;
		}
	}
}

export const scheduledTasksStore = new ScheduledTasksStore();
