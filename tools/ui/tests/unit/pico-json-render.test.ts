import { parseJSONRenderSpec } from '$lib/pico-cards/renderers/json-render/validation';
import { describe, expect, it } from 'vitest';

const source = (element: object) => JSON.stringify({ elements: { item: element }, root: 'item' });
const text = { props: { text: 'A note' }, type: 'Text' };
const press = { action: 'sendMessage', params: { message: 'Review requested' } };
const chartData = [{ x: 'April', y: 5 }];

describe('Pico JSON Render validation', () => {
	it('accepts the catalog and aliases from the pinned native renderer', () => {
		const props = {
			Alert: { message: 'Ready', title: 'Review' },
			Badge: { text: 'Passed' },
			BarChart: { data: chartData },
			Button: { label: 'Continue' },
			Card: { title: 'Project' },
			Column: {},
			Divider: {},
			Grid: {},
			Heading: { text: 'Release' },
			Image: { alt: 'Image', height: 160, src: 'photo.png' },
			LineChart: { data: chartData },
			List: { title: 'Tests' },
			ListItem: { title: 'Unit tests' },
			Metric: { label: 'Tests', value: 12 },
			Progress: { label: 'Processed', value: 25 },
			Row: {},
			Separator: {},
			Stack: {},
			Switch: { checked: true, label: 'Option' },
			Text: { text: { $state: '/label' } },
			Toggle: { checked: { $bindState: '/show' }, label: 'Show notes' }
		};
		const children = Object.keys(props);
		const elements = Object.fromEntries(
			Object.entries(props).map(([type, props]) => [type, { props, type }])
		);
		const root = { children, props: {}, type: 'Stack' };
		const spec = {
			elements: { catalog: root, ...elements },
			root: 'catalog',
			state: { label: 'Review', show: false }
		};

		expect(parseJSONRenderSpec(JSON.stringify(spec)).elements.catalog.children).toEqual(children);
	});

	it.each([
		['watch on mount', { ...text, watch: { '/show': press } }],
		['named slots', { ...text, slots: { body: [] } }],
		['cycle', { children: ['item'], type: 'Stack' }],
		[
			'non-Boolean switch binding',
			{ props: { checked: { $bindState: '/missing' }, label: 'Show' }, type: 'Switch' }
		],
		[
			'action chain',
			{ on: { press: { ...press, onSuccess: press } }, props: { label: 'Send' }, type: 'Button' }
		],
		[
			'non-chat action',
			{
				on: { press: { action: 'openLink', params: { url: 'https://example.com' } } },
				props: { label: 'Send' },
				type: 'Button'
			}
		],
		[
			'overlong chat text',
			{
				on: { press: { ...press, params: { message: '\u00e9'.repeat(257) } } },
				props: { label: 'Send' },
				type: 'Button'
			}
		],
		[
			'too many chart rows',
			{ props: { data: Array.from({ length: 17 }, () => chartData[0]) }, type: 'LineChart' }
		]
	] as const)('rejects %s', (_name, element) => {
		expect(() => parseJSONRenderSpec(source(element))).toThrow();
	});

	it.each(['1e13', '-1E+13', '1e309'])('applies the chart magnitude limit to %s', (y) => {
		const chart = { props: { data: [{ x: 'April', y }] }, type: 'LineChart' };

		expect(() => parseJSONRenderSpec(source(chart))).toThrow();
	});

	it('validates state-derived props in hidden branches before they become visible', () => {
		const spec = {
			elements: {
				card: { children: ['metric'], props: {}, type: 'Card' },
				metric: {
					props: { value: { $state: '/value' } },
					type: 'Metric',
					visible: { $state: '/show', eq: true }
				}
			},
			root: 'card',
			state: { show: false, value: 'small' }
		};

		expect(() => parseJSONRenderSpec(JSON.stringify(spec))).not.toThrow();
		spec.state.value = 'x'.repeat(65);
		expect(() => parseJSONRenderSpec(JSON.stringify(spec))).toThrow();
	});

	it('applies the source limit in UTF-8 bytes', () => {
		const oversized = JSON.stringify({
			elements: { item: text },
			root: 'item',
			state: { padding: '\u{1F4CC}'.repeat(8192) }
		});

		expect(oversized.length).toBeLessThan(32 * 1024);
		expect(() => parseJSONRenderSpec(oversized)).toThrow();
	});
});
