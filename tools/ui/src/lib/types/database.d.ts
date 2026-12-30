import { AttachmentType, ReasoningEffort, ScheduledTaskKind, ToolSource } from '$lib/enums';
import type { ChatMessageTimings, ChatMessageType, ChatRole } from '$lib/types/chat';
import type { Group } from '$lib/types/groups';
import type { AnswerReferences, SearchDepth } from '$lib/types/pico-document-search';

/**
 * @deprecated Legacy per-conversation MCP server flags. MCP server enabled
 * state is global now; per-conversation tool policy lives in
 * `disabledTools` / `disabledToolCategories`. Read by the migration only.
 */
export interface McpServerOverride {
	serverId: string;
	enabled: boolean;
}

export interface DatabaseConversation {
	currNode: string | null;
	id: string;
	lastModified: number;
	name: string;
	/** @deprecated See {@link McpServerOverride}. Kept on rows for downgrade compatibility. */
	mcpServerOverrides?: McpServerOverride[];
	thinkingEnabled?: boolean;
	reasoningEffort?: ReasoningEffort;
	searchDepth?: SearchDepth;
	cwd?: string;
	/** Tool keys disabled for this conversation, incl. server-scoped MCP group keys (`mcp:<serverId>`) */
	disabledTools?: string[];
	/** Tool categories disabled for this conversation */
	disabledToolCategories?: ToolSource[];
	forkedFromConversationId?: string;
	/** Sidebar group the conversation is sorted into. */
	groupId?: string;
	archived?: boolean;
	pinned?: boolean;
	/** Pico Server's version of the record, changed by renames; unset in this browser's database */
	version?: number;
}

export interface DatabaseMessageExtraAudioFile {
	type: AttachmentType.AUDIO;
	name: string;
	size?: number;
	base64Data: string;
	mimeType: string;
}

export interface DatabaseMessageExtraVideoFile {
	type: AttachmentType.VIDEO;
	name: string;
	size?: number;
	base64Data: string;
	mimeType: string;
}

export interface DatabaseMessageExtraImageFile {
	type: AttachmentType.IMAGE;
	name: string;
	size?: number;
	base64Url: string;
}

/**
 * Legacy format from the old UI — pasted content was stored as "context" type
 * @deprecated Use DatabaseMessageExtraTextFile instead
 */
export interface DatabaseMessageExtraLegacyContext {
	type: AttachmentType.LEGACY_CONTEXT;
	name: string;
	size?: number;
	content: string;
}

export interface DatabaseMessageExtraPdfFile {
	type: AttachmentType.PDF;
	base64Data: string;
	name: string;
	size?: number;
	content: string;
	images?: string[];
	processedAsImages: boolean;
}

export interface DatabaseMessageExtraTextFile {
	type: AttachmentType.TEXT;
	name: string;
	size?: number;
	content: string;
}

export interface DatabaseMessageExtraMcpPrompt {
	type: AttachmentType.MCP_PROMPT;
	name: string;
	size?: number;
	serverName: string;
	promptName: string;
	content: string;
	arguments?: Record<string, string>;
}

export interface DatabaseMessageExtraMcpResource {
	type: AttachmentType.MCP_RESOURCE;
	name: string;
	size?: number;
	uri: string;
	serverName: string;
	content: string;
	mimeType?: string;
}

export type DatabaseMessageExtra =
	| DatabaseMessageExtraImageFile
	| DatabaseMessageExtraTextFile
	| DatabaseMessageExtraAudioFile
	| DatabaseMessageExtraVideoFile
	| DatabaseMessageExtraPdfFile
	| DatabaseMessageExtraMcpPrompt
	| DatabaseMessageExtraMcpResource
	| DatabaseMessageExtraLegacyContext;

export interface DatabaseMessage extends AnswerReferences {
	/** Only a completed assistant turn reports stop. Partial and legacy replies may lack a reason. */
	finishReason?: string;
	id: string;
	convId: string;
	type: ChatMessageType;
	timestamp: number;
	role: ChatRole;
	content: string;
	parent: string | null;
	/**
	 * @deprecated - left for backward compatibility
	 */
	thinking?: string;
	/** Reasoning content produced by the model (separate from visible content) */
	reasoningContent?: string;
	/** Serialized JSON array of tool calls made by assistant messages */
	toolCalls?: string;
	/** Chat completion id streamed by the server, used to target realtime control (e.g. end reasoning) */
	completionId?: string;
	/** Pico Server's id for the request that produced this message (X-Pico-Request-Id), to look the request up later */
	requestId?: string;
	/** Tool call ID for tool result messages (role: 'tool') */
	toolCallId?: string;
	/** Working directory the tool call ran with (sent via the x-tool-cwd header), stored per call so the UI can show it accurately even after the conversation cwd changes */
	toolCwd?: string;
	/** Internal flag marking a UI-generated message (e.g. a cwd change). The row is sent to the model as a "user" turn so chat templates accept it; the flag is only read by the renderer. */
	isSynthetic?: boolean;
	/** Steps a compaction node keeps as written before it, read by the model after its summary */
	kept?: number;
	children: string[];
	extra?: DatabaseMessageExtra[];
	timings?: ChatMessageTimings;
	model?: string;
	/** Pico Server's version of the record, changed by every edit; unset in this browser's database */
	version?: number;
	/** Set on a message a Pico Server scheduled task posted */
	scheduledTask?: DatabaseMessageScheduledTask;
	crossChat?: { sourceId: string; sourceTitle: string };
	/** Passages the reader marked in this message; never sent to the model */
	highlights?: DatabaseMessageHighlight[];
}

