import '../../src/app.css';
import PicoAnswerStyle from '$lib/components/app/chat/ChatMessages/PicoAnswerStyle.svelte';
import { IS_PICO_BUILD } from '$lib/constants';
import { PropsService } from '$lib/services/props.service';
import { serverStore, settingsStore } from '$lib/stores';
import type { ApiLlamaCppServerProps } from '$lib/types';
import {
	instructionScope,
	proposedInstructions,
	readPersonalInstructions,
	writePersonalInstructions
} from '$lib/utils/pico-instructions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';

const prior = settingsStore.config;
const alpha = 'style-first';
const beta = 'style-other';
const scope = instructionScope(alpha)!;
const second = instructionScope(beta)!;
const editor = () => page.getByRole('textbox', { name: 'Suggested instruction' });
const save = () => page.getByRole('button', { name: 'Save for new chats' });

function openStyle() {
	const onclose = vi.fn();

	render(PicoAnswerStyle, { onclose });

	return onclose;
}
describe.runIf(IS_PICO_BUILD)('Reviewing an answer style', () => {
	beforeEach(async () => {
		await page.viewport(920, 880);
		settingsStore.config = { ...prior, apiKey: alpha, systemMessage: 'Legacy device instructions' };
		serverStore.props = {
			default_system_prompt: 'Include assumptions.',
			server_name: 'Cafe'
		} as unknown as ApiLlamaCppServerProps;
		vi.spyOn(PropsService, 'fetch').mockResolvedValue(serverStore.props);
		writePersonalInstructions(second, 'Stay brief.');
	});
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		writePersonalInstructions(scope, undefined);
		writePersonalInstructions(second, undefined);
		settingsStore.config = prior;
		serverStore.clear();
	});
	it('shows an editable pattern and adds it to a visible copy of the inherited default', async () => {
		const close = openStyle();

		await expect.element(page.getByText('Include assumptions.', { exact: true })).toBeVisible();
		await expect.element(page.getByText('Legacy device instructions')).not.toBeInTheDocument();
		await editor().fill('List any risks.');
		expect(readPersonalInstructions(scope)).toBeUndefined();
		await save().click();
		expect(close).toHaveBeenCalled();
		expect(readPersonalInstructions(scope)).toBe('Include assumptions.\nList any risks.');
		expect(readPersonalInstructions(second)).toBe('Stay brief.');
		expect(settingsStore.config.systemMessage).toBe('Legacy device instructions');
	});
	it('keeps duplicates and whitespace out and requires an explicit replacement', async () => {
		writePersonalInstructions(scope, 'Ask first.\nBe brief.');
		openStyle();
		await editor().fill('   ');
		await expect.element(save()).toBeDisabled();
		await editor().fill(' BE   BRIEF. ');
		await expect.element(save()).toBeDisabled();
		await editor().fill('Ask for dates.');
		await page.getByRole('checkbox').click();
		await page.getByRole('button', { name: 'Replace instructions' }).click();
		expect(readPersonalInstructions(scope)).toBe('Ask for dates.');
	});
	it('leaves an explicitly empty preference intact on cancel', async () => {
		writePersonalInstructions(scope, '');
		const close = openStyle();

		await expect.element(page.getByText('Include assumptions.')).not.toBeInTheDocument();
		await page.getByRole('button', { name: 'Cancel' }).click();
		expect(close).toHaveBeenCalled();
		expect(readPersonalInstructions(scope)).toBe('');
		expect(proposedInstructions('', '  Be specific. ', false)).toBe('Be specific.');
	});
	it('compares an explicit replacement exactly, including case and spacing', () => {
		expect(proposedInstructions('Use UserID', 'Use userId', true)).toBe('Use userId');
		expect(proposedInstructions('Use "a b"', 'Use "a  b"', true)).toBe('Use "a  b"');
		expect(proposedInstructions('A', 'A', true)).toBeUndefined();
	});
	it('checks live defaults twice and declines to copy an outdated value', async () => {
		vi.mocked(PropsService.fetch)
			.mockResolvedValueOnce({
				...serverStore.props!,
				default_system_prompt: 'Current server default.'
			})
			.mockResolvedValueOnce({ ...serverStore.props!, default_system_prompt: 'New admin edit.' });
		const close = openStyle();

		await expect.element(page.getByText('Current server default.')).toBeVisible();
		await save().click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Your settings changed');
		expect(close).not.toHaveBeenCalled();
		expect(readPersonalInstructions(scope)).toBeUndefined();
	});
	it('never saves a stale default when the server cannot be reached', async () => {
		vi.mocked(PropsService.fetch).mockRejectedValue(new Error('offline'));
		openStyle();
		await expect.element(page.getByRole('alert')).toHaveTextContent('couldn’t check');
		await expect.element(save()).toBeDisabled();
	});
	it('does not overwrite edits from another tab', async () => {
		openStyle();
		await editor().fill('List risks.');
		writePersonalInstructions(scope, 'Newer change.');
		await save().click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Your settings changed');
		expect(readPersonalInstructions(scope)).toBe('Newer change.');
	});
	it('withdraws the editor on an account change', async () => {
		const close = openStyle();

		await editor().fill('Do not copy.');
		settingsStore.config.apiKey = beta;
		await expect.poll(() => close.mock.calls.length).toBeGreaterThan(0);
		await expect.element(editor()).not.toBeInTheDocument();
		expect(readPersonalInstructions(second)).toBe('Stay brief.');
	});
	it('reports storage failure instead of claiming success', async () => {
		const close = openStyle();

		await editor().fill('Suggest a date.');
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('blocked');
		});
		await save().click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('couldn’t save');
		expect(close).not.toHaveBeenCalled();
	});
});
