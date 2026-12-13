import { isRecord } from './pico-apps';

function webUrl(value: unknown): URL | undefined {
	if (typeof value !== 'string' || value.length > 8192 || !/^https?:\/\//i.test(value)) return;

	try {
		const url = new URL(value);

		if (!url.username && !url.password) return url;
	} catch {
		// Malformed destinations stay inert.
	}
}

function strings(value: unknown): value is string[] {
	return (
		Array.isArray(value) &&
		value.length <= 32 &&
		value.every((item) => typeof item === 'string' && item.length > 0 && item.length <= 128)
	);
}

function endpointRule(rule: unknown) {
	if (!isRecord(rule)) return;

	const { choices = {}, optional, required } = rule;
	const target = webUrl(rule.url);

	if (
		target?.protocol !== 'https:' ||
		target.href !== target.origin + target.pathname ||
		!strings(required) ||
		!strings(optional) ||
		!isRecord(choices)
	)
		return;

	const allowed = new Set([...required, ...optional]);
	const limits = new Map<string, string[]>();

	for (const key in choices) {
		const values = choices[key];

		if (!allowed.has(key) || !strings(values)) return;

		limits.set(key, values);
	}

	return (url: URL) => {
		if (url.origin !== target.origin || url.pathname !== target.pathname || url.href.includes('#'))
			return false;

		const seen = new Set<string>();

		for (const [key, value] of url.searchParams) {
			if (!allowed.has(key) || seen.has(key) || limits.get(key)?.includes(value) === false)
				return false;

			seen.add(key);
		}

		return required.every((key) => url.searchParams.get(key)?.trim());
	};
}

/** Use only the live tool's link policy. A saved result can supply exact URLs, never rules. */
export function appLinks(policy: unknown, result: Record<string, unknown> | undefined) {
	const exact = new Set<string>();
	const endpoints: Array<(url: URL) => boolean> = [];

	function add(value: unknown) {
		const url = webUrl(value);

		if (url) exact.add(url.href);
	}

	if (isRecord(policy)) {
		const { endpoints: rules, result: source, urls } = policy;

		if (Array.isArray(urls) && urls.length <= 32) urls.forEach(add);

		if (
			isRecord(source) &&
			typeof source.collection === 'string' &&
			typeof source.field === 'string'
		) {
			const items = result?.[source.collection];

			if (Array.isArray(items)) {
				for (const item of items.slice(0, 512)) {
					if (isRecord(item)) add(item[source.field]);
				}
			}
		}

		if (Array.isArray(rules) && rules.length <= 32) {
			for (const rule of rules) {
				const match = endpointRule(rule);

				if (match) endpoints.push(match);
			}
		}
	}

	return {
		canOpen: exact.size > 0 || endpoints.length > 0,
		resolve(value: unknown) {
			const url = webUrl(value);

			if (url && (exact.has(url.href) || endpoints.some((match) => match(url)))) return url.href;
		}
	};
}
