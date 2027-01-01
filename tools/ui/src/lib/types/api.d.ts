import type { ChatMessagePromptProgress, ChatMessageType, ChatRole } from './chat';
import type { DatabaseMessageHighlight } from './database';
import type { ResponsesMcpItem } from './pico-tools';
import type { ModelSidecar } from '$lib/constants';
import type {
	ContentPartType,
	ConversationEventType,
	FileTypeAudio,
	ScheduledTaskKind,
	ServerModelSource,
	ServerModelsSseEventType,
	ServerModelStatus,
	ServerRole
} from '$lib/enums';

export type AudioInputFormat = FileTypeAudio.WAV | FileTypeAudio.MP3;

export interface ApiChatCompletionToolFunction {
	name: string;
	description?: string;
	parameters: Record<string, unknown>;
}

export interface ApiChatCompletionTool {
	type: 'function';
	function: ApiChatCompletionToolFunction;
}

export interface ApiChatMessageContentPart {
	type: ContentPartType;
	text?: string;
	image_url?: {
		url: string;
	};
	input_audio?: {
		data: string;
		format: AudioInputFormat;
	};
	input_video?: {
		data: string;
		format: 'mp4' | 'ogg' | 'auto';
	};
}

export interface ApiContextSizeError {
	code: number;
	message: string;
	type: 'exceed_context_size_error';
	n_prompt_tokens: number;
	n_ctx: number;
}

export interface ApiErrorResponse {
	error:
		| ApiContextSizeError
		| {
				code: number;
				message: string;
				type?: string;
		  };
}

export interface ApiChatMessageData {
	role: ChatRole;
	content: string | ApiChatMessageContentPart[];
	reasoning_content?: string;
	tool_calls?: ApiChatCompletionToolCall[];
	/** Pico's Responses MCP items of an assistant message, sent back as input items */
	mcp_items?: ResponsesMcpItem[];
	tool_call_id?: string;
	timestamp?: number;
}

/**
 * Model status object from /models endpoint
 */
export interface ApiModelStatus {
	/** Status value: loaded, unloaded, loading, sleeping, failed */
	value: ServerModelStatus;
	/** Command line arguments used when loading (only for loaded models) */
	args?: string[];
}

/**
 * Model entry from /models endpoint (ROUTER mode)
 * Based on actual API response structure
 */
export interface ApiModelDataEntry {
	/** Model identifier (e.g., "ggml-org/Qwen2.5-Omni-7B-GGUF:latest") */
	id: string;
	/** Model name (optional, usually same as id - not always returned by API) */
	name?: string;
	/** Object type, always "model" */
	object: string;
	/** Owner, usually "llamacpp" */
	owned_by: string;
	/** Creation timestamp */
	created: number;
	/** Whether model files are in HuggingFace cache */
	in_cache: boolean;
	/** Path to model manifest file */
	path: string;
	/** Current status of the model */
	status: ApiModelStatus;
	/** Where the router found the model: the HF cache, --models-dir or a preset */
	source?: ServerModelSource;
	/** Whether the router can delete the model's files (only cached models) */
	can_remove?: boolean;
	/** Alternative names that resolve to this model */
	aliases?: string[];
	/** Informational tags for this model */
	tags?: string[];
	/** Modality capabilities, reported by the router for every model regardless of load state */
	architecture?: ApiModelArchitecture;
	/** Trained context of the model, read from its GGUF metadata at registration */
	context_length?: number;
	/** Sidecar kinds a cached model or an unfinished download has on disk, as -hf resolves them */
	sidecars?: ModelSidecar[];
	/** Legacy meta field (may be present in older responses) */
	meta?: Record<string, unknown> | null;
}

/**
 * Modality capabilities of a model, as advertised by the ROUTER /models endpoint.
 * Read from the model manifest, so it is available before the model is loaded.
 */
export interface ApiModelArchitecture {
	/** Accepted input modalities, always contains "text" */
	input_modalities: string[];
}

/**
 * Load stage reported by the /models/sse feed, in load order.
 */
export type ApiModelLoadStage = 'text_model' | 'spec_model' | 'mmproj_model';

