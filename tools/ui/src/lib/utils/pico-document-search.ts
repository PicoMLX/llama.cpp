import { PICO_MCP } from '$lib/constants/mcp.constants';
import { MessageRole } from '$lib/enums';
import type { DatabaseMessage } from '$lib/types/database';
import type {
	AnswerReferences,
	Citation,
	CitationDetail,
	PicoSearch,
	SearchDepth,
	SearchOutcome,
	SearchSource
} from '$lib/types/pico-document-search';
import { hasAgenticContent } from '$lib/utils/agentic';
import { isRecord } from '$lib/utils/pico-apps';
import { splitStoredToolCalls } from '$lib/utils/pico-tools';

export const SEARCH_TOOLS = { documents: 'search_documents', web: 'search_web' } as const;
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

function searchOutcome(value: Record<string, unknown>): SearchOutcome | undefined {
	const { actual_depth, can_deepen, limited_by } = value;

	if (
		(actual_depth !== 'quick' && actual_depth !== 'thorough') ||
		typeof can_deepen !== 'boolean' ||
		(limited_by != null && !safeLabel(limited_by))
	)
		return;

	return {
		actual_depth,
		can_deepen: can_deepen && actual_depth === 'quick' && !limited_by,
		...(typeof limited_by === 'string' && { limited_by })
	};
}

/** Match details by original coordinates AND file ID before flattening the response for history. */
export function parseDocumentSearch(
	output: unknown,
	extension?: unknown,
	requestedDepth?: SearchDepth
): AnswerReferences | undefined {
	const metadata = isRecord(extension) ? extension : {};
	const sources = isRecord(metadata.results) ? metadata.results : {};
	const docs = isRecord(sources.documents) ? sources.documents : {};
	const web = isRecord(sources.web) ? sources.web : {};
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

	const requested_depth =
		requestedDepth === 'thorough' ? 'thorough' : (metadata.requested_depth ?? requestedDepth);
	const result: AnswerReferences = annotations.length ? { annotations } : {};

	if (
		requested_depth === undefined ||
		requested_depth === 'quick' ||
		requested_depth === 'auto' ||
		requested_depth === 'thorough'
	) {
		const results: PicoSearch['results'] = {};
		const documents = searchOutcome(docs);
		const online = searchOutcome(web);

		if (documents && requested_depth === 'thorough') documents.can_deepen = false;

		if (documents) results.documents = { ...documents, citation_details };

		if (
			online &&
			isIndex(web.search_requests) &&
			web.search_requests > 0 &&
			isIndex(web.page_requests)
		) {
			results.web = {
				...online,
				can_deepen:
					online.can_deepen &&
					(requested_depth === 'quick' || requested_depth === 'auto') &&
					!documents &&
					!annotations.some((annotation) => annotation.type === 'file_citation'),
				page_requests: web.page_requests,
				search_requests: web.search_requests
			};
		}

		if (results.documents || results.web)
			result.picoSearch = { ...(requested_depth && { requested_depth }), results };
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
	retrySource?: SearchSource;
	webLimit?: 'thorough' | 'standard';
	sources: {
		title: string;
		page?: number;
		section?: string;
		url?: string;
		count: number;
		key: string;
	}[];
}

export function isPicoWebCall(item: { name: string; server_label: string }): boolean {
	return item.server_label === PICO_MCP.SERVER_LABEL && item.name === SEARCH_TOOLS.web;
}

/** An explicit web retry must never use a branch containing private evidence. */
export function hasPrivateEvidence(message: DatabaseMessage): boolean {
	if (
		message.role === MessageRole.TOOL ||
		message.picoSearch?.results?.documents ||
		(Array.isArray(message.annotations) &&
			message.annotations.some((item) => item?.type === 'file_citation')) ||
		message.extra?.length ||
		message.crossChat
	)
		return true;

	if (!message.toolCalls) return false;

	// Earlier approvals with no result become failed calls in the request history.
	// Discovery alone can list search_documents on an entirely web-only turn.
	const { mcpItems, toolCalls } = splitStoredToolCalls(message.toolCalls);

	return (
		toolCalls.length > 0 ||
		mcpItems.some(
			(item) =>
				(item.type === 'mcp_call' || item.type === 'mcp_approval_request') && !isPicoWebCall(item)
		)
	);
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

	// Mixed answers can only be retried locally. Never widen the tools available to a retry.
	const source = searches.some((search) => search.results.documents) ? 'documents' : 'web';
	const outcomes = searches.flatMap((search) => search.results[source] ?? []);
	const mode = outcomes.some((s) => s.actual_depth === 'thorough')
		? 'thorough'
		: outcomes[0]?.actual_depth;
	const retrySource =
		mode === 'quick' &&
		(source === 'documents' || !turns.some(hasPrivateEvidence)) &&
		outcomes.every((s) => s.can_deepen) &&
		searches.every((s) => s.requested_depth !== 'thorough')
			? source
			: undefined;
	const limited = searches.find((search) => search.results.web?.limited_by);
	const webLimit = limited
		? limited.requested_depth === 'thorough'
			? 'thorough'
			: 'standard'
		: undefined;

	return { mode, retrySource, sources: [...sources.values()], webLimit };
}
