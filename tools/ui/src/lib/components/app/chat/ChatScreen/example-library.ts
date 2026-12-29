import { deadlineQuestion, examplePrompts, noteQuestion } from './explore-pico';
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

	const hasExampleDeadline =
		history[0]?.question === examplePrompts.quotes &&
		((history.length === 1 && question === deadlineQuestion) ||
			(history.length === 2 &&
				history[1].question === deadlineQuestion &&
				question === noteQuestion));
	const facts = quoteEvidence(passages, hasExampleDeadline ? 3 : undefined, question);

	onEvidence(facts);

	const evidence = passages
		.map(({ page, supplier, text }) => '[' + supplier + (page ? ' p. ' + page : '') + '] ' + text)
		.join('\n\n');
	const messages: ApiChatMessageData[] = [
		{
			content:
				'Compare these fictional quotes. Answer briefly in plain text. Use only the evidence, cite pages and copy the verified totals exactly. Delivery never guarantees installation. An unconfirmed delivery cannot meet a firm deadline without confirmation.\n\nSample PDFs:\n' +
				evidence +
				'\n\nCalculated from those PDFs, sorted by total. Machine + installation + service = first-year cost. Use these calculations for your answer:\n' +
				facts.lines.join('\n') +
				'\n' +
				facts.summary,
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
			max_tokens: 640,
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
