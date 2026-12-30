import { ChartNoAxesColumn, Coffee, ListChecks, Map as MapIcon } from '@lucide/svelte';
import { picoAccountScope } from '$lib/utils/pico-account';

export const examplePrompts = {
	maps: 'I’m leaving the Ferry Building in San Francisco at 2:10 pm. Show me the walk to Moscone West. Can I be five minutes early for my 2:40 meeting?',
	notes:
		'Turn these shift notes into a checklist. Lee ordered milk, the side fridge needs a check and Maya will count the till by 6 pm. Flag tasks without an owner.',
	quotes:
		'Which espresso machine costs the least in the first year? Include installation and service. Show the math for each quote and cite the supplier and page.',
	sales:
		'Last Friday we sold 80 drinks at $5 each. This Friday we sold 110 at $4. Chart revenue for both days. Did the discount work?'
};
export type ExampleID = keyof typeof examplePrompts;
export const transferQuestion =
	'Compare the first-year costs in the attached quotes. Include installation, service and delivery dates. Flag missing details and show where each figure came from.';
export const priceQuestion = 'How much extra would we pay for faster delivery?';
export const deadlineQuestion =
	'We open in three weeks. Which supplier fits our deadline, and what should we confirm first?';
export const noteQuestion =
	'Draft a short note to that supplier. Include a subject line and ask for delivery and installation dates before we open in three weeks.';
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
		title: 'Who can deliver first?'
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
