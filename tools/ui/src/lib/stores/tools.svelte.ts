/**
 * toolsStore - Tool registry and enablement
 *
 * Owns the server tool listing (with working-directory resolution), built-in
 * browser tools, MCP tools and per-tool enablement, exposed as a unified
 * tool set for the LLM and the tools UI. Consumed by the agentic loop and
 * the chat flows.
 * Pico Server's own tools are listed too; they reach the model through one Responses `mcp` entry, never as function tools.
 */

import { browser } from '$app/environment';
import {
	buildBrowserInfoToolDefinition,
	buildGetDatetimeToolDefinition,
	buildReadMediaToolDefinition,
	DISABLED_TOOL_CATEGORIES_LOCALSTORAGE_KEY,
	DISABLED_TOOL_KEYS_LOCALSTORAGE_KEY,
	HOME_TILDE,
	PICO_MCP,
	PICO_STORED_CHAT_TOOLS,
	TOOL_GROUP_LABELS,
	TOOL_SERVER_LABELS
} from '$lib/constants';
import {
	BuiltInTool,
	GlobSearchType,
	HealthCheckStatus,
	JsonSchemaType,
	ToolCallType,
	ToolSource
} from '$lib/enums';
import { DatabaseService } from '$lib/services/database.service';
import type { ServerChatStore } from '$lib/services/server-chat-store';
import { PicoToolWatch, ToolsService } from '$lib/services/tools.service';
// direct imports between stores, not via the barrel, to avoid circular deps
import { conversationsStore } from '$lib/stores/conversations/index.svelte';
import { mcpStore } from '$lib/stores/mcp/index.svelte';
import { modelsStore } from '$lib/stores/models/index.svelte';
import { permissionsStore } from '$lib/stores/permissions.svelte';
import { serverStore } from '$lib/stores/server.svelte';
import { settingsStore } from '$lib/stores/settings/index.svelte';
import type {
	OpenAIToolDefinition,
	PicoToolInfo,
	ResponsesMcpTool,
	ToolEntry,
	ToolGroup
} from '$lib/types';
import {
	ApiError,
	buildSandboxToolDefinition,
	isPicoMcpUrl,
	isPicoSchedulingTool,
	picoMcpUrl
} from '$lib/utils';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';

type PicoToolsListing =
	| { key: string; status: 'loading'; tools: PicoToolInfo[] | null }
	| { key: string; status: 'ready'; tools: PicoToolInfo[] }
	| { key: string; status: 'error'; tools: null };

class ToolsStore {
	// default disabled tool categories, seeded into newly created conversations;
	// the per-conversation policy lives on the conversation row
	private _disabledToolCategories = $state(new SvelteSet<ToolSource>());
	private _disabledTools = $state(new SvelteSet<string>());
	private _error = $state<string | null>(null);
	private _loading = $state(false);
	private _picoListing = $state.raw<PicoToolsListing | null>(null);
	private _picoToolsRequest: {
		key: string;
		promise: Promise<boolean>;
		watch?: PicoToolWatch;
	} | null = null;
	private _picoWatch?: { key: string; users: number; dirty: boolean; session: PicoToolWatch };
	private _serverHome = $state<string | null | undefined>(undefined);
	private _serverTools = $state<OpenAIToolDefinition[]>([]);
	private _storedChatTools = $state.raw<{
		store: ServerChatStore;
		tools: SvelteMap<string, PicoToolInfo[]>;
		requests: Map<string, Promise<void>>;
	} | null>(null);
	private _toolsEndpointUnreachable = $state(false);
	// server tools that resolve their paths against the working directory,
	// as declared by the server in its `/tools` listing
	private cwdAwareTools = $state(new SvelteSet<string>());

	get allToolDefinitions(): OpenAIToolDefinition[] {
		return this.allTools.map((t) => t.definition);
	}

	/** Canonical flat list of tool entries with source metadata and stable keys, deduped by key */
	get allTools(): ToolEntry[] {
		return this.getToolsFor(conversationsStore.activeConversation?.id);
	}

