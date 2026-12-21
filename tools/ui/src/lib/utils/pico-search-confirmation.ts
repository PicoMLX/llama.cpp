import type { SearchConfirmation, SearchDepth } from '$lib/types/pico-document-search';
import type { ResponsesMcpTool } from '$lib/types/pico-tools';
import { isRecord } from '$lib/utils/pico-apps';
import { SEARCH_TOOLS } from '$lib/utils/pico-document-search';

export const CONFIRMATION_EXTENSION = 'search-confirmation-v1';

export function hasMixedSearchPermission(tool?: ResponsesMcpTool | null): tool is ResponsesMcpTool {
	return (
		!!tool &&
		Object.values(SEARCH_TOOLS).every(
			(name) =>
				tool.allowed_tools.includes(name) && tool.require_approval?.never.tool_names.includes(name)
		)
	);
}

/** The user must be able to see the entire query, including any text they paste. */
export function validPublicQuery(value: string): boolean {
	return (
		!!value.trim() &&
		!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(value) &&
		new TextEncoder().encode(value.trim()).length <= 180
	);
}

export function parseSearchConfirmation(
	response: unknown,
	depth: SearchDepth
): SearchConfirmation | undefined {
	if (
		!isRecord(response) ||
		response.status !== 'completed' ||
		!isRecord(response.pico_search_confirmation)
	)
		return;

	const { expires_at, id, suggested_query } = response.pico_search_confirmation;

	if (
		typeof id !== 'string' ||
		!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ||
		typeof expires_at !== 'number' ||
		!Number.isSafeInteger(expires_at) ||
		expires_at * 1000 <= Date.now()
	)
		return;

	return {
		depth,
		expires_at,
		id,
		...(typeof suggested_query === 'string' &&
			validPublicQuery(suggested_query) && { suggested_query: suggested_query.trim() })
	};
}
