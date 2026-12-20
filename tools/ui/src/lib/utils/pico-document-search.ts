import { MessageRole } from '$lib/enums';
import type { DatabaseMessage } from '$lib/types/database';
import type {
	AnswerReferences,
	Citation,
	CitationDetail,
	PicoSearch,
	SearchDepth
} from '$lib/types/pico-document-search';
import { hasAgenticContent } from '$lib/utils/agentic';
import { isRecord } from '$lib/utils/pico-apps';

export const DOCUMENT_SEARCH_TOOL = 'search_documents';
export const SEARCH_EXTENSION = 'search-v1';

function isIndex(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

// Reject paths and control characters, including bidi overrides in display names.
function safeLabel(value: unknown): value is string {
	return typeof value === 'string' && !!value.trim() && !/[\p{Cc}\p{Bidi_Control}]/u.test(value);
}

function citation(value: unknown, offset: number, length: number): Citation | undefined {
	if (!isRecord(value)) return;

	const { end_index, file_id, filename, index, start_index, title, type, url } = value;

	if (
		type === 'file_citation' &&
		typeof file_id === 'string' &&
		file_id.trim() &&
		safeLabel(filename) &&
		!/[\\/]/.test(filename) &&
		!['.', '..'].includes(filename.trim()) &&
		isIndex(index) &&
		index <= length &&
		isIndex(index + offset)
	) {
		return { file_id, filename: filename.trim(), index: index + offset, type };
	}

	if (
		type !== 'url_citation' ||
		!safeLabel(url) ||
		!/^https?:\/\//i.test(url) ||
		url.includes('\\') ||
		!safeLabel(title) ||
		!isIndex(start_index) ||
		!isIndex(end_index) ||
		end_index <= start_index ||
		end_index > length ||
		!isIndex(end_index + offset)
	)
		return;

	try {
		const link = new URL(url);

		if (!['https:', 'http:'].includes(link.protocol) || link.username || link.password) return;

		return {
			end_index: end_index + offset,
			start_index: start_index + offset,
			title: title.trim(),
			type,
			url: link.href
		};
	} catch {
		return;
	}
}

/** Match details by original coordinates AND file ID before flattening the response for history. */
export function parseDocumentSearch(
	output: unknown,
	extension?: unknown,
	requestedDepth?: SearchDepth
): AnswerReferences | undefined {
	const metadata = isRecord(extension) ? extension : {};
	const docs =
		isRecord(metadata.results) && isRecord(metadata.results.documents)
			? metadata.results.documents
			: {};
	const details = new Map<string, Record<string, unknown>>();

	if (Array.isArray(docs.citation_details)) {
		for (const detail of docs.citation_details) {
			if (!isRecord(detail)) continue;

			const { annotation_index, content_index, file_id, output_index } = detail;

			if (
				!isIndex(output_index) ||
				!isIndex(content_index) ||
				!isIndex(annotation_index) ||
				typeof file_id !== 'string'
			)
				continue;

			details.set(JSON.stringify([output_index, content_index, annotation_index, file_id]), detail);
		}
	}

	const annotations: Citation[] = [];
	const citation_details: CitationDetail[] = [];

	let offset = 0;

	if (Array.isArray(output)) {
		output.forEach((item, oi) => {
			if (
				!isRecord(item) ||
				item.type !== 'message' ||
				(item.role && item.role !== 'assistant') ||
				!Array.isArray(item.content)
			)
				return;

			item.content.forEach((part: unknown, ci: number) => {
				if (!isRecord(part) || part.type !== 'output_text' || typeof part.text !== 'string') return;

				// The API counts Unicode scalars. String.length counts UTF-16 code units.
				const length = Array.from(part.text).length;

				if (Array.isArray(part.annotations)) {
					part.annotations.forEach((raw: unknown, ai: number) => {
						const parsed = citation(raw, offset, length);

						if (!parsed) return;

						const annotation_index = annotations.push(parsed) - 1;

						if (parsed.type !== 'file_citation') return;

						const { file_id } = parsed;
						const detail = details.get(JSON.stringify([oi, ci, ai, file_id]));

						if (!detail) return;

						const { page, section } = detail;

						citation_details.push({
							annotation_index,
							content_index: 0,
							file_id,
							output_index: 0,
							...(isIndex(page) && page > 0 && { page }),
							...(safeLabel(section) && { section: section.trim() })
						});
					});
				}

				offset += length;
			});
		});
	}

	const { actual_depth, can_deepen, limited_by } = docs;
	const requested_depth =
		requestedDepth === 'thorough' ? 'thorough' : (metadata.requested_depth ?? requestedDepth);
	const result: AnswerReferences = annotations.length ? { annotations } : {};

	if (
		(actual_depth === 'quick' || actual_depth === 'thorough') &&
		typeof can_deepen === 'boolean' &&
		(requested_depth === undefined ||
			requested_depth === 'quick' ||
			requested_depth === 'auto' ||
			requested_depth === 'thorough')
	) {
		result.picoSearch = {
			...(requested_depth && { requested_depth }),
			results: {
				documents: {
					actual_depth,
					can_deepen,
					citation_details,
					...(typeof limited_by === 'string' && { limited_by })
				}
			}
		};
	}

	return result.annotations || result.picoSearch ? result : undefined;
}

/** Revalidate local and imported chat data before rendering or sending it to the server. */
export function referencesForItem(
	message: AnswerReferences & { content?: string }
): AnswerReferences | undefined {
	if (!message.annotations && !message.picoSearch) return;

	return parseDocumentSearch(
		[
			{
				content: [
					{ annotations: message.annotations, text: message.content ?? '', type: 'output_text' }
				],
				type: 'message'
			}
		],
		message.picoSearch
	);
}

/** An in-place edit or continuation invalidates citations for the previous text. */
export function editedAnswer(
	message: DatabaseMessage,
	content: string
): AnswerReferences & { content: string } {
	if (!('annotations' in message) && !('picoSearch' in message)) return { content };

	const unchanged = message.content === content;

	return {
		annotations: unchanged ? message.annotations : undefined,
		content,
		picoSearch: unchanged ? message.picoSearch : undefined
	};
}

export interface DocumentReferences {
	mode?: 'quick' | 'thorough';
	canDeepen: boolean;
	sources: {
		title: string;
		page?: number;
		section?: string;
		url?: string;
		count: number;
		key: string;
	}[];
}

/** Tool continuations render as one reply. Never offer another retry after a thorough request. */
export function documentSearchForAnswer(
	message: DatabaseMessage,
	following: DatabaseMessage[]
): DocumentReferences | undefined {
	if (message.role !== MessageRole.ASSISTANT || message.crossChat || message.scheduledTask) return;

	const turns = [message];

	if (following.length && hasAgenticContent(message)) {
		for (const next of following) {
			if (next.convId !== message.convId || next.crossChat || next.scheduledTask) break;

			if (next.role === MessageRole.TOOL) continue;

			if (next.role !== MessageRole.ASSISTANT) break;

			turns.push(next);
		}
	}

	if (!turns.some((item) => item.content.trim())) return;

	const searches: PicoSearch[] = [];
	const sources = new Map<string, DocumentReferences['sources'][number]>();

	for (const turn of turns) {
		const result = referencesForItem(turn);

		if (!result) continue;

		if (result.picoSearch) searches.push(result.picoSearch);

		const details = new Map(
			result.picoSearch?.results.documents?.citation_details.map((detail) => [
				detail.annotation_index,
				detail
			])
		);

		result.annotations?.forEach((item, index) => {
			const detail = details.get(index);
			const source =
				item.type === 'file_citation'
					? {
							key: JSON.stringify([item.file_id, detail?.page, detail?.section]),
							page: detail?.page,
							section: detail?.section,
							title: item.filename
						}
					: { key: item.url, title: item.title, url: item.url };
			const existing = sources.get(source.key);

			if (existing) existing.count++;
			else sources.set(source.key, { ...source, count: 1 });
		});
	}

	if (!sources.size && !searches.length) return;

	const mode = searches.some((s) => s.results.documents?.actual_depth === 'thorough')
		? 'thorough'
		: searches[0]?.results.documents?.actual_depth;
	const canDeepen =
		mode === 'quick' &&
		searches.every(
			(s) => s.results.documents?.can_deepen === true && s.requested_depth !== 'thorough'
		);

	return { canDeepen, mode, sources: [...sources.values()] };
}