	get browserTools(): OpenAIToolDefinition[] {
		const tools: OpenAIToolDefinition[] = [buildGetDatetimeToolDefinition()];

		if (settingsStore.config.jsSandboxEnabled) {
			tools.push(buildSandboxToolDefinition(!!settingsStore.config.symbolicMathEnabled));
		}

		const readMedia = this.readMediaTool();

		if (readMedia) tools.push(readMedia);

		// provide browser's get_info tool if server doesn't provide one
		if (!this.hasServerTool(BuiltInTool.SERVER_GET_INFO)) {
			tools.push(buildBrowserInfoToolDefinition());
		}

		return tools;
	}

	private get currentPicoListing(): PicoToolsListing | null {
		return serverStore.isPicoServer && this._picoListing?.key === this.picoToolsCaller()
			? this._picoListing
			: null;
	}

	get customTools(): OpenAIToolDefinition[] {
		const raw = settingsStore.config.customJson;

		if (!raw || typeof raw !== 'string') return [];

		try {
			const parsed = JSON.parse(raw);

			if (!Array.isArray(parsed)) return [];

			return parsed.filter(
				(t: unknown): t is OpenAIToolDefinition =>
					typeof t === 'object' &&
					t !== null &&
					'type' in t &&
					(t as OpenAIToolDefinition).type === 'function' &&
					'function' in t &&
					typeof (t as OpenAIToolDefinition).function?.name === 'string'
			);
		} catch {
			return [];
		}
	}

	get disabledToolCategories(): ReadonlySet<ToolSource> {
		return this._disabledToolCategories;
	}

	get disabledTools(): SvelteSet<string> {
		return this._disabledTools;
	}

	get error(): string | null {
		return this._error;
	}

	/** True when the Pico tool list is a `/mcp` listing for the current caller */
	get hasListedPicoTools(): boolean {
		return this.currentPicoListing?.tools != null;
	}

	get isToolsEndpointUnreachable(): boolean {
		return this._toolsEndpointUnreachable;
	}

	get loading(): boolean {
		return this._loading;
	}

	get mcpTools(): OpenAIToolDefinition[] {
		return this.mcpEntries().map((e) => e.definition);
	}

	get picoTools(): PicoToolInfo[] {
		return this.currentPicoListing?.tools ?? [];
	}

	get picoToolsError(): string | null {
		return this.currentPicoListing?.status === 'error' ? 'Could not refresh Pico tools.' : null;
	}

	get picoToolsLoading(): boolean {
		return this.currentPicoListing?.status === 'loading';
	}

	get serverHome(): string | null {
		return this._serverHome ?? null;
	}

	get serverTools(): OpenAIToolDefinition[] {
		return this._serverTools;
	}

	/** Tools grouped by category for tree display, derived from the canonical entries */
	get toolGroups(): ToolGroup[] {
		const groups: ToolGroup[] = [];
		const byKey = new SvelteMap<string, ToolGroup>();

		for (const entry of this.allTools) {
			const groupKey =
				entry.source === ToolSource.MCP ? `mcp:${entry.serverId ?? ''}` : entry.source;

			let group = byKey.get(groupKey);

			if (!group) {
				group = {
					key: groupKey,
					label: this.groupLabel(entry),
					serverId: entry.serverId,
					source: entry.source,
					tools: []
				};
				byKey.set(groupKey, group);
				groups.push(group);
			}

			group.tools.push(entry);
		}

		// Pico's own tools lead the list
		return groups.sort(
			(a, b) => Number(b.source === ToolSource.PICO) - Number(a.source === ToolSource.PICO)
		);
	}

	/** Enable all tools belonging to a specific MCP server */
	enableAllToolsForServer(serverId: string): void {
		const connection = mcpStore.getConnections().get(serverId);

		if (!connection) return;

		// the server-scoped group key disables every tool regardless of per-tool keys
		this._disabledTools.delete(this.getMcpServerToolsKey(serverId));

		for (const tool of connection.tools) {
			this._disabledTools.delete(this.toolKey(ToolSource.MCP, tool.name, serverId));
		}

		this.persistDisabledTools();
	}

