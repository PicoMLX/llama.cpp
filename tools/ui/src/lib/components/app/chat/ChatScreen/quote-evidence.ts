export const deliveryQuestion = 'Which supplier can deliver first?';
export const suppliers = ['Arbor', 'Cielo', 'Marlow'] as const;
export type Supplier = (typeof suppliers)[number];
export type Passage = { supplier: Supplier; page?: number; text: string };

export const usd = (amount: number) => '$' + amount.toLocaleString('en-US');

// Validate the bundled library before using it. Only sum its USD line items.
// Dates, comparisons and recommendations are left to the selected model.
export function quoteEvidence(passages: Passage[]) {
	if (!Array.isArray(passages) || passages.length !== 4)
		throw new Error('Incomplete sample library');

	const sources = suppliers.map((supplier) => {
		const pages = passages
			.filter((p) => p.supplier === supplier)
			.sort((a, b) => (a.page ?? 0) - (b.page ?? 0));

		if (
			!pages.length ||
			pages.some((p, i) => p.page !== i + 1 || typeof p.text !== 'string' || !p.text.trim())
		)
			throw new Error('Missing sample page');

		const amounts = pages.flatMap((p) => {
			const matches = Array.from(p.text.matchAll(/\$((?:\d{1,3}(?:,\d{3})+|\d+))(?!\d|[.,]\d)/g));

			if (matches.length !== p.text.split('$').length - 1)
				throw new Error('Unexpected sample charges');

			return matches.map((m) => Number(m[1].replaceAll(',', '')));
		});

		if (amounts.length !== 3 || !amounts.every((n) => Number.isSafeInteger(n) && n > 0))
			throw new Error('Invalid sample charges');

		const total = amounts.reduce((a, b) => a + b, 0);
		const cite = pages.length > 1 ? 'pp. 1–' + pages.length : 'p. 1';
		const line = supplier + ' ' + cite + ' · ' + amounts.map(usd).join(' + ') + ' = ' + usd(total);

		return { line, pages, supplier, total };
	});

	if (sources.flatMap((s) => s.pages).length !== passages.length)
		throw new Error('Unknown sample source');

	return { sources };
}
