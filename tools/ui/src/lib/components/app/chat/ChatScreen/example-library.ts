import { type Passage, quoteEvidence } from './quote-evidence';
import { base } from '$app/paths';
import type { ChatUploadedFile } from '$lib/types';
import { apiFetch } from '$lib/utils/api-fetch';
import { getAuthHeaders } from '$lib/utils/api-headers';

const path = '/v1/pico/examples/quotes';

export async function sampleQuotes(signal: AbortSignal): Promise<ChatUploadedFile[]> {
	const passages = await apiFetch<Passage[]>(path + '/search', {
		body: JSON.stringify({
			query: 'Compare first-year costs and delivery for all three suppliers.'
		}),
		method: 'POST',
		signal
	});
	const { sources } = quoteEvidence(passages);

	return Promise.all(
		sources.map(async ({ pages, supplier }) => {
			const response = await fetch(base + path + '/' + supplier + '.pdf', {
				headers: getAuthHeaders(),
				signal
			});

			if (!response.ok || !response.headers.get('content-type')?.startsWith('application/pdf'))
				throw new Error('Missing PDF');

			const blob = await response.blob();

			if ((await blob.slice(0, 5).text()) !== '%PDF-') throw new Error('Invalid PDF');

			const name = 'Northstar-' + supplier + '.pdf';
			const file = new File([blob], name, { type: 'application/pdf' });
			const textContent = pages.map((page) => 'Page ' + page.page + '\n' + page.text).join('\n\n');

			return {
				file,
				id: 'northstar-' + supplier + '-' + Date.now(),
				name,
				size: file.size,
				textContent,
				type: file.type
			};
		})
	);
}

export const presentationRequest =
	'Make a short presentation for my team using these quotes and our discussion. Give your recommendation and cite the sources. Write only 2 to 4 slides, each with a # title and two short bullet points starting with "- ".';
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
