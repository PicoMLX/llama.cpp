export enum ChatMessageStatsView {
	GENERATION = 'generation',
	READING = 'reading',
	SUMMARY = 'summary',
	TOOLS = 'tools'
}

export enum ChatMessageStatisticsMode {
	GENERATION = 'generation',
	READING = 'reading',
	SWITCHABLE = 'switchable'
}

/**
 * Connection state of a streamed completion, drives the resume status indicator.
 */
export enum StreamConnectionState {
	LOST = 'lost',
	RESUMING = 'resuming',
	STREAMING = 'streaming'
}

/**
 * Reasoning format options for API requests.
 */
export enum ReasoningFormat {
	AUTO = 'auto',
	NONE = 'none'
}

/**
 * Message roles for chat messages.
 */
export enum MessageRole {
	ASSISTANT = 'assistant',
	SYSTEM = 'system',
	TOOL = 'tool',
	USER = 'user'
}

/**
 * Message types for different content kinds.
 */
export enum MessageType {
	COMPACTION = 'compaction',
	ROOT = 'root',
	SYSTEM = 'system',
	TEXT = 'text',
	THINK = 'think'
}

/**
 * Content part types for API chat message content.
 */
export enum ContentPartType {
	IMAGE_URL = 'image_url',
	INPUT_AUDIO = 'input_audio',
	INPUT_VIDEO = 'input_video',
	TEXT = 'text'
}

/**
 * Error dialog types for displaying server/network/timeout errors.
 */
export enum ErrorDialogType {
	NETWORK = 'network',
	SERVER = 'server',
	TIMEOUT = 'timeout'
}

export enum ConversationSelectionMode {
	EXPORT = 'export',
	IMPORT = 'import'
}

/**
 * Where chats are kept: this browser's database or Pico Server.
 */
export enum ChatStorageLocation {
	BROWSER = 'browser',
	SERVER = 'server'
}

/**
 * Change notices on Pico Server's /v1/conversation_events stream.
 */
export enum ConversationEventType {
	CONVERSATION_CHANGED = 'conversation.changed',
	CONVERSATION_DELETED = 'conversation.deleted',
	GROUP_CHANGED = 'group.changed',
	GROUP_DELETED = 'group.deleted',
	/** A chat another account shares changed, or was shared or stopped being shared. */
	SHARED_CHAT_CHANGED = 'shared_chat.changed'
}

/**
 * PDF view mode options for previewing PDF attachments.
 */
export enum PdfViewMode {
	PAGES = 'pages',
	TEXT = 'text'
}

export enum ChatFormCommandAction {
	COMPACT = 'compact',
	CWD = 'cwd',
	MODEL = 'model',
	PROMPT = 'prompt'
}

export enum FileMentionEntryType {
	DIRECTORY = 'directory',
	FILE = 'file'
}

/**
 * Kinds of tokens the chat-form-input-rich produces.
 */
export enum ChatFormInputRichTokenKind {
	BADGE = 'badge',
	CODE_BLOCK = 'code_block',
	CODE_INLINE = 'code_inline',
	TEXT = 'text'
}