	/** A send sharing a picker's connection must outlive the picker. */
	async fetchPicoTools(): Promise<boolean> {
		const release =
			this._picoWatch?.key === this.picoToolsCaller() ? this.watchPicoTools() : undefined;

		try {
			return await this.refreshPicoTools();
		} finally {
			release?.();
		}
	}

	async fetchServerTools(): Promise<void> {
		if (this._loading) return;

		this._loading = true;
		this._error = null;
		this._toolsEndpointUnreachable = false;

		try {
			const toolInfos = await ToolsService.list();

			this._serverTools = toolInfos.map((info) => info.definition);
			this.cwdAwareTools = new SvelteSet(
				toolInfos.filter((info) => info.uses_cwd).map((info) => info.tool)
			);
		} catch (err) {
			this._error = err instanceof Error ? err.message : String(err);

			// 403 from /tools means the server was started without --tools
			if (err instanceof ApiError && err.status === 403) {
				this._toolsEndpointUnreachable = true;
				console.info('[ToolsStore] Server tools are disabled on the server');
			} else {
				console.error('[ToolsStore] Failed to fetch server tools:', err);
			}
		} finally {
			this._loading = false;
		}
	}

	/** Refresh the tools the server will accept for this chat. Concurrent reads for that chat share one request. */
	async fetchStoredChatTools(conversationId?: string, refresh = false): Promise<void> {
		const store = DatabaseService.serverStore;

		if (!serverStore.isPicoServer || !store?.usesApiKey(this.picoToolsCaller())) {
			this._storedChatTools = null;

			return;
		}

		if (!conversationId) return;

		if (this._storedChatTools?.store !== store) {
			this._storedChatTools = { requests: new Map(), store, tools: new SvelteMap() };
		}

		const catalog = this._storedChatTools;
		const pending = catalog.requests.get(conversationId);

		if (pending && !refresh) return pending;

		const request: Promise<void> = store
			.listStoredChatTools(conversationId)
			.then((tools) => tools.filter((tool) => PICO_STORED_CHAT_TOOLS.has(tool.name)))
			// Older servers omit this route. A failed discovery withdraws any prior grants for the chat.
			.catch(() => [])
			.then((tools) => {
				// A send waiting for a superseded read must also wait for the replacement.
				const latest = catalog.requests.get(conversationId);

				if (latest !== request) return latest;

				if (tools.length > 0) catalog.tools.set(conversationId, tools);
				else catalog.tools.delete(conversationId);

				catalog.requests.delete(conversationId);
			});

		catalog.requests.set(conversationId, request);

		return request;
	}

	/** The first enabled client entry for each wire name, in server, browser, MCP, custom order. */
	getEnabledToolEntries(
		disabledTools: ReadonlySet<string> = this._disabledTools,
		disabledCategories: ReadonlySet<ToolSource> = this._disabledToolCategories
	): Map<string, ToolEntry> {
		const entries = new SvelteMap<string, ToolEntry>();

		for (const entry of this.getToolsFor()) {
			const name = entry.definition.function.name;

			if (
				entry.source !== ToolSource.PICO &&
				!entries.has(name) &&
				this.isEntryEnabled(entry, disabledTools, disabledCategories)
			) {
				entries.set(name, entry);
			}
		}

		return entries;
	}

	getEnabledToolsForLLM(
		disabledTools: ReadonlySet<string> = this._disabledTools,
		disabledCategories: ReadonlySet<ToolSource> = this._disabledToolCategories
	): OpenAIToolDefinition[] {
		return Array.from(
			this.getEnabledToolEntries(disabledTools, disabledCategories).values(),
			(entry) => entry.definition
		);
	}

	/** Get the display label for the server that owns a tool entry */
	getEntryServerLabel(entry: ToolEntry): string {
		if (entry.serverName) return entry.serverName;

		if (entry.source === ToolSource.PICO) return TOOL_SERVER_LABELS[ToolSource.PICO];

		if (entry.source === ToolSource.SERVER) return TOOL_SERVER_LABELS[ToolSource.SERVER];

		if (entry.source === ToolSource.CUSTOM) return TOOL_SERVER_LABELS[ToolSource.CUSTOM];

		if (entry.source === ToolSource.BROWSER) return TOOL_SERVER_LABELS[ToolSource.BROWSER];

		return '';
	}

