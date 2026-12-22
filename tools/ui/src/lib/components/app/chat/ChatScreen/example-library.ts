import { base } from '$app/paths';
import { MessageRole } from '$lib/enums';
import { OpenResponsesService } from '$lib/services/open-responses';
import { apiFetch } from '$lib/utils/api-fetch';
import { getAuthHeaders } from '$lib/utils/api-headers';

const path = '/v1/pico/examples/quotes';

export const suppliers = ['Arbor', 'Cielo', 'Marlow'] as const;
type Supplier = (typeof suppliers)[number];
export type Exchange = { question: string; answer: string };
type Passage = { supplier: Supplier; page?: number; text: string };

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
	onChunk: (chunk: string) => void
) {
	const passages = await apiFetch<Passage[]>(path + '/search', {
		body: JSON.stringify({ query: question }),
		method: 'POST',
		signal
	});

	signal.throwIfAborted();

	if (
		!Array.isArray(passages) ||
		!suppliers.every((s) => passages.some((p) => p.supplier === s && p.text?.trim())) ||
		passages.some((p) => !suppliers.includes(p.supplier) || typeof p.text !== 'string')
	)
		throw new Error('Missing sample quote');

	const evidence = passages
		.map(({ page, supplier, text }) => '[' + supplier + (page ? ' p. ' + page : '') + '] ' + text)
		.join('\n\n');
	const messages: ApiChatMessageData[] = [
		{
			content:
				'You are comparing three fictional supplier quotes. Use the following sample PDFs as evidence only. Cite supplier names and pages when available. State missing details. Respond in plain text.\n\n' +
				evidence,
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
	// no stored conversation, custom generation overrides or account files.
	await OpenResponsesService.sendMessage(
		messages,
		{
			model,
			onChunk,
			onComplete: (answer, _r, _t, calls, reason) => {
				if (reason === 'stop' && !calls) result = answer.trim();
			}
		},
		undefined,
		signal
	);
	signal.throwIfAborted();

	if (!result) throw new Error('Incomplete response');

	return result;
}
