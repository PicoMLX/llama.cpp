import { PICO_SCHEDULED_TASK_DEFAULT_DAYS, PICO_SCHEDULING_TOOLS } from '$lib/constants';
import type { ApiScheduledTask, ApiScheduledTaskRepeat } from '$lib/types/api';

/** Arguments of Pico's `schedule_task` and `edit_scheduled_task` calls; local times are in the browser's time zone. */
export interface ScheduledTaskArguments {
	/** The task an edit changes */
	id?: string;
	title?: string;
	message?: string;
	instructions?: string;
	after_seconds?: number;
	/** Local date and time, as YYYY-MM-DDTHH:MM */
	at?: string;
	every?: number;
	unit?: string;
	/** Local time, as HH:MM */
	daily_at?: string;
	/** Day names, such as "mon,tue", or "weekdays", "weekends" or "daily" */
	weekdays?: string;
	/** Local date, or date and time, after which a repeating task stops */
	until?: string;
}

/** One field an edit changes; `before` is undefined when the task's current value is unknown. */
export interface ScheduledTaskChange {
	label: string;
	before?: string;
	after: string;
	/** Text the task posts or follows, shown word for word */
	isText?: boolean;
}

const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WORK_DAYS = [1, 2, 3, 4, 5];
/** Words Pico reads as several days */
const DAY_GROUPS: Record<string, number[]> = {
	daily: [0, 1, 2, 3, 4, 5, 6],
	everyday: [0, 1, 2, 3, 4, 5, 6],
	weekdays: WORK_DAYS,
	weekend: [0, 6],
	weekends: [0, 6]
};
const TEXT_ARGUMENTS = new Set([
	'at',
	'daily_at',
	'id',
	'instructions',
	'message',
	'title',
	'unit',
	'until',
	'weekdays'
]);
const NUMBER_ARGUMENTS = new Set(['after_seconds', 'every']);
const DURATION_PARTS: Array<[seconds: number, unit: string]> = [
	[86_400, 'day'],
	[3_600, 'hour'],
	[60, 'minute'],
	[1, 'second']
];

/** Whether a Pico tool makes or changes a scheduled task, which the user approves every time. */
export function isPicoSchedulingTool(name: string): boolean {
	return (Object.values(PICO_SCHEDULING_TOOLS) as string[]).includes(name);
}

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

function sameDays(a: number[], b: number[]): boolean {
	return a.length === b.length && a.every((day, index) => day === b[index]);
}

/** Days numbered 0 (Sunday) to 6, sorted; empty means every day, null that a word is no day. */
export function parseWeekdays(text: string | string[]): number[] | null {
	const words = (Array.isArray(text) ? text.join(',') : text)
		.toLowerCase()
		.split(/[\s,]+/)
		.filter(Boolean);
	const days = new Set<number>();

	for (const word of words) {
		const day = DAY_NAMES.findIndex((name) => word.startsWith(name));
		const named = DAY_GROUPS[word] ?? (day >= 0 ? [day] : null);

		if (!named) return null;

		for (const each of named) days.add(each);
	}

	return days.size === 7 ? [] : [...days].sort((a, b) => a - b);
}

/** A 24-hour "HH:MM" in the reader's clock format, such as "8:00 AM"; other text as written. */
export function formatTimeOfDay(text: string): string {
	const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());

	if (!match) return text;

	return new Date(2000, 0, 1, Number(match[1]), Number(match[2])).toLocaleTimeString(undefined, {
		hour: 'numeric',
		minute: '2-digit'
	});
}

/** A moment in the reader's time zone, with the day unless it is today, such as "3:00 PM" or "Tue, Dec 2, 3:00 PM". */
export function formatTaskTime(ms: number, now = Date.now()): string {
	const date = new Date(ms);
	const today = new Date(now);
	const options: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };

	if (date.toDateString() !== today.toDateString()) {
		Object.assign(options, { day: 'numeric', month: 'short', weekday: 'short' });

		if (date.getFullYear() !== today.getFullYear()) options.year = 'numeric';
	}

	return date.toLocaleString(undefined, options);
}

