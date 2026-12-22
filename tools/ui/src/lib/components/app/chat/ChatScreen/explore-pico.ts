import { picoAccountScope } from '$lib/utils/pico-account';
import { ChartNoAxesColumn, Coffee, ListChecks, Map as MapIcon } from '@lucide/svelte';

export const examplePrompts = {
	quotes:
		'Which espresso machine costs the least in the first year? Include installation and service. Show the math for each quote and cite the supplier and page.',
	maps: 'I’m leaving the Ferry Building in San Francisco at 2:10 pm. Show me the walk to Moscone West. Can I be five minutes early for my 2:40 meeting?',
	notes:
		'Turn these shift notes into a checklist. Lee ordered milk, the side fridge needs a check and Maya will count the till by 6 pm. Flag tasks without an owner.',
	sales:
		'Last Friday we sold 80 drinks at $5 each. This Friday we sold 110 at $4. Chart revenue for both days. Did the discount work?'
};
export type ExampleID = keyof typeof examplePrompts;
interface ExampleSpec {
	id: ExampleID;
	title: string;
	label: string;
	icon: typeof Coffee;
}

const examples: ExampleSpec[] = [
	{
		id: 'quotes',
		icon: Coffee,
		label: 'Northstar Coffee · Sample PDFs',
		title: 'Which quote should we take?'
	},
	{ id: 'maps', icon: MapIcon, label: 'Sample trip', title: 'Can I walk to my meeting?' },
	{
		id: 'notes',
		icon: ListChecks,
		label: 'Sample handoff',
		title: 'What’s left for the next shift?'
	},
	{ id: 'sales', icon: ChartNoAxesColumn, label: 'Sample sales', title: 'Did our promotion work?' }
];

export function eligibleExamples(quotes: boolean, maps: boolean) {
	return examples
		.filter(({ id }) => (id !== 'quotes' || quotes) && (id !== 'maps' || maps))
		.slice(0, 3);
}

export function visibilityKey(key: string) {
	return 'pico:examples:hidden:v1:' + (key.trim() ? picoAccountScope(key) : picoAccountScope(''));
}

export function examplesHidden(key: string) {
	try {
		return localStorage.getItem(key) === '1';
	} catch {
		return false;
	}
}
