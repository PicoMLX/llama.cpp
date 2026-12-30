import type { MCPResourceIcon } from './mcp';

/** One tool of Pico's `/mcp` `tools/list`; `approvalRequired` is Pico's `_meta["pico/approval"]` decision for this caller. */
export interface PicoToolInfo {
	name: string;
	title?: string;
	description?: string;
	icons?: MCPResourceIcon[];
	inputSchema?: Record<string, unknown>;
	readOnly?: boolean;
	app?: {
		resourceUri: string;
		serverLabel: string;
		callable: boolean;
		connectorKey?: string;
		preferredWidth?: number;
		actions?: string[];
	};
	modelVisible?: boolean;
	approvalRequired: boolean;
	/** `_meta["pico/approval"]` is `"always"`: each call is approved, even when the user always allows the tool */
	alwaysAsks?: boolean;
}

/** The Responses `mcp` tool entry the WebUI sends for Pico. */
export interface ResponsesMcpTool {
	type: 'mcp';
	server_label: string;
	server_url: string;
	allowed_tools: string[];
	require_approval?: { never: { tool_names: string[] } };
}

/** OpenAI's `McpToolCallError` union; older servers send a plain string. */
export type ResponsesMcpCallError =
	| string
	| { type: 'mcp_protocol_error' | 'http_error'; code?: number; message?: string }
	| { type: 'mcp_tool_execution_error'; content?: unknown };

/** OpenAI Responses MCP items, as received in `output` and sent back in `input`. */
export type ResponsesMcpWireItem =
	| {
			type: 'mcp_list_tools';
			id: string;
			server_label: string;
			tools: Array<{
				name: string;
				input_schema: unknown;
				description?: string | null;
				annotations?: unknown;
			}>;
			error?: string | null;
	  }
	| {
			type: 'mcp_call';
			id: string;
			server_label: string;
			name: string;
			arguments: string;
			approval_request_id?: string | null;
			error?: ResponsesMcpCallError | null;
			output?: string | null;
			status?: 'in_progress' | 'completed' | 'incomplete' | 'calling' | 'failed';
	  }
	| {
			type: 'mcp_approval_request';
			id: string;
			server_label: string;
			name: string;
			arguments: string;
	  }
	| {
			type: 'mcp_approval_response';
			approval_request_id: string;
			approve: boolean;
			id?: string | null;
			reason?: string | null;
	  };

/**
 * A stored MCP item.
 * `content_offset` is the WebUI's own field: the length of the text streamed before the item, so history keeps the model's order; it is never sent.
 */
export type ResponsesMcpItem = ResponsesMcpWireItem & {
	content_offset?: number;
	/** WebUI provenance of an authenticated Pico tool result. Never sent in Responses input. */
	pico_app_scope?: string;
	/** Pico's configured server, integration and original tool at the time of the call. Local only. */
	pico_connector_app?: string;
	/** Pico Server's metadata of a finished call, such as the files its tool sent (`pico_files`). Never sent. */
	metadata?: Record<string, unknown> | null;
};

/** A file a Pico tool sent, as Pico Server names it in a finished call's `metadata.pico_files`. */
export interface PicoToolFile {
	saved_to_images?: boolean;
	/** `pfile-` and 32 hex digits; the chat's files route serves its bytes. */
	id: string;
	name: string;
	mime_type: string;
	bytes: number;
}

export type ResponsesMcpCallItem = Extract<ResponsesMcpItem, { type: 'mcp_call' }>;
export type ResponsesMcpApprovalRequestItem = Extract<
	ResponsesMcpItem,
	{ type: 'mcp_approval_request' }
>;