	/** Server-scoped tool key: disabling it disables all of that server's tools. */
	getMcpServerToolsKey(serverId: string): string {
		return `mcp:${serverId}`;
	}

	/** Permission key for a tool name, identical to the selection key */
	getPermissionKey(toolName: string): string | null {
		return this.findEntryByName(toolName)?.key ?? null;
	}

	/**
	 * Pico's Responses `mcp` entry under a tool policy, or null when the server is not Pico.
	 * Pico offers its tools to any request that does not name them, so the entry goes out even when no tool is on.
	 * Approval-free tools and the user's "Always allow" picks never ask.
	 */
	getPicoMcpTool(
		disabledTools: ReadonlySet<string> = this._disabledTools,
		disabledCategories: ReadonlySet<ToolSource> = this._disabledToolCategories,
		conversationId?: string
	): ResponsesMcpTool | null {
		if (!serverStore.isPicoServer) return null;

		const allowed = this.getToolsFor(conversationId).filter(
			(entry) =>
				entry.source === ToolSource.PICO &&
				entry.pico?.modelVisible !== false &&
				this.isEntryEnabled(entry, disabledTools, disabledCategories)
		);
		const never = allowed
			.filter(
				(entry) =>
					!entry.pico?.alwaysAsks &&
					!isPicoSchedulingTool(entry.definition.function.name) &&
					(entry.pico?.approvalRequired === false || permissionsStore.hasTool(entry.key))
			)
			.map((entry) => entry.definition.function.name);
		const tool: ResponsesMcpTool = {
			allowed_tools: allowed.map((entry) => entry.definition.function.name),
			server_label: PICO_MCP.SERVER_LABEL,
			server_url: picoMcpUrl(),
			type: 'mcp'
		};

		if (never.length > 0) tool.require_approval = { never: { tool_names: never } };

		return tool;
	}

	/** Pico's listing entry for a tool name, null for any other tool */
	getPicoTool(
		toolName: string,
		conversationId = conversationsStore.activeConversation?.id
	): PicoToolInfo | null {
		return this.picoToolsFor(conversationId).find((tool) => tool.name === toolName) ?? null;
	}

	/** Selection and permission key of a Pico tool */
	getPicoToolKey(toolName: string): string {
		return this.toolKey(ToolSource.PICO, toolName);
	}

	/** Get the display label for the server that owns a given tool */
	getToolServerLabel(toolName: string): string {
		const entry = this.findEntryByName(toolName);

		return entry ? this.getEntryServerLabel(entry) : '';
	}

	getToolsFor(conversationId?: string): ToolEntry[] {
		const entries: ToolEntry[] = [];
		const seen = new SvelteSet<string>();
		const push = (entry: ToolEntry) => {
			if (seen.has(entry.key)) return;

			seen.add(entry.key);
			entries.push(entry);
		};

		for (const def of this._serverTools) {
			const name = def.function.name;

			push({
				definition: def,
				key: this.toolKey(ToolSource.SERVER, name),
				source: ToolSource.SERVER
			});
		}

		for (const def of this.browserTools) {
			const name = def.function.name;

			push({
				definition: def,
				key: this.toolKey(ToolSource.BROWSER, name),
				source: ToolSource.BROWSER
			});
		}

		for (const { definition, serverId, serverName } of this.mcpEntries()) {
			const name = definition.function.name;

			push({
				definition,
				key: this.toolKey(ToolSource.MCP, name, serverId),
				serverId,
				serverName,
				source: ToolSource.MCP
			});
		}

		for (const def of this.customTools) {
			const name = def.function.name;

			push({
				definition: def,
				key: this.toolKey(ToolSource.CUSTOM, name),
				source: ToolSource.CUSTOM
			});
		}

		// Keep mounted apps alive during a refresh, but only offer tools from a completed listing.
		const listing = this.currentPicoListing;

		for (const tool of listing?.status === 'ready' ? this.picoToolsFor(conversationId) : []) {
			push({
				definition: this.mcpDefinition(tool.name, tool.description, tool.inputSchema),
				key: this.toolKey(ToolSource.PICO, tool.name),
				pico: tool,
				source: ToolSource.PICO
			});
		}

		return entries;
	}

