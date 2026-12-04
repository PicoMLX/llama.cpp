// Settings > Tools must edit the active conversation policy, not the defaults for future chats.

import SettingsChatToolsTab from '$lib/components/app/settings/SettingsChat/SettingsChatToolsTab.svelte';
import { DatabaseService } from '$lib/services/database.service';
import { conversationsStore } from '$lib/stores/conversations/index.svelte';
import { permissionsStore } from '$lib/stores/permissions.svelte';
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

function setPicoTools(tools: PicoToolInfo[]) {
	(toolsStore as unknown as { _picoTools: PicoToolInfo[] })._picoTools = tools;
}

afterEach(() => {
	conversationsStore.clearActiveConversation();
	conversationsStore.conversations = [];
	setServerTools([]);
	setPicoTools([]);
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

	it('shows a Pico tool that Pico lists as always asking as always asking', async () => {
		const query = toolsStore.getPicoToolKey('mcp__filemaker__execute_filemaker_sql');

		setPicoTools([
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

			for (const trigger of screen.container.querySelectorAll<HTMLElement>(
				'[data-slot="collapsible-trigger"]'
			)) {
				trigger.click();
			}

			const alwaysAsks = screen.getByRole('checkbox', { name: 'Always asks' });

			await expect.element(alwaysAsks).toBeDisabled();
			await expect.element(alwaysAsks).not.toBeChecked();
		} finally {
			permissionsStore.revokeTool(query);
		}
	});

	it('shows the Pico tools that make or change a scheduled task as always asking', async () => {
		const schedule = toolsStore.getPicoToolKey('schedule_task');

		setPicoTools([
			{ approvalRequired: true, name: 'schedule_task', title: 'Schedule Task' },
			{ approvalRequired: true, name: 'reminders_create', title: 'Create Reminder' }
		]);
		permissionsStore.allowTool(schedule);
		permissionsStore.allowTool(toolsStore.getPicoToolKey('reminders_create'));

		try {
			const screen = render(SettingsChatToolsTab);

			for (const trigger of screen.container.querySelectorAll<HTMLElement>(
				'[data-slot="collapsible-trigger"]'
			)) {
				trigger.click();
			}

			const alwaysAsks = screen.getByRole('checkbox', { name: 'Always asks' });

			await expect.element(alwaysAsks).toBeDisabled();
			await expect.element(alwaysAsks).not.toBeChecked();
			// another Pico tool keeps the user's Always allow
			const reminderRow = screen.getByText('Create Reminder').element().closest('.rounded');

			expect(
				[...(reminderRow?.querySelectorAll('[role="checkbox"]') ?? [])]
					.at(-1)
					?.getAttribute('aria-checked')
			).toBe('true');
		} finally {
			permissionsStore.revokeTool(schedule);
			permissionsStore.revokeTool(toolsStore.getPicoToolKey('reminders_create'));
		}
	});
});
