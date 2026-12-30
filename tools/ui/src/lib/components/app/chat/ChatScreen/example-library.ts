import { type Passage, quoteEvidence, type Supplier } from './quote-evidence';
import { base } from '$app/paths';
import { MessageRole } from '$lib/enums';
import { OpenResponsesService } from '$lib/services/open-responses';
import { apiFetch } from '$lib/utils/api-fetch';
import { getAuthHeaders } from '$lib/utils/api-headers';

const path = '/v1/pico/examples/quotes';

export { suppliers } from './quote-evidence';
export type Exchange = { question: string; answer: string };

export async function downloadQuote(supplier: Supplier, signal: AbortSignal) {
	const response = await fetch(base + path + '/' + supplier + '.pdf', {
		headers: getAuthHeaders(),
		signal
	});

	if (!response.ok || !response.headers.get('content-type')?.startsWith('application/pdf'))
		throw new Error('Missing PDF');

	const pdf = await response.blob();

	signal.throwIfAborted();
	const link = document.createElement('a');

	link.href = URL.createObjectURL(pdf);
	link.download = 'Northstar-' + supplier + '.pdf';
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

export async function compareQuotes(
	question: string,
	history: Exchange[],
	model: string,
	signal: AbortSignal,
	onChunk: (chunk: string) => void,
	onEvidence: (facts: ReturnType<typeof quoteEvidence>) => void
) {
	const passages = await apiFetch<Passage[]>(path + '/search', {
		body: JSON.stringify({ query: question }),
		method: 'POST',
		signal
	});

	signal.throwIfAborted();

	const facts = quoteEvidence(passages);

	onEvidence(facts);

	return generate(facts, history, question, model, signal, false, onChunk);
}

export type Slide = { title: string; points: string[] };

// Treat model output as text only. Reject incomplete decks instead of filling
// gaps with an example, including when a model stops in the middle of a slide.
export function parseSlides(text: string): Slide[] {
	const slides: Slide[] = [];

	for (const raw of text.trim().split('\n')) {
		const line = raw.trim();

		if (!line) continue;

		const heading = /^#{1,3}\s+(.+)$/.exec(line);

		if (heading) {
			slides.push({ points: [], title: heading[1].replaceAll('**', '') });

			continue;
		}

		const point = /^[-*•]\s+(.+)$/.exec(line);
		const slide = slides.at(-1);

		if (!point || !slide) throw new Error('Unexpected slide format');

		slide.points.push(point[1].replaceAll('**', ''));
	}

	if (
		slides.length < 2 ||
		slides.length > 6 ||
		slides.some(
			({ points, title }) =>
				!title.trim() ||
				title.length > 90 ||
				!points.length ||
				points.length > 4 ||
				points.some((p) => !p.trim() || p.length > 200)
		)
	)
		throw new Error('Incomplete presentation');

	return slides;
}

export async function createPresentation(
	facts: ReturnType<typeof quoteEvidence>,
	history: Exchange[],
	model: string,
	signal: AbortSignal,
	onChunk: (chunk: string) => void
) {
	const request =
		'Create a short presentation for the team from these quotes and our discussion. Choose the story, slide titles and number of slides. Address our latest question and explain your recommendation. Include supplier names and page references for the figures. Choose 2 to 4 slides. Be concise. For each slide write a # heading under 60 characters followed by 1 to 2 short lines starting with "- ". Keep each line under 95 characters. Return only the slides. No introduction, code fences, tables or extra formatting.';
	const text = await generate(facts, history, request, model, signal, true, onChunk);

	return parseSlides(text);
}

async function generate(
	facts: ReturnType<typeof quoteEvidence>,
	history: Exchange[],
	question: string,
	model: string,
	signal: AbortSignal,
	presenting: boolean,
	onChunk?: (chunk: string) => void
) {
	const evidence = facts.sources
		.flatMap((s) => s.pages)
		.map(({ page, supplier, text }) => '[' + supplier + ' p. ' + page + '] ' + text)
		.join('\n\n');
	const messages: ApiChatMessageData[] = [
		{
			content:
				(presenting
					? 'Write a concise slide presentation in the requested format. '
					: 'Answer briefly in plain text. ') +
				'Use the fictional quotes below as the source of truth. Cite pages, use the calculated totals exactly and distinguish delivery from installation. Describe lead times as quoted estimates. Never turn them into promises or guarantees. Do not invent dates, costs or terms. Cite each figure from its own supplier.\n\nSample PDFs:\n' +
				evidence +
				'\n\nFirst-year cost calculations from the PDFs (machine + installation + service):\n' +
				facts.sources.map((s) => s.line).join('\n'),
			role: MessageRole.SYSTEM
		}
	];

	for (const turn of history) {
		messages.push(
			{ content: turn.question, role: MessageRole.USER },
			{ content: turn.answer, role: MessageRole.ASSISTANT }
		);
	}
	messages.push({ content: question, role: MessageRole.USER });
	let result = '';

	// Use the side-request path. It sends an explicit empty Pico tool list, with
	// no stored conversation or account files. Bound this example only. An
	// unbounded reasoning pass left the first answer blank for minutes on Qwen3.
	await OpenResponsesService.sendMessage(
		messages,
		{
			enableThinking: false,
			max_tokens: presenting ? 1200 : 640,
			model,
			onChunk,
			onComplete: (answer, _r, _t, calls, reason) => {
				if (reason === 'stop' && !calls) result = answer.trim();
			},
			temperature: 0
		},
		undefined,
		signal
	);
	signal.throwIfAborted();

	if (!result) throw new Error('Incomplete response');

	return result;
}
