/** Number of trailing characters to keep visible when partially redacting mcp-session-id */
const MCP_SESSION_ID_VISIBLE_CHARS = 5;

/** HTTP header handling for API and MCP requests. */
export const HEADERS = {
	/** Canonical casing for the Authorization header (RFC 7235) */
	AUTHORIZATION: 'Authorization',
	/** Bearer scheme prefix used for Authorization headers (RFC 6750) */
	BEARER: 'Bearer ',
	/** Content-Type HTTP header name */
	CONTENT_TYPE: 'Content-Type',
	/** Partial-redaction rules for MCP headers: header name -> visible trailing chars */
	PARTIAL_REDACT: new Map<string, number>([['mcp-session-id', MCP_SESSION_ID_VISIBLE_CHARS]]),

	/** Header names whose values should be redacted in diagnostic logs */
	REDACTED: new Set([
		'authorization',
		'api-key',
		'cookie',
		'mcp-session-id',
		'proxy-authorization',
		'set-cookie',
		'x-auth-token',
		'x-api-key'
	]),

	/** Header carrying the stream-session identity (conversation id, optionally with a model suffix) */
	X_CONVERSATION_ID_HEADER: 'X-Conversation-Id',

	/** Header identifying the Pico client making a foreground chat request */
	X_PICO_CLIENT_HEADER: 'X-Pico-Client',

	/** Header carrying this window's id on Pico Server chat requests; change notices name it as their origin */
	X_PICO_CLIENT_ID_HEADER: 'X-Pico-Client-Id',

	/** Header naming the Pico Server chat a chat request belongs to */
	X_PICO_CONVERSATION_ID_HEADER: 'X-Pico-Conversation-Id',

	X_PICO_EXTENSIONS_HEADER: 'X-Pico-Extensions',

	/** Header naming the chat's current item when the turn started; the same for every request of the turn */
	X_PICO_ITEM_ID_HEADER: 'X-Pico-Item-Id',

	/** Response header naming Pico Server's record of the request, kept with the assistant message */
	X_PICO_REQUEST_ID_HEADER: 'X-Pico-Request-Id',

	/** Header carrying the browser's IANA time zone on Pico Server chat requests */
	X_PICO_TIME_ZONE_HEADER: 'X-Pico-Time-Zone',

	/** Header asking the server to encode a tool's output differently, e.g. read_file returning base64. */
	X_RESP_TYPE_HEADER: 'x-resp-type',

	/** Header carrying the working directory a tool call runs in; the model cannot override it */
	X_TOOL_CWD_HEADER: 'x-tool-cwd'
};

/** `X_RESP_TYPE_HEADER` value that makes read_file return raw bytes as base64 instead of text. */
export const RESP_TYPE_BASE64 = 'base64';
