import {
	deliveryQuestion,
	type Passage,
	quoteEvidence
} from '$lib/components/app/chat/ChatScreen/quote-evidence';
import { describe, expect, it } from 'vitest';

const pages: Passage[] = [
	{ page: 2, supplier: 'Marlow', text: 'Coverage $500' },
	{ page: 1, supplier: 'Cielo', text: '$7,900 $420 $600 Delivery in two weeks' },
	{ page: 1, supplier: 'Arbor', text: '$7,500 $450 $500 Delivery in four weeks' },
	{ page: 1, supplier: 'Marlow', text: '$8,200 $500 The delivery date has yet to be confirmed' }
];

describe('bundled quote arithmetic', () => {
	it('keeps service on the second page and separates price from deadline', () => {
		const { lines, summary } = quoteEvidence(pages, 3);

		expect(summary).toContain('Cielo');
		expect(quoteEvidence(pages).summary).toContain('Arbor');

		expect(lines[0]).toMatch(/Arbor.*8,450.*too late/);
		expect(lines[1]).toMatch(/Cielo.*8,920.*within deadline/);
		expect(lines[2]).toMatch(/Marlow.*9,200.*unconfirmed/);
		expect(quoteEvidence(pages).lines[0]).not.toContain('late');
	});
	it('uses delivery dates for the question from setup, not the cheapest price', () => {
		expect(quoteEvidence(pages, undefined, deliveryQuestion).summary).toBe(
			'Earliest confirmed delivery · Cielo in 2 weeks'
		);
	});
	it('recalculates from retrieved prices', () => {
		expect(
			quoteEvidence([{ ...pages[0], text: 'Service $510' }, ...pages.slice(1)]).lines[2]
		).toContain('$9,210');
	});
	it('withholds calculations on incomplete or malformed evidence', () => {
		expect(() => quoteEvidence(pages.slice(1))).toThrow();
		expect(() =>
			quoteEvidence([{ ...pages[0], text: 'Service $12.40' }, ...pages.slice(1)])
		).toThrow();
		expect(() => quoteEvidence([pages[3], ...pages.slice(1)])).toThrow();
	});
});