	/** Determine the source of a tool by its name */
	getToolSource(toolName: string): ToolSource | null {
		return this.findEntryByName(toolName)?.source ?? null;
	}

	/**
	 * Check if a working directory is worth setting: at least one server tool
	 * that reads it is both served and left enabled by the given policy
	 * (defaults to the global defaults).
	 */
	hasEnabledCwdTools(
		disabledTools: ReadonlySet<string> = this._disabledTools,
		disabledCategories: ReadonlySet<ToolSource> = this._disabledToolCategories
	): boolean {
		if (disabledCategories.has(ToolSource.SERVER)) return false;

		return this._serverTools.some((def) => {
			const name = def.function.name;

			return (
				this.cwdAwareTools.has(name) && !disabledTools.has(this.toolKey(ToolSource.SERVER, name))
			);
		});
	}

	/**
	 * Load persisted disabled tools and fetch the builtin tool list.
	 * Called by initStores() after migrations have run.
	 */
	initialize(): void {
		// browser-only init: skip on SSR to avoid localStorage/fetch side effects
		if (!browser) return;

		try {
			const stored = localStorage.getItem(DISABLED_TOOL_KEYS_LOCALSTORAGE_KEY);

			if (stored) {
				const parsed = JSON.parse(stored);

				if (Array.isArray(parsed)) {
					for (const key of parsed) {
						if (typeof key === 'string') this._disabledTools.add(key);
					}
				}
			}
		} catch (err) {
			console.error('[ToolsStore] Failed to load disabled tools from localStorage:', err);
		}

		try {
			const stored = localStorage.getItem(DISABLED_TOOL_CATEGORIES_LOCALSTORAGE_KEY);

			if (stored) {
				const parsed = JSON.parse(stored);

				if (Array.isArray(parsed)) {
					for (const key of parsed) {
						if (Object.values(ToolSource).includes(key)) {
							this._disabledToolCategories.add(key as ToolSource);
						}
					}
				}
			}
		} catch (err) {
			console.error('[ToolsStore] Failed to load disabled tool categories from localStorage:', err);
		}

		conversationsStore.onConversationsDeleted((ids) => {
			for (const id of ids) {
				this._storedChatTools?.requests.delete(id);
				this._storedChatTools?.tools.delete(id);
			}
		});
		this.fetchServerTools();
	}

	isCategoryEnabled(source: ToolSource): boolean {
		return !this._disabledToolCategories.has(source);
	}

	isEntryEnabled(
		entry: ToolEntry,
		disabledTools: ReadonlySet<string>,
		disabledCategories: ReadonlySet<ToolSource>
	): boolean {
		if (disabledCategories.has(entry.source)) return false;

		if (disabledTools.has(entry.key)) return false;

		if (entry.source === ToolSource.MCP && entry.serverId) {
			return !disabledTools.has(this.getMcpServerToolsKey(entry.serverId));
		}

		return true;
	}

	isToolEnabled(key: string): boolean {
		return !this._disabledTools.has(key);
	}

	picoToolsFor(conversationId?: string): PicoToolInfo[] {
		const generic = this.picoTools;
		const catalog = this._storedChatTools;

		if (
			!this.hasListedPicoTools ||
			!conversationId ||
			!catalog ||
			catalog.store !== DatabaseService.serverStore ||
			!catalog.store.usesApiKey(this.picoToolsCaller())
		)
			return generic;

		return [...generic, ...(catalog.tools.get(conversationId) ?? [])];
	}

