// Pico's scheduling calls and tasks in words, for the approval card and the Scheduled panel.
// Days and repeats are read as PicoCore reads them; times are the browser's.

import { ScheduledTaskKind } from '$lib/enums';
import type { ApiScheduledTask } from '$lib/types/api';
import {
	describeEnd,
	describeRepeat,
	describeSchedule,
	describeTaskEdit,
	formatDuration,
	formatLocalDateTime,
	formatTaskTime,
	formatTimeOfDay,
	isPicoSchedulingTool,
	parseScheduledTaskArguments,
	parseWeekdays,
	repeatFromArguments
} from '$lib/utils/scheduled-tasks';
import { describe, expect, it } from 'vitest';

const NOW = new Date(2026, 11, 1, 15, 0).getTime();
const TASK: ApiScheduledTask = {
	conversation_id: 'chat',
	created_at_ms: NOW,
	ends_at_ms: null,
	id: 'task_1',
	kind: ScheduledTaskKind.MESSAGE,
	last_run_at_ms: null,
	message: 'Take the pizza out',
	next_due_ms: NOW + 600_000,
	object: 'scheduled_task',
	repeat: { every: 2, unit: 'hours' },
	run_count: 0,
	time_zone: 'Europe/Amsterdam',
	title: 'Pizza timer'
};

