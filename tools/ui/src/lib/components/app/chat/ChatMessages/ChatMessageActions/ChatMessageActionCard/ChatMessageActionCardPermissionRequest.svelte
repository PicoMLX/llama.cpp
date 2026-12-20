<script lang="ts">
	import { ChevronDown, ShieldQuestion } from '@lucide/svelte';
	import { ChatMessageActionCard, ChatMessageActionCardScheduledTask } from '$lib/components/app';
	import { Button, buttonVariants } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { TOOL_SERVER_LABELS } from '$lib/constants';
	import { ToolPermissionDecision, ToolSource } from '$lib/enums';
	import { conversationsStore } from '$lib/stores/conversations/index.svelte';
	import { getToolUi, isPicoSchedulingTool, parseScheduledTaskArguments } from '$lib/utils';
	import { parseRelay, sameTitle } from '$lib/utils/cross-chat';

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

	const isRelay = $derived(source === ToolSource.PICO && toolName === 'send_to_chat');
	const relay = $derived(isRelay ? parseRelay(details) : null);
	const target = $derived(
		relay && conversationsStore.conversations.find((chat) => !chat.archived && chat.id === relay.id)
	);
	const duplicate = $derived(
		target &&
			conversationsStore.conversations.some(
				(chat) => !chat.archived && chat.id !== target.id && sameTitle(chat.name, target.name)
			)
	);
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
	const search = $derived.by(() => {
		if (source !== ToolSource.PICO || toolName !== 'search_chats') return null;

		try {
			const input = JSON.parse(details || '{}');

			if (typeof input.query !== 'string' || !input.query.trim()) return null;

			const includes = (flag: unknown) =>
				flag !== undefined && flag !== false && flag !== 'false' && flag !== 0 && flag !== null;
			const role = String(input.role).toLowerCase();
			const scope =
				role === 'user'
					? 'Your messages'
					: role === 'assistant'
						? 'Pico replies'
						: input.include_messages == null || includes(input.include_messages)
							? 'Titles and messages'
							: 'Chat titles';

			return {
				archived: includes(input.include_archived),
				group: typeof input.group === 'string' ? input.group : '',
				query: input.query,
				scope
			};
		} catch {
			return null;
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
		{#if isRelay && (!relay || !target)}
			<span>Pico couldn’t verify this send request. Cancel and try again.</span>
		{:else if relay && target}
			<span class="font-medium"
				>Send to “{target.name || 'Untitled chat'}”{relay.run ? ' and request a reply' : ''}?</span
			>

			{#if duplicate}
				<span class="block break-all text-xs text-muted-foreground">{relay.id}</span>
			{/if}

			<span class="mt-2 block text-xs font-medium text-muted-foreground">Message to send</span>

			<p class="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words">{relay.message}</p>
		{:else if search}
			<span class="font-medium"
				>{search.archived
					? 'Search your chats, including archived chats?'
					: 'Search your active chats?'}</span
			>

			<span class="mt-1 block break-words text-sm text-muted-foreground">
				{search.scope}{search.group ? ' in ' + search.group : ''} matching “{search.query}”
			</span>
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
		<Button
			disabled={isRelay && (!relay || !target)}
			onclick={() => onDecision(ToolPermissionDecision.ONCE)}
			size="sm"
		>
			{isRelay ? 'Send' : alwaysAsk ? 'Allow' : 'Allow once'}
		</Button>

		<Button onclick={() => onDecision(ToolPermissionDecision.DENY)} size="sm" variant="outline">
			{isRelay ? 'Cancel' : 'Deny'}
		</Button>

		{#if !alwaysAsk && !isRelay}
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
