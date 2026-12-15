// Settings > Tools must edit the active conversation policy, not the defaults for future chats.

import SettingsChatToolsTab from '$lib/components/app/settings/SettingsChat/SettingsChatToolsTab.svelte';
import { DatabaseService } from '$lib/services/database.service';
import { ToolsService } from '$lib/services/tools.service';
import { conversationsStore } from '$lib/stores/conversations/index.svelte';
import { permissionsStore } from '$lib/stores/permissions.svelte';
import { serverStore } from '$lib/stores/server.svelte';
import { toolsStore } from '$lib/stores/tools.svelte';
import type { DatabaseConversation, OpenAIToolDefinition, PicoToolInfo } from '$lib/types';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const TOOL_KEY = 'server:test_tool';
const TOOL: OpenAIToolDefinition = {
	function: { description: '', name: 'test_tool', parameters: {} },
	type: 'function'
};

function setServerTools(definitions: OpenAIToolDefinition[]) {
	(toolsStore as unknown as { _serverTools: OpenAIToolDefinition[] })._serverTools = definitions;
}

function listPicoTools(tools: PicoToolInfo[]) {
	vi.spyOn(serverStore, 'isPicoServer', 'get').mockReturnValue(true);
	vi.spyOn(ToolsService, 'listPicoTools').mockResolvedValue(tools);
}

afterEach(() => {
	conversationsStore.clearActiveConversation();
	conversationsStore.conversations = [];
	setServerTools([]);
	toolsStore.setToolEnabled(TOOL_KEY, true);
	vi.restoreAllMocks();
});

describe('SettingsChatToolsTab', () => {
	it('keeps a tool change in the active conversation', async () => {
		vi.spyOn(DatabaseService, 'updateConversation').mockResolvedValue(undefined);
		const conversation: DatabaseConversation = {
			currNode: null,
			id: 'conversation-1',
			lastModified: 0,
			name: 'Conversation'
		};

		conversationsStore.activeConversation = conversation;
		conversationsStore.conversations = [conversation];
		setServerTools([TOOL]);
		const screen = render(SettingsChatToolsTab);
		const trigger = screen.container.querySelector<HTMLElement>(
			'[data-slot="collapsible-trigger"]'
		);

		if (!trigger) throw new Error('tool group trigger not found');

		await trigger.click();
		await tick();

		const checkboxes = screen.container.querySelectorAll<HTMLElement>('[role="checkbox"]');

		await checkboxes[1].click();
		await tick();

		expect(conversationsStore.activeConversation?.disabledTools).toEqual([TOOL_KEY]);
		expect(toolsStore.isToolEnabled(TOOL_KEY)).toBe(true);
	});

	it('shows the browser clock as always allowed and keeps its Enabled switch editable', async () => {
		const screen = render(SettingsChatToolsTab);

		await screen.getByRole('button', { name: /Browser/ }).click();

		const permission = screen.getByRole('checkbox', { name: 'Never asks' });

		await expect.element(permission).toBeChecked();
		await expect.element(permission).toBeDisabled();

		const row = screen.getByText('Current time').element().closest('.rounded');
		const enabled = row?.querySelector<HTMLElement>('[role="checkbox"]');

		if (!enabled) throw new Error('Missing clock enablement control');

		enabled.click();
		try {
			expect(toolsStore.isToolEnabled('browser:get_datetime')).toBe(false);
			await expect.element(permission).toBeChecked();
		} finally {
			toolsStore.setToolEnabled('browser:get_datetime', true);
		}
	});

	it('shows a Pico tool that Pico lists as always asking as always asking', async () => {
		const query = toolsStore.getPicoToolKey('mcp__filemaker__execute_filemaker_sql');

		listPicoTools([
			{
				alwaysAsks: true,
				approvalRequired: true,
				name: 'mcp__filemaker__execute_filemaker_sql',
				title: 'Execute FileMaker SQL'
			}
		]);
		permissionsStore.allowTool(query);

		try {
			const screen = render(SettingsChatToolsTab);

			await screen.getByText('Pico', { exact: true }).click();

			const alwaysAsks = screen.getByRole('checkbox', { name: 'Always asks' });

			await expect.element(alwaysAsks).toBeDisabled();
			await expect.element(alwaysAsks).not.toBeChecked();
		} finally {
			permissionsStore.revokeTool(query);
		}
	});

	it('shows a saved Always allow choice for an ordinary Pico tool', async () => {
		const key = toolsStore.getPicoToolKey('reminders_create');

		listPicoTools([{ approvalRequired: true, name: 'reminders_create', title: 'Create Reminder' }]);
		permissionsStore.allowTool(key);

		try {
			const screen = render(SettingsChatToolsTab);

			await screen.getByText('Pico', { exact: true }).click();
			const row = screen
				.getByText('Create Reminder', { exact: true })
				.element()
				.closest('.rounded');

			expect(row?.querySelectorAll('[role="checkbox"]')[1]?.getAttribute('aria-checked')).toBe(
				'true'
			);
		} finally {
			permissionsStore.revokeTool(key);
		}
	});
});