/** Seconds in words, at most two parts, such as "1 hour 30 minutes". */
export function formatDuration(seconds: number): string {
	const parts: string[] = [];

	let left = Math.max(0, Math.round(seconds));

	for (const [size, unit] of DURATION_PARTS) {
		if (left >= size && parts.length < 2) {
			parts.push(plural(Math.floor(left / size), unit));
			left %= size;
		}
	}

	return parts.join(' ') || plural(0, 'second');
}

/** A local "YYYY-MM-DD", "YYYY-MM-DDTHH:MM" or "YYYY-MM-DD HH:MM", read in the browser's time zone; null for other text. */
function parseLocalDate(text: string): { date: Date; hasTime: boolean } | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(text.trim());

	if (!match) return null;

	const [, year, month, day, hour, minute, second] = match.map(Number);
	const hasTime = match[4] !== undefined;
	const date = hasTime
		? new Date(year, month - 1, day, hour, minute, second || 0)
		: new Date(year, month - 1, day);

	return Number.isNaN(date.getTime()) ? null : { date, hasTime };
}

/** A local date and time from a call, as the reader reads it; text that is no date stays as written. */
export function formatLocalDateTime(text: string, now = Date.now()): string {
	const parsed = parseLocalDate(text);

	if (!parsed) return text;

	return parsed.hasTime
		? formatTaskTime(parsed.date.getTime(), now)
		: parsed.date.toLocaleDateString(undefined, {
				day: 'numeric',
				month: 'short',
				year: 'numeric'
			});
}

/** How a task repeats, such as "every 2 hours" or "every weekday at 8:00 AM". */
export function describeRepeat(repeat: ApiScheduledTaskRepeat): string {
	if ('every' in repeat) {
		return repeat.every === 1
			? `every ${repeat.unit.replace(/s$/, '')}`
			: `every ${repeat.every} ${repeat.unit}`;
	}

	const time = formatTimeOfDay(repeat.daily_at);
	const days = parseWeekdays(repeat.weekdays);

	if (!days) return `at ${time} on ${repeat.weekdays.join(', ')}`;

	if (days.length === 0) return `every day at ${time}`;

	if (sameDays(days, WORK_DAYS)) return `every weekday at ${time}`;

	if (sameDays(days, [0, 6])) return `every Saturday and Sunday at ${time}`;

	return `at ${time} on ${days.map((day) => DAY_LABELS[day]).join(', ')}`;
}

/**
 * Reads a call's arguments; a null field counts as left out.
 * Null when they are no JSON object or a known field has the wrong type, so the card shows the raw JSON.
 */
export function parseScheduledTaskArguments(
	json: string | undefined
): ScheduledTaskArguments | null {
	let parsed: unknown;

	try {
		parsed = JSON.parse(json ?? '');
	} catch {
		return null;
	}

	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

	const args: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(parsed)) {
		if (value === null) continue;

		if (TEXT_ARGUMENTS.has(key) && typeof value !== 'string') return null;

		if (NUMBER_ARGUMENTS.has(key) && !(typeof value === 'number' && Number.isFinite(value))) {
			return null;
		}

		args[key] = value;
	}

	return args as ScheduledTaskArguments;
}

/**
 * The repeat a call asks for, with the parts it leaves out taken from `current`, as Pico reads them.
 * Undefined when the call names no repeat field.
 */