	/**
	 * Absolute home directory on the server, resolved once per session via
	 * file_glob_search's `base` field (the server expands `~`). Anchors the
	 * directory picker's search scope and the `~` abbreviation of cwd
	 * displays. Returns null when tools are unavailable.
	 */
	async resolveServerHome(): Promise<string | null> {
		if (this._serverHome !== undefined) return this._serverHome;

		try {
			const res = await ToolsService.executeToolRaw(BuiltInTool.SERVER_FILE_GLOB_SEARCH, {
				limit: 1,
				max_depth: 1,
				path: HOME_TILDE,
				type: GlobSearchType.DIR
			});

			this._serverHome = typeof res.base === 'string' ? res.base : null;
		} catch {
			// searches still work via a literal `~`, only `~` abbreviation degrades
			this._serverHome = null;
		}

		return this._serverHome;
	}

	setCategoryEnabled(source: ToolSource, enabled: boolean): void {
		if (enabled) {
			this._disabledToolCategories.delete(source);
		} else {
			this._disabledToolCategories.add(source);
		}

		this.persistDisabledToolCategories();
	}

	setToolEnabled(key: string, enabled: boolean): void {
		if (enabled) {
			this._disabledTools.delete(key);
		} else {
			this._disabledTools.add(key);
		}

		this.persistDisabledTools();
	}

	toggleCategory(source: ToolSource): void {
		this.setCategoryEnabled(source, !this.isCategoryEnabled(source));
	}

	toggleTool(key: string): void {
		this.setToolEnabled(key, !this.isToolEnabled(key));
	}

	/** Share one notification stream across open pickers and their pending readers. */
	watchPicoTools(): () => void {
		const key = this.picoToolsCaller();

		if (this._picoWatch?.key !== key) {
			this._picoWatch?.session.close();
			const session = new PicoToolWatch(() => {
				const active = this._picoWatch;

				if (
					active?.session !== session ||
					this.picoToolsCaller() !== key ||
					!serverStore.isPicoServer
				)
					return;

				active.dirty = true;
				void this.refreshPicoTools(true);
				void this.fetchStoredChatTools(conversationsStore.activeConversation?.id, true);
			});

			this._picoWatch = { dirty: false, key, session, users: 0 };

			// Let an in-flight send finish its one-off lookup before starting the listener.
			if (this._picoToolsRequest?.key === key) {
				void this._picoToolsRequest.promise.then(() => {
					if (!session.closed && this.picoToolsCaller() === key) void this.refreshPicoTools(true);
				});
			} else {
				void this.refreshPicoTools();
			}
		}

		const watch = this._picoWatch;

		watch.users++;

		return () => {
			if (--watch.users || this._picoWatch !== watch) return;

			this._picoWatch = undefined;

			if (this._picoToolsRequest?.watch === watch.session) {
				this._picoToolsRequest = null;

				if (this._picoListing?.status === 'loading') this._picoListing = null;
			}

			watch.session.close();
		};
	}

	/** First registered entry matching a name for permission settings and display labels. */
	private findEntryByName(toolName: string): ToolEntry | null {
		for (const entry of this.allTools) {
			if (entry.definition.function.name === toolName) return entry;
		}

		return null;
	}

	/** Get MCP tools from health check data, used when live connections aren't established yet */
	private getMcpToolsFromHealthChecks(): {
		serverId: string;
		serverName: string;
		tools: { name: string; description?: string }[];
	}[] {
		const result: ReturnType<ToolsStore['getMcpToolsFromHealthChecks']> = [];

		for (const server of mcpStore.getServers()) {
			if (!server.enabled || this.isRunByPico(server.id)) continue;

			const health = mcpStore.getHealthCheckState(server.id);

			if (health.status === HealthCheckStatus.SUCCESS && health.tools.length > 0) {
				result.push({
					serverId: server.id,
					serverName: mcpStore.getServerLabel(server),
					tools: health.tools
				});
			}
		}

		return result;
	}