/**
 * Load progress snapshot: the full ordered stage plan, the active stage,
 * and its fractional value (0.0 -> 1.0).
 */
export interface ApiModelsSseProgress {
	stages: ApiModelLoadStage[];
	current: ApiModelLoadStage;
	value: number;
}

/**
 * Status payload carried by a /models/sse envelope.
 * exit_code appears on unload.
 */
export interface ApiModelsSseData {
	status: ServerModelStatus;
	progress?: ApiModelsSseProgress;
	exit_code?: number;
}

/**
 * Per-file size snapshot reported by the download_progress SSE envelope.
 * Keys are file URLs, values are byte counters (done <= total).
 */
export interface ApiModelsSseDownloadProgressData {
	progress: Record<string, { done: number; total: number }>;
}

/** download_failed data: `stopped` when a client paused or cancelled the download. */
export interface ApiModelsSseDownloadFailedData {
	stopped?: boolean;
}

/**
 * Event kind multiplexed on the /models/sse feed.
 * Only the status_* events carry a status payload, models_reload signals a
 * full list refresh, model_remove drops a row, download_* drive download UI.
 */
/**
 * One /models/sse record. event discriminates the kind, model names the
 * target instance, data carries the status payload when present.
 */
export interface ApiModelsSseEvent {
	model: string;
	event: ServerModelsSseEventType;
	data?: ApiModelsSseData | ApiModelsSseDownloadProgressData | ApiModelsSseDownloadFailedData;
}

/**
 * Request body for POST /models (model download).
 * `model` is a HuggingFace repo id, optionally suffixed with `:<tag>` to
 * pin a quantization or sidecar file (e.g. `ggml-org/gemma-3-4b-it-GGUF:Q4_K_M`).
 */
export interface ApiModelsDownloadRequest {
	model: string;
	/** Sidecar kinds pulled with the model, picked by the server as -hf picks them */
	sidecars: ModelSidecar[];
}

/**
 * Response from POST /models and DELETE /models. The POST endpoint returns
 * immediately; the download itself runs in the background and emits events
 * on /models/sse.
 */
export interface ApiModelsDownloadResponse {
	success: boolean;
	error?: { code: number; message: string; type: string };
}

export interface ApiModelDetails {
	name: string;
	model: string;
	modified_at?: string;
	size?: string | number;
	digest?: string;
	type?: string;
	description?: string;
	tags?: string[];
	capabilities?: string[];
	parameters?: string;
	details?: {
		parent_model?: string;
		format?: string;
		family?: string;
		families?: string[];
		parameter_size?: string;
		quantization_level?: string;
	};
}

export interface ApiLlamaCppServerProps {
	server_name?: string;
	pico_extensions?: {
		search?: { version: number; sources: string[]; depths: string[]; default_depth: string };
	};
	default_generation_settings: {
		id: number;
		id_task: number;
		n_ctx: number;
		speculative: boolean;
		is_processing: boolean;
		params: {
			n_predict: number;
			seed: number;
			temperature: number;
			dynatemp_range: number;
			dynatemp_exponent: number;
			top_k: number;
			top_p: number;
			min_p: number;
			top_n_sigma: number;
			xtc_probability: number;
			xtc_threshold: number;
			typ_p: number;
			repeat_last_n: number;
			repeat_penalty: number;
			presence_penalty: number;
			frequency_penalty: number;
			dry_multiplier: number;
			dry_base: number;
			dry_allowed_length: number;
			dry_penalty_last_n: number;
			dry_sequence_breakers: string[];
			mirostat: number;
			mirostat_tau: number;
			mirostat_eta: number;
			stop: string[];
			max_tokens: number;
			n_keep: number;
			n_discard: number;
			ignore_eos: boolean;
			stream: boolean;
			logit_bias: Array<[number, number]>;
			n_probs: number;
			min_keep: number;
			grammar: string;
			grammar_lazy: boolean;
			grammar_triggers: string[];
			preserved_tokens: number[];
			chat_format: string;
			reasoning_format: string;
			reasoning_in_content: boolean;
			generation_prompt: string;
			samplers: string[];
			backend_sampling: boolean;
			'speculative.n_max': number;
			'speculative.n_min': number;
			'speculative.p_min': number;
			timings_per_token: boolean;
			post_sampling_probs: boolean;
			lora: Array<{ name: string; scale: number }>;
		};
		prompt: string;
		next_token: {
			has_next_token: boolean;
			has_new_line: boolean;
			n_remain: number;
			n_decoded: number;
			stopping_word: string;
		};
	};
	total_slots: number;
	model_path: string;
	role: ServerRole;
	modalities: {
		live_voice?: boolean;
		vision: boolean;
		audio: boolean;
		video: boolean;
	};
	chat_template: string;
	chat_template_caps?: {
		/** reasoning_effort values the chat template renders distinctly, from lowest to highest */
		reasoning_effort_levels?: string[];
	};
	bos_token: string;
	eos_token: string;
	build_info: string;
	/** @deprecated Use {@link ui_settings} instead */
	webui_settings?: Record<string, string | number | boolean>;
	ui_settings?: Record<string, string | number | boolean>;
	cors_proxy_enabled?: boolean;
	/** Pico Server can keep this account's chats (only when user accounts are on) */
	conversation_storage?: boolean;
	/** Extensions this account can explicitly save as personal documents. */
	save_to_my_documents?: string[];
	personal_files?: boolean;
	/** Versioned, isolated sample library advertised by Pico. */
	example_library?: string;
	/** Pico Server's default system prompt, which a new chat copies when the System Message setting is not set */
	default_system_prompt?: string;
}

