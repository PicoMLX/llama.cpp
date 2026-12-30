import { ChartNoAxesColumn, Coffee, ListChecks, Map as MapIcon } from '@lucide/svelte';
import { picoAccountScope } from '$lib/utils/pico-account';

export const examplePrompts = {
	maps: 'I’m leaving the Ferry Building in San Francisco at 2:10 pm. Show me the walk to Moscone West. Can I be five minutes early for my 2:40 meeting?',
	notes:
		'Turn these shift notes into a checklist. Lee ordered milk, the side fridge needs a check and Maya will count the till by 6 pm. Flag tasks without an owner.',
	quotes:
		'Compare total first-year costs and delivery times in these fictional quotes for Northstar Coffee. Cite your sources. Before recommending a supplier, ask me to choose when I need the machine delivered. Give me a few options.',
	sales:
		'Last Friday we sold 80 drinks at $5 each. This Friday we sold 110 at $4. Chart revenue for both days. Did the discount work?'
};
export type ExampleID = keyof typeof examplePrompts;
export const deadlineQuestion =
	'I need the machine delivered within three weeks. Which supplier would you recommend?';
const followUps = {
	maps: 'What if I need ten minutes to set up?',
	notes: 'Lee checked the fridge. What’s left?',
	quotes: deadlineQuestion,
	sales: 'Each drink costs $2 to make. Was the promotion worth it?'
};

// Only coach a completed, recognizable example. If in doubt, leave the composer alone.
export function nextQuestion(id: ExampleID, answer: string) {
	const cues = {
		maps: /\b(minutes?|min|Moscone)\b/i,
		notes: /\b(fridge|milk|till)\b/i,
		quotes: /\b(deliver\w*|week\w*|supplier\w*|costs?|quotes?|prices?|Arbor|Cielo|Marlow)\b/i,
		sales: /\b(revenue|sales|drinks?|discount)\b/i
	};

	if (
		!cues[id].test(answer) ||
		/\b(unable|sorry|cannot|can['’]t|couldn['’]t|refuse)\b/i.test(answer)
	)
		return;

	return followUps[id];
}

interface ExampleSpec {
	id: ExampleID;
	title: string;
	label: string;
	icon: typeof Coffee;
}

const examples: ExampleSpec[] = [
	{
		icon: Coffee,
		id: 'quotes',
		label: 'Northstar Coffee · 3 PDFs',
		title: 'Which quote should I choose?'
	},
	{ icon: MapIcon, id: 'maps', label: 'Sample trip', title: 'Can I walk to my meeting?' },
	{
		icon: ListChecks,
		id: 'notes',
		label: 'Sample handoff',
		title: 'What’s left for the next shift?'
	},
	{ icon: ChartNoAxesColumn, id: 'sales', label: 'Sample sales', title: 'Did our promotion work?' }
];

export function eligibleExamples(quotes: boolean, maps: boolean) {
	return examples
		.filter(({ id }) => (id !== 'quotes' || quotes) && (id !== 'maps' || maps))
		.slice(0, 3);
}

export function visibilityKey(key: string) {
	return 'pico:examples:hidden:v1:' + (key.trim() ? picoAccountScope(key) : picoAccountScope(''));
}