	private groupLabel(entry: ToolEntry): string {
		switch (entry.source) {
			case ToolSource.MCP:
				return entry.serverName ?? '';
			case ToolSource.CUSTOM:
				return TOOL_GROUP_LABELS[ToolSource.CUSTOM];
			case ToolSource.BROWSER:
				return TOOL_GROUP_LABELS[ToolSource.BROWSER];
			case ToolSource.PICO:
				return TOOL_GROUP_LABELS[ToolSource.PICO];
			default:
				return TOOL_GROUP_LABELS[ToolSource.SERVER];
		}
	}

	private hasServerTool(name: BuiltInTool): boolean {
		return this._serverTools.some((def) => def.function.name === name);
	}

	private inferTypeFromDefault(value: unknown): string | undefined {
		if (typeof value === 'string') return 'string';

		if (typeof value === 'boolean') return 'boolean';

		if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';

		if (Array.isArray(value)) return 'array';

		if (value !== null && typeof value === 'object') return 'object';

		return undefined;
	}

	/** A connection to Pico Server's own `/mcp`: Pico runs those tools, so they never become function tools. */
	private isRunByPico(serverId: string): boolean {
		if (!serverStore.isPicoServer) return false;

		const server = mcpStore.getServers().find((s) => s.id === serverId);

		return server ? isPicoMcpUrl(server.url) : false;
	}

	private mcpDefinition(
		name: string,
		description: string | undefined,
		schema?: Record<string, unknown>
	): OpenAIToolDefinition {
		return {
			function: {
				description,
				name,
				parameters: schema ?? { properties: {}, required: [], type: JsonSchemaType.OBJECT }
			},
			type: ToolCallType.FUNCTION
		};
	}

	/** Normalize MCP tools from live connections when available, fall back to health check data */
	private mcpEntries(): {
		serverId: string;
		serverName: string;
		definition: OpenAIToolDefinition;
	}[] {
		const out: { serverId: string; serverName: string; definition: OpenAIToolDefinition }[] = [];
		const connections = mcpStore.getConnections();

		if (connections.size > 0) {
			for (const [serverId, connection] of connections) {
				if (this.isRunByPico(serverId)) continue;

				const serverName = mcpStore.getServerDisplayName(serverId);

				for (const tool of connection.tools) {
					const rawSchema = (tool.inputSchema as Record<string, unknown>) ?? {
						properties: {},
						required: [],
						type: JsonSchemaType.OBJECT
					};

					out.push({
						definition: {
							function: {
								description: tool.description,
								name: tool.name,
								parameters: this.normalizeJsonSchema(rawSchema)
							},
							type: ToolCallType.FUNCTION
						},
						serverId,
						serverName
					});
				}
			}
		} else {
			for (const { serverId, serverName, tools } of this.getMcpToolsFromHealthChecks()) {
				for (const tool of tools) {
					out.push({
						definition: this.mcpDefinition(tool.name, tool.description),
						serverId,
						serverName
					});
				}
			}
		}

		return out;
	}

	/**
	 * Recursively normalize a JSON Schema object: infers `type` from `default`
	 * for properties / items that omit it, and descends into nested `properties`
	 * and `items`. Returns a new object -- does not mutate the input.
	 */
	private normalizeJsonSchema(schema: Record<string, unknown>): Record<string, unknown> {
		if (!schema || typeof schema !== 'object') return schema;

		const normalized: Record<string, unknown> = { ...schema };

		if (normalized.properties && typeof normalized.properties === 'object') {
			const props = normalized.properties as Record<string, Record<string, unknown>>;
			const normalizedProps: Record<string, Record<string, unknown>> = {};

			for (const [key, prop] of Object.entries(props)) {
				if (!prop || typeof prop !== 'object') {
					normalizedProps[key] = prop;

					continue;
				}

				const normalizedProp: Record<string, unknown> = { ...prop };

				if (!normalizedProp.type && normalizedProp.default !== undefined) {
					const inferred = this.inferTypeFromDefault(normalizedProp.default);

					if (inferred) normalizedProp.type = inferred;
				}

				if (normalizedProp.properties) {
					Object.assign(
						normalizedProp,
						this.normalizeJsonSchema(normalizedProp as Record<string, unknown>)
					);
				}

				if (normalizedProp.items && typeof normalizedProp.items === 'object') {
					normalizedProp.items = this.normalizeJsonSchema(
						normalizedProp.items as Record<string, unknown>
					);
				}

				normalizedProps[key] = normalizedProp;
			}
			normalized.properties = normalizedProps;
		}

		return normalized;
	}