describe('days and repeats', () => {
	it.each([
		['mon,wed,fri', [1, 3, 5]],
		['monday tuesday', [1, 2]],
		['weekdays', [1, 2, 3, 4, 5]],
		['weekends', [0, 6]],
		['daily', []],
		['weekdays,weekends', []],
		['mon,someday', null]
	])('reads %s as Pico does', (text, days) => {
		expect(parseWeekdays(text)).toEqual(days);
	});

	it('says how a task repeats', () => {
		const eight = formatTimeOfDay('08:00');

		expect(describeRepeat({ every: 1, unit: 'hours' })).toBe('every hour');
		expect(describeRepeat({ every: 15, unit: 'minutes' })).toBe('every 15 minutes');
		expect(describeRepeat({ daily_at: '08:00', weekdays: [] })).toBe(`every day at ${eight}`);
		expect(
			describeRepeat({ daily_at: '08:00', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'] })
		).toBe(`every weekday at ${eight}`);
		expect(describeRepeat({ daily_at: '08:00', weekdays: ['sat', 'sun'] })).toBe(
			`every Saturday and Sunday at ${eight}`
		);
		expect(describeRepeat({ daily_at: '08:00', weekdays: ['fri', 'mon'] })).toBe(
			`at ${eight} on Mon, Fri`
		);
	});

	it('fills a partial repeat change from the current repeat', () => {
		expect(repeatFromArguments({ every: 3 }, { every: 2, unit: 'hours' })).toEqual({
			every: 3,
			unit: 'hours'
		});
		expect(repeatFromArguments({ unit: 'day' }, { every: 2, unit: 'hours' })).toEqual({
			every: 2,
			unit: 'days'
		});
		expect(
			repeatFromArguments({ weekdays: 'weekends' }, { daily_at: '08:00', weekdays: [] })
		).toEqual({ daily_at: '08:00', weekdays: ['sun', 'sat'] });
		expect(repeatFromArguments({ title: 'Renamed' }, { every: 2, unit: 'hours' })).toBeUndefined();
	});
});

describe('a new task', () => {
	it('says when a one-off task posts', () => {
		expect(describeSchedule({ after_seconds: 1200 }, NOW)).toBe(
			`Once, in 20 minutes (${formatTaskTime(NOW + 1_200_000, NOW)})`
		);
		expect(describeSchedule({ at: '2026-12-24T18:30' }, NOW)).toBe(
			`Once, on ${formatTaskTime(new Date(2026, 11, 24, 18, 30).getTime(), NOW)}`
		);
		expect(describeSchedule({}, NOW)).toBe('No time given');
		expect(describeEnd({ after_seconds: 60, until: '2026-12-31' })).toBeUndefined();
	});

	it('uses the supplied clock for absolute starts and edits across New Year', () => {
		const at = '2027-01-01T09:00';
		const target = new Date(2027, 0, 1, 9).getTime();

		for (const now of [new Date(2026, 11, 31, 23).getTime(), new Date(2027, 0, 1, 8).getTime()]) {
			const time = formatTaskTime(target, now);

			expect(describeSchedule({ at }, now)).toBe(`Once, on ${time}`);
			expect(
				describeTaskEdit({ at, id: 'task_1', until: at }, TASK, now).map((c) => c.after)
			).toEqual([`On ${time}`, time]);
		}
	});

	it('says how a repeating task runs and when it stops', () => {
		expect(describeSchedule({ every: 2, unit: 'hours' }, NOW)).toBe('Every 2 hours');
		expect(describeSchedule({ after_seconds: 3600, every: 1, unit: 'days' }, NOW)).toBe(
			`Every day, starting in 1 hour (${formatTaskTime(NOW + 3_600_000, NOW)})`
		);
		expect(describeEnd({ daily_at: '08:00' })).toBe('After 30 days, unless you cancel it first');
		expect(describeEnd({ daily_at: '08:00', until: '2026-12-31' })).toBe(
			`Until ${formatLocalDateTime('2026-12-31')}`
		);
	});

	it('writes durations in at most two parts', () => {
		expect(formatDuration(45)).toBe('45 seconds');
		expect(formatDuration(5400)).toBe('1 hour 30 minutes');
		expect(formatDuration(90_061)).toBe('1 day 1 hour');
	});

	it('knows the tools that make or change a task', () => {
		expect(isPicoSchedulingTool('schedule_task')).toBe(true);
		expect(isPicoSchedulingTool('edit_scheduled_task')).toBe(true);
		expect(isPicoSchedulingTool('cancel_scheduled_task')).toBe(false);
		expect(isPicoSchedulingTool('list_scheduled_tasks')).toBe(false);
	});

	it('reads the arguments of a call, a null field as left out', () => {
		expect(parseScheduledTaskArguments('{"title":"Tea","after_seconds":60,"at":null}')).toEqual({
			after_seconds: 60,
			title: 'Tea'
		});
		expect(parseScheduledTaskArguments('{"title":"Tea","extra":[1]}')).toEqual({
			extra: [1],
			title: 'Tea'
		});
	});

	it('gives no arguments for a field of the wrong type, so the card shows the raw JSON', () => {
		for (const json of [
			'{"every":1,"unit":2}',
			'{"every":"2","unit":"hours"}',
			'{"after_seconds":1e999}',
			'{"at":12}',
			'{"weekdays":["mon"]}',
			'{"message":{"text":"Tea"}}',
			'[]',
			'"Tea"',
			'not json'
		]) {
			expect(parseScheduledTaskArguments(json), json).toBeNull();
		}
	});
});

describe('an edit', () => {
	it('names each changed field with its current value', () => {
		expect(
			describeTaskEdit(
				{
					every: 3,
					id: 'task_1',
					message: 'Pizza is ready',
					title: 'Pizza done',
					until: '2026-12-31'
				},
				TASK,
				NOW
			)
		).toEqual([
			{ after: 'Pizza done', before: 'Pizza timer', label: 'Title' },
			{ after: 'Pizza is ready', before: 'Take the pizza out', isText: true, label: 'Message' },
			{ after: 'Every 3 hours', before: 'Every 2 hours', label: 'Repeats' },
			{ after: formatLocalDateTime('2026-12-31'), before: 'Not set', label: 'Ends' }
		]);
	});

	it('gives the next post, also of a task whose message waits for its chat', () => {
		expect(describeTaskEdit({ after_seconds: 60, id: 'task_1' }, TASK, NOW)).toEqual([
			{
				after: `In 1 minute (${formatTaskTime(NOW + 60_000, NOW)})`,
				before: formatTaskTime(TASK.next_due_ms!, NOW),
				label: 'Next post'
			}
		]);
		expect(
			describeTaskEdit(
				{ at: '2026-12-02T09:00', id: 'task_1' },
				{ ...TASK, next_due_ms: null },
				NOW
			)[0].before
		).toBe('Waiting for the chat');
	});

	it('leaves the current values out when the task is unknown', () => {
		expect(describeTaskEdit({ id: 'task_9', title: 'New' }, null, NOW)).toEqual([
			{ after: 'New', before: undefined, label: 'Title' }
		]);
	});
});