export function repeatFromArguments(
	args: ScheduledTaskArguments,
	current: ApiScheduledTaskRepeat | null = null
): ApiScheduledTaskRepeat | undefined {
	if (args.every !== undefined || args.unit !== undefined) {
		const every = current && 'every' in current ? current : null;
		const unit = args.unit && `${args.unit.trim().toLowerCase().replace(/s$/, '')}s`;

		return {
			every: args.every ?? every?.every ?? 1,
			unit: (unit ?? every?.unit ?? 'minutes') as 'minutes'
		};
	}

	if (args.daily_at !== undefined || args.weekdays !== undefined) {
		const daily = current && 'daily_at' in current ? current : null;
		const days = args.weekdays === undefined ? null : parseWeekdays(args.weekdays);

		return {
			daily_at: args.daily_at ?? daily?.daily_at ?? '',
			weekdays:
				args.weekdays === undefined
					? (daily?.weekdays ?? [])
					: (days?.map((day) => DAY_NAMES[day]) ?? [args.weekdays])
		};
	}

	return undefined;
}

/** When a call's first or next post is, such as "in 20 minutes (3:42 PM)"; undefined when it gives no time. */
export function describeStart(args: ScheduledTaskArguments, now = Date.now()): string | undefined {
	if (args.after_seconds !== undefined) {
		return `in ${formatDuration(args.after_seconds)} (${formatTaskTime(now + args.after_seconds * 1000, now)})`;
	}

	if (args.at !== undefined) return `on ${formatLocalDateTime(args.at, now)}`;

	return undefined;
}

function capitalize(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** When a new task posts, in words, such as "Once, in 20 minutes (3:42 PM)" or "Every weekday at 8:00 AM". */
export function describeSchedule(args: ScheduledTaskArguments, now = Date.now()): string {
	const repeat = repeatFromArguments(args);
	const start = describeStart(args, now);

	if (!repeat) return start ? `Once, ${start}` : 'No time given';

	return start
		? `${capitalize(describeRepeat(repeat))}, starting ${start}`
		: capitalize(describeRepeat(repeat));
}

/** When a repeating task stops, or undefined for a one-off task. */
export function describeEnd(args: ScheduledTaskArguments): string | undefined {
	if (!repeatFromArguments(args)) return undefined;

	return args.until
		? `Until ${formatLocalDateTime(args.until)}`
		: `After ${PICO_SCHEDULED_TASK_DEFAULT_DAYS} days, unless you cancel it first`;
}

/** Each field an edit changes, with the task's current value when `task` is known. */
export function describeTaskEdit(
	args: ScheduledTaskArguments,
	task: ApiScheduledTask | null,
	now = Date.now()
): ScheduledTaskChange[] {
	const changes: ScheduledTaskChange[] = [];
	const repeat = repeatFromArguments(args, task?.repeat ?? null);
	const start = describeStart(args, now);

	if (args.title !== undefined) {
		changes.push({ after: args.title, before: task?.title, label: 'Title' });
	}

	if (args.message !== undefined) {
		changes.push({ after: args.message, before: task?.message, isText: true, label: 'Message' });
	}

	if (args.instructions !== undefined) {
		changes.push({
			after: args.instructions,
			before: task?.instructions,
			isText: true,
			label: 'Instructions'
		});
	}

	if (repeat) {
		changes.push({
			after: capitalize(describeRepeat(repeat)),
			before: task ? (task.repeat ? capitalize(describeRepeat(task.repeat)) : 'Once') : undefined,
			label: 'Repeats'
		});
	}

	if (start) {
		changes.push({
			after: capitalize(start),
			before: task ? describeNextDue(task, now) : undefined,
			label: 'Next post'
		});
	}

	if (args.until !== undefined) {
		changes.push({
			after: formatLocalDateTime(args.until, now),
			before: task
				? task.ends_at_ms
					? formatTaskTime(task.ends_at_ms, now)
					: 'Not set'
				: undefined,
			label: 'Ends'
		});
	}

	return changes;
}

/** When a task posts next; its last message can be waiting for the chat. */
export function describeNextDue(task: ApiScheduledTask, now = Date.now()): string {
	return task.next_due_ms === null ? 'Waiting for the chat' : formatTaskTime(task.next_due_ms, now);
}