	private persistDisabledToolCategories(): void {
		try {
			localStorage.setItem(
				DISABLED_TOOL_CATEGORIES_LOCALSTORAGE_KEY,
				JSON.stringify([...this._disabledToolCategories])
			);
		} catch {
			// ignore storage errors
		}
	}

	private persistDisabledTools(): void {
		try {
			localStorage.setItem(
				DISABLED_TOOL_KEYS_LOCALSTORAGE_KEY,
				JSON.stringify([...this._disabledTools])
			);
		} catch {
			// ignore storage errors
		}
	}

	/** The caller Pico answers `/mcp` for: the API key sent with each request */
	private picoToolsCaller(): string {
		return String(settingsStore.config.apiKey ?? '').trim();
	}

	/**
	 * `read_media` runs in the browser on top of the server's `read_file`, so it
	 * exists only when that tool is served and the active model can perceive the
	 * bytes. The server cannot make this call - it does not know which model the
	 * conversation uses.
	 */
	private readMediaTool(): OpenAIToolDefinition | null {
		if (!this.hasServerTool(BuiltInTool.SERVER_READ_FILE)) return null;

		const model = modelsStore.selectedModelName ?? modelsStore.models[0]?.model ?? '';

		if (!model) return null;

		const vision = modelsStore.props.modelSupportsVision(model);
		const audio = modelsStore.props.modelSupportsAudio(model);

		if (!vision && !audio) return null;

		return buildReadMediaToolDefinition(vision, audio);
	}

	/** List the current caller's tools. Concurrent readers share the in-flight request. */
	private async refreshPicoTools(background = false): Promise<boolean> {
		if (!serverStore.isPicoServer) return false;

		const key = this.picoToolsCaller();
		const watch = this._picoWatch?.key === key ? this._picoWatch : undefined;

		if (this._picoToolsRequest?.key === key) return this._picoToolsRequest.promise;

		if (!background) {
			this._picoListing = { key, status: 'loading', tools: this.currentPicoListing?.tools ?? null };
		}

		const list = async (): Promise<boolean> => {
			try {
				let tools: PicoToolInfo[];

				// A notification during tools/list invalidates that snapshot. Coalesce changes into one more read.
				do {
					if (watch) watch.dirty = false;

					tools = await ToolsService.listPicoTools(watch?.session);

					if (this._picoToolsRequest?.promise !== promise || this.picoToolsCaller() !== key)
						return false;
				} while (watch?.dirty);

				this._picoListing = {
					key,
					status: 'ready',
					tools: tools.filter((tool) => !PICO_STORED_CHAT_TOOLS.has(tool.name))
				};

				return true;
			} catch (error) {
				if (this._picoToolsRequest?.promise !== promise || this.picoToolsCaller() !== key)
					return false;

				console.warn('[ToolsStore] Failed to list Pico tools:', error);
				this._picoListing = { key, status: 'error', tools: null };

				return false;
			} finally {
				if (this._picoToolsRequest?.promise === promise) this._picoToolsRequest = null;
			}
		};
		const promise = list();

		this._picoToolsRequest = { key, promise, watch: watch?.session };

		return promise;
	}

	private toolKey(source: ToolSource, name: string, serverId?: string): string {
		switch (source) {
			case ToolSource.MCP:
				// with a serverId this is a per-tool key; without one it hits the
				// server group key shape, which no MCP entry ever does
				return serverId ? `mcp-${serverId}:${name}` : this.getMcpServerToolsKey(name);
			case ToolSource.CUSTOM:
				return `custom:${name}`;
			case ToolSource.BROWSER:
				return `browser:${name}`;
			case ToolSource.PICO:
				return `pico:${name}`;
			default:
				return `server:${name}`;
		}
	}
}

export const toolsStore = new ToolsStore();
