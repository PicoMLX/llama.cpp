export const API_MODELS = {
	/** Download a model from HuggingFace (ROUTER mode, POST) or cancel/remove it (DELETE) */
	DELETE: '/models',
	DOWNLOAD: '/models',
	LIST: '/v1/models',
	LOAD: '/models/load',
	SSE: '/models/sse',
	UNLOAD: '/models/unload'
};

// chat completion routes, the control route drives realtime inference (e.g. end reasoning)
export const API_CHAT = {
	COMPLETIONS: './v1/chat/completions',
	CONTROL: './v1/chat/completions/control',
	RESPONSES: './v1/responses'
};

// slot introspection, requires the --slots flag on the server
export const API_SLOTS = {
	LIST: './slots'
};

// Pico Server chat storage routes, served only when user accounts are on
export const API_CONVERSATIONS = {
	CONVERSATIONS: '/v1/conversations',
	EVENTS: '/v1/conversation_events',
	GROUPS: '/v1/conversation_groups'
};

// Read-only chats on Pico Server: the ones other accounts share, and the one a share link opens without an account
export const API_SHARED_CHATS = {
	CHATS: '/v1/pico/shared_chats',
	LINKS: '/v1/pico/share_links'
};

// Pico Server's scheduled tasks of the signed-in account, served beside the chat storage routes
export const API_SCHEDULED_TASKS = '/v1/scheduled_tasks';

// Pico Server's notice of what it records about requests; POST records a dismissal
export const API_PICO_RECORDING_NOTICE = '/v1/pico/recording_notice';

export const API_PICO_DIAGNOSTIC_ISSUES = '/v1/pico/diagnostic_issues';

export const API_TOOLS = {
	EXECUTE: '/tools',
	LIST: '/tools'
};

// resumable stream routes, the conv::model identity travels as the conv_id query param
// because model names can contain slashes that a path segment cannot carry
// resume retry cadence while the owning model is still loading (server answers 503)
export const STREAM_RESUME_RETRY_MS = 2000;

export const API_STREAM = {
	BASE: './v1/stream',
	LOOKUP: './v1/streams/lookup'
};

// query params for the resumable stream routes
export const STREAM_QUERY_PARAMS = {
	CONV_ID: 'conv_id',
	FROM: 'from'
} as const;

/** CORS proxy endpoint path */
export const CORS_PROXY_ENDPOINT = '/cors-proxy';
