import type { ExampleID } from './explore-pico';

type Tip = ExampleID | 'resume';
type Status = { count: number; day: number; retired: boolean };
type Progress = { tips: Partial<Record<Tip, Status>>; sessions: number; hidden: boolean };
export type Welcome =
	| { kind: 'quiet' | 'recovery' | 'resume' }
	| { kind: 'example'; id: ExampleID };
const ids: Tip[] = ['quotes', 'notes', 'maps', 'sales', 'resume'];
const dayMs = 86400000;
const limit = 3;
const empty = (): Progress => ({ hidden: false, sessions: 0, tips: {} });

type Context = {
	now: number;
	examples: ExampleID[];
	blocked: boolean;
	explicit: boolean;
	recovery: boolean;
	hasHistory: boolean;
	recent: boolean;
	shown: boolean;
};

function eligible(tip: Tip, progress: Progress, day: number) {
	const seen = progress.tips[tip];

	return !seen || (!seen.retired && seen.count < limit && day - seen.day >= 7);
}

export function chooseWelcome(c: Context, progress: Progress): Welcome {
	const quiet: Welcome = { kind: 'quiet' };

	if (c.recovery) return { kind: 'recovery' };

	if (c.blocked || c.explicit || c.shown || progress.hidden || progress.sessions >= 2) return quiet;

	const day = Math.floor(c.now / dayMs);
	// Ordinary examples end up in chat history. Never inspect titles or save
	// chat IDs to distinguish them. Skip ambiguous history.
	const ambiguous =
		progress.tips.sales?.retired || progress.tips.notes?.retired || progress.tips.maps?.retired;

	if (c.recent && progress.sessions && !ambiguous && eligible('resume', progress, day))
		return { kind: 'resume' };

	if (c.hasHistory) return quiet;

	const choices = c.examples.filter((id) => eligible(id, progress, day));
	const id = choices.find((key) => !progress.tips[key]) ?? choices[0];

	return id ? { id, kind: 'example' } : quiet;
}

export function recentChat<
	T extends { id: string; lastModified: number; currNode: string | null; archived?: boolean }
>(rows: T[], now: number) {
	let latest: T | undefined;

	for (const row of rows) {
		if (
			row.archived ||
			!row.id ||
			!row.currNode ||
			!Number.isFinite(row.lastModified) ||
			row.lastModified > now ||
			now - row.lastModified > 3 * dayMs
		)
			continue;

		if (!latest || row.lastModified > latest.lastModified) latest = row;
	}

	return latest;
}

function decode(raw: string | null): Progress {
	if (!raw) return empty();

	const value = JSON.parse(raw);

	if (
		!Number.isInteger(value?.sessions) ||
		value.sessions < 0 ||
		value.sessions > 2 ||
		typeof value.hidden !== 'boolean' ||
		!value.tips
	)
		throw new Error('Invalid welcome progress');

	const result: Progress = { hidden: value.hidden, sessions: value.sessions, tips: {} };

	for (const key of ids) {
		const v = value.tips[key];

		if (
			v &&
			Number.isInteger(v.count) &&
			v.count >= 0 &&
			v.count <= limit &&
			Number.isSafeInteger(v.day) &&
			typeof v.retired === 'boolean'
		)
			result.tips[key] = { count: v.count, day: v.day, retired: v.retired };
	}

	return result;
}

export const progressKey = (scope: string) => 'pico:welcome:v1:' + scope;
const fallback = new Map<string, Progress>();
const visit = new Set<string>();

export function readWelcome(scope: string) {
	const key = progressKey(scope);

	if (fallback.has(key)) return fallback.get(key)!;

	try {
		const p = decode(localStorage.getItem(key));

		if (localStorage.getItem(scope) === '1') p.hidden = true;

		return p;
	} catch {
		const p = empty();

		fallback.set(key, p);

		return p;
	}
}
function save(scope: string, value: Progress) {
	const key = progressKey(scope);

	if (!fallback.has(key)) {
		try {
			localStorage.setItem(key, JSON.stringify(value));

			return;
		} catch {
			/* Quota or access denied. */
		}
	}

	fallback.set(key, value);
}

function flag(scope: string, event: 'shown' | 'worked', set = false) {
	const key = progressKey(scope) + ':' + event;

	try {
		if (set) sessionStorage.setItem(key, '1');

		return sessionStorage.getItem(key) === '1' || visit.has(key);
	} catch {
		if (set) visit.add(key);

		return visit.has(key);
	}
}
export const shownThisVisit = (scope: string) => flag(scope, 'shown');

export function showOnce(scope: string, tip: Tip, now: number) {
	const p = readWelcome(scope);
	const day = Math.floor(now / dayMs);

	if (p.hidden || shownThisVisit(scope) || !eligible(tip, p, day)) return false;

	p.tips[tip] = { count: (p.tips[tip]?.count ?? 0) + 1, day, retired: false };
	flag(scope, 'shown', true);
	save(scope, p);

	return true;
}

export function finishWelcome(scope: string, tip?: Tip) {
	const p = readWelcome(scope);

	if (tip) {
		const entry = p.tips[tip] ?? { count: 0, day: 0 };

		p.tips[tip] = { ...entry, retired: true };
	} else {
		if (flag(scope, 'worked')) return;

		flag(scope, 'worked', true);
		p.sessions = Math.min(2, p.sessions + 1);
	}

	save(scope, p);
}
export function hideWelcome(scope: string, hidden: boolean) {
	const p = readWelcome(scope);

	p.hidden = hidden;
	try {
		localStorage.removeItem(scope);
	} catch {
		/* Older hide flag is read-only. */
	}
	save(scope, p);
}
