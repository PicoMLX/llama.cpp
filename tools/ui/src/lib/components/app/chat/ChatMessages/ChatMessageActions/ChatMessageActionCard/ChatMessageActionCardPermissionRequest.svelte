<script lang="ts">
	import { ChevronDown, ShieldQuestion } from '@lucide/svelte';
	import { ChatMessageActionCard, ChatMessageActionCardScheduledTask } from '$lib/components/app';
	import { Button, buttonVariants } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { TOOL_SERVER_LABELS } from '$lib/constants';
	import { ToolPermissionDecision, ToolSource } from '$lib/enums';
	import { conversationsStore } from '$lib/stores/conversations/index.svelte';
	import { getToolUi, isPicoSchedulingTool, parseScheduledTaskArguments } from '$lib/utils';

	interface Props {
		toolName: string;
		serverLabel: string;
		source?: ToolSource;
		/** Shown instead of the tool name, e.g. a Pico tool's title */
		label?: string;
		/** What the call will do, e.g. its arguments */
		details?: string;
		/** Asked every time, so no "Always allow" choice */
		alwaysAsk?: boolean;
		onDecision: (decision: ToolPermissionDecision) => void;
	}

	let {
		alwaysAsk = false,
		details,
		label,
		onDecision,
		serverLabel,
		source,
		toolName
	}: Props = $props();

	const providerName = $derived(
		serverLabel ||
			(source === ToolSource.SERVER || source === ToolSource.CUSTOM
				? TOOL_SERVER_LABELS[source]
				: 'MCP Tools')
	);
	const scheduledTaskArgs = $derived(
		source === ToolSource.PICO && isPicoSchedulingTool(toolName)
			? parseScheduledTaskArguments(details)
			: null
	);

	// Match PicoCore's lenient boolean decoding for the preview only. Keep the
	// original arguments intact for the approval request.
	function relayRunFlag(value: unknown): boolean | null {
		const flag = typeof value === 'string' ? value.trim().toLowerCase() : value;

		if (flag === true || flag === 'true' || flag === 1) return true;

		if (flag === undefined || flag === false || flag === 'false' || flag === 0) return false;

		return null;
	}

	const relay = $derived.by(() => {
		if (source !== ToolSource.PICO || toolName !== 'send_to_chat' || !details) return null;

		try {
			const input = JSON.parse(details);
			const run = relayRunFlag(input.run);

			if (typeof input.chat_id !== 'string' || typeof input.message !== 'string' || run === null)
				return null;

			const chat = conversationsStore.conversations.find((c) => c.id === input.chat_id);

			return {
				id: input.chat_id,
				message: input.message,
				run,
				title: chat?.name
			};
		} catch {
			return null;
		}
	});
	const destination = $derived.by(() => {
		if (source !== ToolSource.PICO) return null;

		if (toolName === 'reminders_create') return 'Apple Reminders';

		if (toolName === 'calendar_create') return 'Calendar';

		return null;
	});
	const args = $derived.by(() => {
		if (!details || details === '{}') return { formatted: '', title: '' };

		try {
			const parsed: unknown = JSON.parse(details);

			if (
				destination &&
				parsed &&
				typeof parsed === 'object' &&
				'title' in parsed &&
				typeof parsed.title === 'string' &&
				parsed.title.trim()
			) {
				const { title, ...otherArgs } = parsed;

				return {
					formatted: Object.keys(otherArgs).length ? JSON.stringify(otherArgs, null, 2) : '',
					title: title.trim()
				};
			}

			return { formatted: JSON.stringify(parsed, null, 2), title: '' };
		} catch {
			return { formatted: details, title: '' };
		}
	});
	const question = $derived.by(() => {
		if (destination) {
			const item = args.title
				? `“${args.title}”`
				: destination === 'Calendar'
					? 'an event'
					: 'a reminder';

			return `Add ${item} to ${destination}?`;
		}

		const builtIn = getToolUi(toolName);

		if (builtIn && builtIn.source === source) return `${builtIn.label}?`;

		const name =
			label && label !== toolName
				? label
				: toolName.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');

		return `Run “${name}”?`;
	});
</script>

<ChatMessageActionCard icon={ShieldQuestion}>
	{#snippet message()}
		{#if relay}
			<span class="font-medium"
				>Send to “{relay.title || relay.id}”{relay.run ? ' and request a reply' : ''}?</span
			>

			{#if relay.title}<span class="block text-xs text-muted-foreground">{relay.id}</span>{/if}

			<p class="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words">{relay.message}</p>
		{:else if scheduledTaskArgs}
			<ChatMessageActionCardScheduledTask args={scheduledTaskArgs} {toolName} />
		{:else}
			<span class="font-medium">{question}</span>

			{#if serverLabel}
				<span class="mt-0.5 block text-xs text-muted-foreground">From {serverLabel}</span>
			{/if}

			{#if args.formatted}
				<pre
					class="mt-1 max-h-40 overflow-auto text-xs whitespace-pre-wrap text-muted-foreground">{args.formatted}</pre>
			{/if}
		{/if}
	{/snippet}

	{#snippet actions()}
		<Button onclick={() => onDecision(ToolPermissionDecision.ONCE)} size="sm">
			{alwaysAsk ? 'Allow' : 'Allow once'}
		</Button>

		<Button onclick={() => onDecision(ToolPermissionDecision.DENY)} size="sm" variant="outline">
			Deny
		</Button>

		{#if !alwaysAsk}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger class={buttonVariants({ size: 'sm', variant: 'ghost' })}>
					More options <ChevronDown aria-hidden="true" />
				</DropdownMenu.Trigger>

				<DropdownMenu.Content align="start">
					<DropdownMenu.Item onclick={() => onDecision(ToolPermissionDecision.ALWAYS)}>
						Always allow this tool
					</DropdownMenu.Item>

					<DropdownMenu.Item onclick={() => onDecision(ToolPermissionDecision.ALWAYS_SERVER)}>
						Always allow all tools from {providerName}
					</DropdownMenu.Item>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{/if}
	{/snippet}
</ChatMessageActionCard>