export interface ApiChatCompletionRequest {
	messages: Array<{
		role: ChatRole;
		content: string | ApiChatMessageContentPart[];
		reasoning_content?: string;
		tool_calls?: ApiChatCompletionToolCall[];
		tool_call_id?: string;
	}>;
	stream?: boolean;
	model?: string;
	return_progress?: boolean;
	sse_ping_interval?: number;
	tools?: ApiChatCompletionTool[];
	// Reasoning parameters
	reasoning_format?: string;
	reasoning_effort?: string;
	// Generation parameters
	temperature?: number;
	max_tokens?: number;
	// Sampling parameters
	dynatemp_range?: number;
	dynatemp_exponent?: number;
	top_k?: number;
	top_p?: number;
	min_p?: number;
	xtc_probability?: number;
	xtc_threshold?: number;
	typ_p?: number;
	// Penalty parameters
	repeat_last_n?: number;
	repeat_penalty?: number;
	presence_penalty?: number;
	frequency_penalty?: number;
	dry_multiplier?: number;
	dry_base?: number;
	dry_allowed_length?: number;
	dry_penalty_last_n?: number;
	// Sampler configuration
	samplers?: string[];
	backend_sampling?: boolean;
	// Custom parameters (JSON string)
	custom?: Record<string, unknown>;
	timings_per_token?: boolean;
	// Continuation control (vLLM compat)
	add_generation_prompt?: boolean;
	continue_final_message?: boolean;
}

export interface ApiChatCompletionToolCallFunctionDelta {
	name?: string;
	arguments?: string;
}

export interface ApiChatCompletionToolCallDelta {
	index?: number;
	id?: string;
	type?: string;
	function?: ApiChatCompletionToolCallFunctionDelta;
}

export interface ApiChatCompletionToolCall extends ApiChatCompletionToolCallDelta {
	function?: ApiChatCompletionToolCallFunctionDelta & { arguments?: string };
}

export interface ApiChatCompletionStreamChunk {
	id?: string;
	object?: string;
	model?: string;
	choices: Array<{
		model?: string;
		metadata?: { model?: string };
		delta: {
			content?: string;
			reasoning_content?: string;
			model?: string;
			tool_calls?: ApiChatCompletionToolCallDelta[];
		};
		finish_reason?: string | null;
	}>;
	timings?: {
		prompt_n?: number;
		prompt_ms?: number;
		predicted_n?: number;
		predicted_ms?: number;
		cache_n?: number;
	};
	prompt_progress?: ChatMessagePromptProgress;
}

export interface ApiChatCompletionResponse {
	model?: string;
	choices: Array<{
		model?: string;
		metadata?: { model?: string };
		message: {
			content: string;
			reasoning_content?: string;
			model?: string;
			tool_calls?: ApiChatCompletionToolCall[];
		};
		finish_reason?: string | null;
	}>;
}

