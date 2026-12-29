export const deliveryQuestion = 'Which supplier can deliver first?';
export const suppliers = ['Arbor', 'Cielo', 'Marlow'] as const;
export type Supplier = (typeof suppliers)[number];
export type Passage = { supplier: Supplier; page?: number; text: string };

const usd = (amount: number) => '$' + amount.toLocaleString('en-US');

// The four bundled quotes-v1 pages have a fixed line-item order. Do not use
// this parser on user files or other library versions. Search order can vary.
export function quoteEvidence(passages: Passage[], deadline?: number, question?: string) {
	if (!Array.isArray(passages) || passages.length !== 4)
		throw new Error('Incomplete sample library');

	const rows = suppliers.map((supplier) => {
		const pages = passages
			.filter((p) => p.supplier === supplier)
			.sort((a, b) => (a.page ?? 0) - (b.page ?? 0));

		if (
			pages.length !== (supplier === 'Marlow' ? 2 : 1) ||
			pages.some((p, i) => p.page !== i + 1 || typeof p.text !== 'string')
		)
			throw new Error('Missing sample page');

		const amounts = pages.flatMap((p) => {
			const matches = Array.from(p.text.matchAll(/\$((?:\d{1,3}(?:,\d{3})+|\d+))(?!\d|[.,]\d)/g));

			if (
				matches.length !== p.text.split('$').length - 1 ||
				matches.length !== (pages.length === 1 ? 3 : p.page === 1 ? 2 : 1)
			)
				throw new Error('Unexpected sample charges');

			return matches.map((m) => Number(m[1].replaceAll(',', '')));
		});

		if (!amounts.every((n) => Number.isSafeInteger(n) && n > 0))
			throw new Error('Invalid sample charges');

		const text = pages[0].text;
		const weeks = /delivery in four weeks/i.test(text)
			? 4
			: /delivery in two weeks/i.test(text)
				? 2
				: undefined;

		if (!weeks && !/delivery date has yet to be confirmed/i.test(text))
			throw new Error('Unknown lead time');

		const total = amounts.reduce((a, b) => a + b, 0);
		const timing =
			weeks === undefined
				? 'Delivery unconfirmed'
				: weeks +
					' weeks for delivery' +
					(deadline === undefined ? '' : weeks > deadline ? ' (too late)' : ' (within deadline)');
		const cite = pages.length > 1 ? 'pp. 1–2' : 'p. 1';
		const line =
			supplier +
			' ' +
			cite +
			' · ' +
			amounts.map(usd).join(' + ') +
			' = ' +
			usd(total) +
			' · ' +
			timing;

		return { line, supplier, total, weeks };
	});

	rows.sort((a, b) => a.total - b.total);
	const cheapest = rows
		.filter((row) => row.total === rows[0].total)
		.map((row) => row.supplier)
		.join(', ');
	const cost = 'Lowest first-year cost · ' + cheapest + ' ' + usd(rows[0].total);
	const eligible =
		deadline === undefined
			? []
			: rows.filter((row) => row.weeks !== undefined && row.weeks <= deadline);
	const earliest = Math.min(...rows.map((r) => r.weeks ?? Infinity));
	const summary =
		question === deliveryQuestion && Number.isFinite(earliest)
			? 'Earliest confirmed delivery · ' +
				rows
					.filter((r) => r.weeks === earliest)
					.map((r) => r.supplier)
					.join(', ') +
				' in ' +
				earliest +
				' weeks'
			: deadline === undefined
				? cost
				: 'Delivery within ' +
					deadline +
					' weeks · ' +
					(eligible.map((row) => row.supplier).join(', ') || 'None confirmed') +
					'. Confirm installation separately.';

	return { lines: rows.map((r) => r.line), summary };
}