/** A passage the reader marked in a message's displayed text */
export interface DatabaseMessageHighlight {
	id: string;
	quote: string;
	/** Up to 32 characters of displayed text just before the quote */
	prefix: string;
	/** Up to 32 characters of displayed text just after the quote */
	suffix: string;
	/** UTF-16 offset of the quote in the message's displayed text */
	start: number;
	createdAt: number;
}

/** The scheduled task that posted a message, and how the post went */
export interface DatabaseMessageScheduledTask {
	taskId: string;
	title: string;
	kind: ScheduledTaskKind;
	dueAt: number;
	isLate: boolean;
	/** A run that failed; the message says why */
	isFailure: boolean;
}

export type ExportedConversation = {
	conv: DatabaseConversation;
	/** The conversation's group, so an import elsewhere can sort it into one of that name. */
	group?: Pick<Group, 'id' | 'name'>;
	messages: DatabaseMessage[];
};

export type ExportedConversations = ExportedConversation | ExportedConversation[];

/** Options of a write a person made, e.g. an in-place message edit or a rename. */
export interface ChatStoreWriteOptions {
	/** Version the record had when the edit began; a store with versions refuses the write if it changed since */
	ifVersion?: number;
}

/**
 * Where chats are kept: this browser's IndexedDB (localChatStore) or Pico
 * Server (ServerChatStore). DatabaseService forwards every call to one of them.
 */
export interface ChatStore {
	bulkDeleteConversations(ids: string[]): Promise<void>;
	bulkToggleConversationPins(ids: string[]): Promise<Map<string, boolean>>;
	createConversation(
		name: string,
		fields?: Partial<Omit<DatabaseConversation, 'id' | 'name' | 'lastModified'>>
	): Promise<DatabaseConversation>;
	createGroup(group: Group): Promise<Group>;
	createMessageBranch(
		message: Omit<DatabaseMessage, 'id'>,
		parentId: string | null
	): Promise<DatabaseMessage>;
	createRootMessage(convId: string): Promise<string>;
	createSystemMessage(
		convId: string,
		systemPrompt: string,
		parentId: string
	): Promise<DatabaseMessage>;
	deleteConversation(id: string, options?: { deleteWithForks?: boolean }): Promise<void>;
	deleteGroup(id: string): Promise<void>;
	deleteMessage(messageId: string): Promise<void>;
	deleteMessageCascading(conversationId: string, messageId: string): Promise<string[]>;
	/** Resolves once every write already sent has settled. Stores that write at once omit it. */
	flush?(): Promise<void>;
	forkConversation(
		sourceConvId: string,
		atMessageId: string,
		options: { name: string; includeAttachments: boolean }
	): Promise<DatabaseConversation>;
	getAllConversations(): Promise<DatabaseConversation[]>;
	getAllGroups(): Promise<Group[]>;
	getConversation(id: string): Promise<DatabaseConversation | undefined>;
	getConversationMessages(convId: string): Promise<DatabaseMessage[]>;
	getConversationsWithMessages(convIds: string[]): Promise<Map<string, ExportedConversation>>;
	importConversations(
		data: ExportedConversation[]
	): Promise<{ imported: DatabaseConversation[]; skipped: DatabaseConversation[] }>;
	setConversationsGroup(ids: string[], groupId: string | null): Promise<void>;
	toggleConversationPin(id: string): Promise<boolean>;
	updateConversation(
		id: string,
		updates: Partial<Omit<DatabaseConversation, 'id'>>,
		options?: ChatStoreWriteOptions
	): Promise<void>;
	updateCurrentNode(convId: string, nodeId: string): Promise<void>;
	updateGroup(id: string, updates: Partial<Omit<Group, 'id'>>): Promise<void>;
	updateMessage(
		id: string,
		updates: Partial<Omit<DatabaseMessage, 'id'>>,
		options?: ChatStoreWriteOptions
	): Promise<void>;
	/**
	 * The version an edit of `record` starts from: the record's own, moved on
	 * over the versions this window's writes got next after it. Stores without
	 * versions omit it.
	 */
	versionForEdit?(record: { id: string; version?: number }): Promise<number | undefined>;
}