export interface ApiSlotData {
	id: number;
	id_task: number;
	n_ctx: number;
	speculative: boolean;
	is_processing: boolean;
	params: {
		n_predict: number;
		seed: number;
		temperature: number;
		dynatemp_range: number;
		dynatemp_exponent: number;
		top_k: number;
		top_p: number;
		min_p: number;
		top_n_sigma: number;
		xtc_probability: number;
		xtc_threshold: number;
		typical_p: number;
		repeat_last_n: number;
		repeat_penalty: number;
		presence_penalty: number;
		frequency_penalty: number;
		dry_multiplier: number;
		dry_base: number;
		dry_allowed_length: number;
		dry_penalty_last_n: number;
		mirostat: number;
		mirostat_tau: number;
		mirostat_eta: number;
		max_tokens: number;
		n_keep: number;
		n_discard: number;
		ignore_eos: boolean;
		stream: boolean;
		n_probs: number;
		min_keep: number;
		chat_format: string;
		reasoning_format: string;
		reasoning_in_content: boolean;
		generation_prompt: string;
		samplers: string[];
		backend_sampling: boolean;
		'speculative.n_max': number;
		'speculative.n_min': number;
		'speculative.p_min': number;
		timings_per_token: boolean;
		post_sampling_probs: boolean;
		lora: Array<{ name: string; scale: number }>;
	};
	next_token: {
		has_next_token: boolean;
		has_new_line: boolean;
		n_remain: number;
		n_decoded: number;
	};
}

export interface ApiProcessingState {
	status: 'initializing' | 'generating' | 'preparing' | 'idle';
	tokensDecoded: number;
	tokensRemaining: number;
	contextUsed: number;
	contextTotal: number | null;
	outputTokensUsed: number; // Total output tokens (thinking + regular content)
	outputTokensMax: number; // Max output tokens allowed
	temperature: number;
	topP: number;
	speculative: boolean;
	hasNextToken: boolean;
	tokensPerSecond?: number;
	// Progress information from prompt_progress
	progressPercent?: number;
	promptProgress?: ChatMessagePromptProgress;
	promptTokens?: number;
	promptMs?: number;
	cacheTokens?: number;
}

/**
 * Response from POST /models/load
 */
export interface ApiModelsLoadResponse {
	success: boolean;
	error?: string;
}

/**
 * Response with list of all models from /v1/models and /models endpoints
 * (same structure regardless of server mode)
 */
export interface ApiModelsListResponse {
	object: string;
	data: ApiModelDataEntry[];
	/**
	 * Optional details aligned by index with `data`: `models[i]` describes
	 * `data[i]`. The server fills both arrays in one pass, so the pairing only
	 * holds while neither array is filtered independently.
	 */
	models?: ApiModelDetails[];
}

/**
 * Response from POST /models/unload
 */
export interface ApiModelsUnloadResponse {
	success: boolean;
	error?: string;
}

/**
 * Entry returned by POST /v1/streams/lookup. The client passes the conv ids it owns in the body
 * and the server returns one entry per matching live or recently completed background streaming
 * session, keyed by conversation_id. The WebUI uses this at mount and on visibilitychange to
 * populate sidebar spinners and to reattach to an ongoing inference for the active conversation.
 * The server never lists ids the client did not ask about, so foreign random UUIDs stay private.
 */
export interface ApiStreamSession {
	conversation_id: string;
	is_done: boolean;
	total_bytes: number;
	started_at: number;
	completed_at: number;
}

/** OpenAI's list envelope, as the Pico Server conversation routes return it (always whole) */
export interface ApiList<T> {
	object: 'list';
	data: T[];
	first_id: string | null;
	last_id: string | null;
	has_more: boolean;
}

/** A chat stored on Pico Server: OpenAI's conversation object plus Pico fields */
export interface ApiConversation {
	id: string;
	object: 'conversation';
	created_at: number;
	metadata: Record<string, string>;
	name: string;
	last_modified_ms: number;
	version: number;
	current_item_id: string | null;
	archived?: boolean;
	pinned: boolean;
	group_id: string | null;
	forked_from_conversation_id: string | null;
	settings: Record<string, unknown>;
}

