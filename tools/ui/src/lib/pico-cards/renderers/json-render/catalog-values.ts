export function displayValue(value: unknown): string {
	if (value === undefined || value === null) return '';

	return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function chartNumber(value: unknown): number {
	if (typeof value === 'number') return value;

	if (typeof value !== 'string') return NaN;

	const text = value.replace(/[\p{Sc},%]/gu, '').trim();

	if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return Number(text);

	const cleaned = text.replace(/[^0-9.-]/g, '');

	return cleaned ? Number(cleaned) : NaN;
}

export function boundedNumber(value: unknown, fallback: number, min: number, max: number) {
	return typeof value === 'number' && Number.isFinite(value)
		? Math.max(min, Math.min(max, value))
		: fallback;
}

const gaps = new Map(Object.entries({ lg: 20, md: 12, none: 0, sm: 8, xl: 28, xs: 4 }));

export function spacing(value: unknown): number {
	return typeof value === 'string' ? (gaps.get(value) ?? 12) : boundedNumber(value, 12, 0, 400);
}

// Translate catalog names to trusted CSS colors. Authored CSS never reaches the document.
const tints = new Map(
	Object.entries({
		blue: '#3874be',
		brown: '#99745b',
		cyan: '#367f9d',
		gray: '#7a8289',
		green: '#398359',
		grey: '#7a8289',
		indigo: '#7368b9',
		mint: '#328676',
		orange: '#b36a27',
		pink: '#be558b',
		purple: '#9166b7',
		red: '#bf5555',
		teal: '#398483',
		yellow: '#907323'
	})
);

export function tint(value: unknown) {
	return typeof value === 'string' ? (tints.get(value) ?? 'var(--primary)') : 'var(--primary)';
}

export function rasterSource(value: unknown) {
	return typeof value === 'string' &&
		/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z\d+/]+={0,2}$/i.test(value)
		? value
		: undefined;
}
