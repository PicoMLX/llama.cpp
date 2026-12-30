import {
	chooseWelcome,
	finishWelcome,
	hideWelcome,
	progressKey,
	readWelcome,
	recentChat,
	shownThisVisit,
	showOnce
} from '$lib/components/app/chat/ChatScreen/welcome';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function storage() {
	const items = new Map<string, string>();

	return {
		clear: () => items.clear(),
		getItem: (key: string) => items.get(key) ?? null,
		removeItem: (key: string) => items.delete(key),
		setItem: (key: string, v: string) => items.set(key, v)
	};
}
const day = 86_400_000;
const first = 'first';
const second = 'second';
const context: Parameters<typeof chooseWelcome>[0] = {
	blocked: false,
	examples: ['quotes', 'notes'],
	explicit: false,
	hasHistory: false,
	now: day * 50,
	recent: false,
	recovery: false,
	shown: false
};
const choose = (opts: Partial<typeof context> = {}) =>
	chooseWelcome({ ...context, ...opts }, readWelcome(first));

beforeEach(() => {
	vi.stubGlobal('localStorage', storage());
	vi.stubGlobal('sessionStorage', storage());
});
afterEach(() => vi.unstubAllGlobals());

describe('Pico welcome choices', () => {
	it('prioritizes recovery, ongoing tasks and explicit new chats', () => {
		expect(choose()).toEqual({ id: 'quotes', kind: 'example' });
		expect(choose({ blocked: true, recovery: true })).toEqual({ kind: 'recovery' });
		for (const key of ['blocked', 'explicit', 'hasHistory', 'shown'])
			expect(choose({ [key]: true }).kind).toBe('start');
		expect(choose({ examples: [] }).kind).toBe('start');
	});
	it('caps unsolicited suggestions per visit, cools down, favors untried examples, and retires after three appearances', () => {
		expect(showOnce(first, 'quotes', context.now)).toBe(true);
		expect(showOnce(first, 'notes', context.now)).toBe(false);
		expect(shownThisVisit(first)).toBe(true);
		expect(shownThisVisit(second)).toBe(false);
		expect(choose({ examples: ['quotes'], now: 56 * day }).kind).toBe('start');
		expect(choose({ now: 57 * day })).toEqual({ id: 'notes', kind: 'example' });
		for (const n of [57, 64]) {
			sessionStorage.clear();
			expect(showOnce(first, 'quotes', n * day)).toBe(true);
		}
		sessionStorage.clear();
		expect(choose({ examples: ['quotes'], now: 99 * day }).kind).toBe('start');
		expect(showOnce(first, 'quotes', 99 * day)).toBe(false);
	});
	it('merges completion with earlier dismissal, handles older hide flags and isolates accounts', () => {
		localStorage.setItem(first, '1');
		expect(choose().kind).toBe('start');
		hideWelcome(first, false);
		finishWelcome(first, 'quotes');
		expect(choose()).toEqual({ id: 'notes', kind: 'example' });
		hideWelcome(first, true);
		finishWelcome(first, 'sales');
		expect(choose().kind).toBe('start');
		expect(readWelcome(second).hidden).toBe(false);
		expect(Object.keys(readWelcome(second).tips)).toHaveLength(0);
		expect(readWelcome(first).tips.quotes?.retired).toBe(true);
		expect(JSON.parse(localStorage.getItem(progressKey(first))!)).toEqual({
			hidden: true,
			sessions: 0,
			tips: {
				quotes: { count: 0, day: 0, retired: true },
				sales: { count: 0, day: 0, retired: true }
			}
		});
	});
	it('counts real work once per session and only offers a known return on landing', () => {
		const returning = { hasHistory: true, recent: true };

		expect(choose(returning).kind).toBe('start');
		finishWelcome(first);
		finishWelcome(first);
		expect(choose(returning).kind).toBe('resume');
		expect(choose({ ...returning, explicit: true }).kind).toBe('start');
		expect(choose({ hasHistory: true }).kind).toBe('start');
		sessionStorage.clear();
		finishWelcome(first);
		expect(choose(returning).kind).toBe('resume');
		expect(choose().kind).toBe('start');
	});
	it('does not feature a normal chat example or a dismissed resume', () => {
		finishWelcome(first);
		finishWelcome(first, 'notes');
		expect(choose({ hasHistory: true, recent: true }).kind).toBe('start');
		finishWelcome(second);
		finishWelcome(second, 'resume');
		expect(
			chooseWelcome({ ...context, hasHistory: true, recent: true }, readWelcome(second)).kind
		).toBe('start');
	});
	it('uses only a current nonarchived, nonempty conversation in the 72-hour window', () => {
		const row = { currNode: 'x', id: 'allowed', lastModified: day * 47 };
		const stale = { ...row, lastModified: day * 47 - 1 };
		const rows = [
			stale,
			{ ...row, archived: true },
			{ ...row, currNode: '' },
			{ ...row, lastModified: day * 51 }
		];

		expect(recentChat([...rows, row], context.now)).toBe(row);
		expect(recentChat(rows, context.now)).toBeUndefined();
		expect(recentChat([], context.now)).toBeUndefined();
	});
	it('honors cleared site data and isolates blocked and malformed storage', () => {
		hideWelcome(first, true);
		localStorage.clear();
		expect(choose().kind).toBe('example');
		localStorage.setItem(progressKey('broken'), '{');
		finishWelcome('broken', 'maps');
		expect(readWelcome('broken').tips.maps?.retired).toBe(true);
		vi.stubGlobal('localStorage', undefined);
		vi.stubGlobal('sessionStorage', undefined);
		expect(showOnce('blocked', 'sales', context.now)).toBe(true);
		expect(shownThisVisit('blocked')).toBe(true);
		finishWelcome('blocked');
		expect(readWelcome('blocked').sessions).toBe(1);
	});
});
