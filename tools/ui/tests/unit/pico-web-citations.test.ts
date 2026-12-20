import { urlCitation, webResult } from '../fixtures/pico-search';
import { referencesForItem } from '$lib/utils/pico-document-search';
import { inlineWebCitations } from '$lib/utils/pico-web-citations';
import { describe, expect, it } from 'vitest';

function source(text: string, label = '[W1]') {
	const start = Array.from(text.slice(0, text.indexOf(label))).length;

	return { ...urlCitation, end_index: start + label.length, start_index: start };
}

describe('inline web citations', () => {
	it('matches only the annotated scalar span after emoji and an MCP text split', () => {
		const prefix = '🍎 [W1] ';
		const text = '📙 [W1] [1] [W1]';
		const content = prefix + text;
		const annotation = source(prefix.replace('W1', 'W2') + text);
		const saved = { annotations: [annotation], content };

		expect(inlineWebCitations(saved, text, prefix.length)).toBe(
			'📙 [&#91;W1&#93;](<https://example.org/policy>) [1] [W1]'
		);
		expect(inlineWebCitations(saved, prefix)).toBe(prefix);
		expect(saved.content).toBe(content);
	});

	it.each(['[W0]', '[W129]', '[W01]', '[1]', '[S1]', '[w1]', '[W1]xt'])(
		'leaves an invalid annotated span %s alone',
		(content) => {
			expect(
				inlineWebCitations({ annotations: [source(content, content)], content }, content)
			).toBe(content);
		}
	);

	it.each([
		'`[W1]`',
		'    [W1]',
		'~~~\n[W1]\n~~~',
		'<!-- [W1] -->',
		'![W1]',
		'\\[W1]',
		'$[W1]$',
		'[W1](https://elsewhere.test)',
		'[W1][other]\n\n[other]: https://elsewhere.test',
		'[W1]\n\n[W1]: https://elsewhere.test',
		'[text [W1]](https://elsewhere.test)'
	])('leaves code and non-prose contexts alone in %s', (content) => {
		expect(inlineWebCitations({ annotations: [source(content)], content }, content)).toBe(content);
	});

	it('rejects conflicting URLs and unsafe saved links before generating Markdown', () => {
		const content = '[W1]';
		const ref = source(content);

		for (const annotations of [
			[ref, { ...ref, url: 'https://other.test/' }],
			[{ ...ref, url: 'javascript:alert(1)' }],
			[{ ...ref, url: 'https://secret@example.com/' }],
			[{ ...ref, url: 'https://example.com/\n![image](https://other.test)' }]
		]) {
			expect(inlineWebCitations({ annotations, content }, content)).toBe(content);
		}
	});

	it('keeps an expandable Auto lookup eligible without retrying a limited or thorough request', () => {
		const quick = webResult();
		const auto = { ...quick, requested_depth: 'auto' as const };
		const canRetry = (picoSearch: typeof quick) =>
			referencesForItem({ picoSearch })?.picoSearch?.results.web?.can_deepen;

		expect(canRetry(auto)).toBe(true);
		expect(canRetry({ ...auto, requested_depth: 'thorough' })).toBe(false);
		auto.results.web!.limited_by = 'request_budget';
		expect(canRetry(auto)).toBe(false);
	});
});
