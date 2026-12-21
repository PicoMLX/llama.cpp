export type SearchDepth = 'auto' | 'quick' | 'thorough';
export type SearchSource = 'documents' | 'web';

export type Citation =
	| { type: 'file_citation'; file_id: string; filename: string; index: number }
	| { type: 'url_citation'; url: string; title: string; start_index: number; end_index: number };

export interface CitationDetail {
	file_id: string;
	output_index: number;
	content_index: number;
	annotation_index: number;
	page?: number;
	section?: string;
}

export interface SearchOutcome {
	actual_depth: Exclude<SearchDepth, 'auto'>;
	can_deepen: boolean;
	limited_by?: string;
}

/** Ephemeral Responses metadata. Never part of AnswerReferences or saved conversation items. */
export interface SearchConfirmation {
	id: string;
	expires_at: number;
	suggested_query?: string;
	depth: SearchDepth;
}

export type SearchDecision =
	| { id: string; action: 'search'; query: string }
	| { id: string; action: 'documents_only' };

export interface PicoSearch {
	requested_depth?: SearchDepth;
	results: {
		documents?: SearchOutcome & { citation_details: CitationDetail[] };
		web?: SearchOutcome & {
			search_requests: number;
			page_requests: number;
		};
	};
}

/** Standard output annotations and optional negotiated provenance for a single saved reply. */
export interface AnswerReferences {
	annotations?: Citation[];
	picoSearch?: PicoSearch;
}