export type ApiConversationTextPart =
	| { type: 'input_text'; text: string }
	| { type: 'output_text'; text: string; annotations: import('./pico-document-search').Citation[] };

/** A web UI message stored on Pico Server: OpenAI's message item plus Pico fields */
export interface ApiConversationItem {
	pico_search?: import('./pico-document-search').PicoSearch;
	id: string;
	type: 'message';
	role: ChatRole;
	status: 'completed';
	content: ApiConversationTextPart[];
	parent_id: string | null;
	children_ids: string[];
	message_type: ChatMessageType;
	timestamp_ms: number;
	version: number;
	model?: string;
	is_synthetic?: boolean;
	reasoning_content?: string;
	tool_calls?: unknown[];
	tool_call_id?: string;
	tool_cwd?: string;
	completion_id?: string;
	finish_reason?: string;
	request_id?: string;
	kept?: number;
	timings?: Record<string, unknown>;
	attachments?: Record<string, unknown>[];
	/** The reader's marks, kept as the web UI writes them */
	highlights?: DatabaseMessageHighlight[];
	/** Set by Pico Server on the message a scheduled task posted */
	scheduled_task?: ApiScheduledTaskPost;
	cross_chat?: { source_id: string; source_title: string };
}

/** The scheduled task that posted a chat item, and how the post went */
export interface ApiScheduledTaskPost {
	task_id: string;
	title: string;
	kind: ScheduledTaskKind;
	due_at_ms: number;
	/** Posted well after `due_at_ms` */
	is_late: boolean;
	/** A run that failed; the text says why */
	is_failure: boolean;
}

/** How a scheduled task repeats; an empty `weekdays` means every day */
export type ApiScheduledTaskRepeat =
	| { every: number; unit: 'minutes' | 'hours' | 'days' | 'weeks' }
	| { daily_at: string; weekdays: string[] };

/** A scheduled task on Pico Server (GET /v1/scheduled_tasks) */
export interface ApiScheduledTask {
	id: string;
	object: 'scheduled_task';
	conversation_id: string;
	title: string;
	kind: ScheduledTaskKind;
	/** The text a message task posts */
	message?: string;
	/** What a run task does */
	instructions?: string;
	/** Null while the task's last message waits for its chat */
	next_due_ms: number | null;
	repeat: ApiScheduledTaskRepeat | null;
	ends_at_ms: number | null;
	/** The zone the task's times were read in */
	time_zone: string;
	run_count: number;
	last_run_at_ms: number | null;
	/** The last answer of a run task */
	last_answer?: string | null;
	created_at_ms: number;
}

/** What the web UI sends to create an item; the server derives the rest */
export type ApiConversationItemInput = Omit<
	ApiConversationItem,
	'type' | 'status' | 'children_ids' | 'version'
>;

/** Pico Server's notice of what it records about requests (GET /v1/pico/recording_notice) */
export interface ApiRecordingNotice {
	/** Rises only when the server starts recording more */
	version: number;
	mode: 'full' | 'without_accounts' | 'off';
	request_days: number;
	identity_days: number;
	log_days: number;
	/** The notice in English, generated from the settings */
	text: string;
	privacy_policy_url: string | null;
	/** Whether the signed-in account dismissed this version; null when sign-in is off */
	acknowledged: boolean | null;
}

/** A sidebar group stored on Pico Server */
export interface ApiConversationGroup {
	id: string;
	object: 'conversation_group';
	name: string;
	created_at_ms: number;
	updated_at_ms: number;
	version: number;
}

/** Answer to deleting a chat or a message on Pico Server */
export interface ApiConversationDeleted {
	id: string;
	deleted_ids: string[];
}

/**
 * One change notice of Pico Server's /v1/conversation_events stream. It names
 * what changed and the window whose write caused it, never the data itself.
 */
export interface ApiConversationEvent {
	event: ConversationEventType;
	data: {
		conversation_id?: string;
		group_id?: string;
		last_modified_ms?: number;
		version?: number;
		origin_client_id: string | null;
	};
}
