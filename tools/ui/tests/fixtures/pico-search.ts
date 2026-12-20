import type { PicoSearch } from '$lib/types/pico-document-search';

export const picoExtensions = {
	search: {
		default_depth: 'auto',
		depths: ['auto', 'quick', 'thorough'],
		sources: ['documents'],
		version: 1
	}
};

export const fileCitation = {
	file_id: 'staff',
	filename: 'Staff handbook.pdf',
	index: 2,
	type: 'file_citation' as const
};

export function webResult(actual_depth: 'quick' | 'thorough' = 'quick'): PicoSearch {
	return {
		requested_depth: 'quick',
		results: {
			web: {
				actual_depth,
				can_deepen: actual_depth === 'quick',
				page_requests: 2,
				search_requests: 1
			}
		}
	};
}

export const urlCitation = {
	end_index: 2,
	start_index: 0,
	title: 'Remote work',
	type: 'url_citation' as const,
	url: 'https://example.org/policy'
};

export function searchResult(
	actual_depth: 'quick' | 'thorough' = 'quick',
	can_deepen = actual_depth === 'quick'
): PicoSearch {
	return {
		requested_depth: 'auto',
		results: {
			documents: {
				actual_depth,
				can_deepen,
				citation_details: [
					{
						annotation_index: 0,
						content_index: 0,
						file_id: 'staff',
						output_index: 0,
						page: 3,
						section: 'Hours'
					}
				]
			}
		}
	};
}
