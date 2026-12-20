export type SearchDepth = 'auto' | 'quick' | 'thorough';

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

export interface PicoSearch {
	requested_depth?: SearchDepth;
	results: {
		documents?: {
			actual_depth: Exclude<SearchDepth, 'auto'>;
			can_deepen: boolean;
			limited_by?: string;
			citation_details: CitationDetail[];
		};
	};
}

/** Standard output annotations and optional negotiated provenance for a single saved reply. */
export interface AnswerReferences {
	annotations?: Citation[];
	picoSearch?: PicoSearch;
}
