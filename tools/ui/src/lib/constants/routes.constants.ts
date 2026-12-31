/** Query params the chat routes read from the URL. */
export const URL_PARAMS = {
	/** Load the selected model instead of waiting for the first message. */
	LOAD: 'load',
	/** Model to select. */
	MODEL: 'model',
	/** Prompt to send on arrival. */
	QUERY: 'q'
} as const;

export const ROUTES = {
	/** Chat base — for dynamic chat URLs use RouterService. */
	CHAT: '#/chat',
	/** Pico Server dashboard. */
	DASHBOARD: '#/dashboard',
	/** MCP servers. */
	MCP_SERVERS: '#/mcp-servers',
	/** Models manager. */
	MODELS: '#/models',
	/** Search — mobile-only full-page conversation search. */
	SEARCH: '#/search',
	/** A chat opened by its share link; works without an account. */
	SHARE_LINK: '#/shared',
	/** A chat another account shares with this one. */
	SHARED_CHAT: '#/shared-with-me',
	/** Root — start of the app. */
	START: '#/'
} as const;

export const DASHBOARD_ROUTE_ID = '/dashboard';

export const SHARE_LINK_ROUTE_ID = '/shared/[token]';

/** SvelteKit route id of the models manager, as `page.route.id` reports it. */
export const MODELS_ROUTE_ID = '/models';
