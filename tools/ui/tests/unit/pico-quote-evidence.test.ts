import { type Passage, quoteEvidence } from '$lib/components/app/chat/ChatScreen/quote-evidence';
import { describe, expect, it } from 'vitest';

const pages: Passage[] = [
	{ page: 2, supplier: 'Marlow', text: 'Coverage $500' },
	{ page: 1, supplier: 'Cielo', text: '$7,900 $420 $600 Delivery in two weeks' },
	{ page: 1, supplier: 'Arbor', text: '$7,500 $450 $500 Delivery in four weeks' },
	{ page: 1, supplier: 'Marlow', text: '$8,200 $500 The delivery date has yet to be confirmed' }
];

describe('bundled quote arithmetic', () => {
	it('shows the actual pages, without baking in a lead time or a winner', () => {
		const { sources } = quoteEvidence(pages);

		expect(sources.map((s) => s.total)).toEqual([8450, 8920, 9200]);
		expect(sources[2].line).toContain('Marlow pp. 1–2');
		expect(sources[2].pages.map((p) => p.page)).toEqual([1, 2]);
		const updated = pages.map((p) => ({ ...p, text: p.text.replace('two weeks', '18 days') }));

		expect(quoteEvidence(updated).sources[1].pages[0].text).toContain('18 days');
	});
	it('recalculates from retrieved prices', () => {
		expect(
			quoteEvidence([{ ...pages[0], text: 'Service $510' }, ...pages.slice(1)]).sources[2].line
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
