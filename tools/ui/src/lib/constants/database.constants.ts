/**
 * Database-related constants (IndexedDB, Dexie).
 *
 * Centralized to ensure consistency across the app and simplify future
 * naming changes.
 */

import { STORAGE_APP_NAME } from './storage.constants';

/** IndexedDB database name */
export const DB_NAME = STORAGE_APP_NAME;

/** IndexedDB store / table names */
export const IDXDB_TABLES = {
	conversations: 'conversations',
	groups: 'groups',
	messages: 'messages'
} as const;

/** IndexedDB store schemas */
export const IDXDB_STORE_SCHEMAS = {
	conversations: 'id, lastModified, currNode, name',
	groups: 'id, updatedAt, name',
	messages: 'id, convId, type, role, timestamp, parent, children'
} as const;

/** Combined Dexie stores definition — keys are table names, values are schemas */
export const IDXDB_STORES = {
	[IDXDB_TABLES.conversations]: IDXDB_STORE_SCHEMAS.conversations,
	[IDXDB_TABLES.groups]: IDXDB_STORE_SCHEMAS.groups,
	[IDXDB_TABLES.messages]: IDXDB_STORE_SCHEMAS.messages
} as const;

/** Stores of schema version 1, before the groups table existed. */
export const IDXDB_STORES_V1 = {
	[IDXDB_TABLES.conversations]: IDXDB_STORE_SCHEMAS.conversations,
	[IDXDB_TABLES.messages]: IDXDB_STORE_SCHEMAS.messages
} as const;

/** Schema version new Dexie instances open the database at; bump with a new version block. */
export const IDXDB_VERSION = 2;

/** Per-chat settings Pico Server keeps in a conversation's `settings`, under their web UI names. */
export const CONVERSATION_SETTINGS_KEYS = [
	'cwd',
	'disabledToolCategories',
	'disabledTools',
	'searchDepth',
	'reasoningEffort',
	'thinkingEnabled'
] as const;

/**
 * Pico Server's change notices: how long a burst of them waits before one reload, the reconnect backoff (also used to try a failed reload again, up to RELOAD_RETRIES times), and how long the chats wait for the stream to open before they are read.
 */
export const CONVERSATION_EVENTS = {
	BACKOFF_MULTIPLIER: 2,
	INITIAL_RECONNECT_DELAY_MS: 1000,
	MAX_RECONNECT_DELAY_MS: 30_000,
	OPEN_WAIT_MS: 1000,
	RELOAD_DEBOUNCE_MS: 300,
	RELOAD_RETRIES: 3
} as const;
