import { LEGACY_AGENTIC_REGEX } from '$lib/constants/agentic.constants';
import { MessageRole, MessageType } from '$lib/enums';
import type { DatabaseConversation, DatabaseMessage } from '$lib/types/database';
import type { ResponsesMcpCallItem } from '$lib/types/pico-tools';

type Chat = Pick<DatabaseConversation, 'id' | 'name'>;
type Relay = { id: string; message: string; run: boolean };

// Small models sometimes write **"Title"** [link](...) instead of linking the
// title itself. Only fold an adjacent label when it names the actual destination.
export function inlineChatTitles(content: string, chats: Chat[]): string {
	if (!content.includes('](#/chat/') || content.includes('`')) return content;

	const citation =
		/(\*\*)?["“]([^"”\n[\]<>\\*]{1,256})["”]\1( chat)? \[(?:here|link|open chat)\]\((#\/chat\/([a-f\d-]{36})(?:#message-[a-f\d-]{36})?)\)/gi;

	return content.replace(citation, (original, _bold, title, suffix, route, id) => {
		if (!chats.some((chat) => chat.id === id && chat.name === title)) return original;

		return '[' + title + '](' + route + ')' + (suffix ?? '');
	});
}

// Match PicoCore's lenient boolean decoding for the preview only.
function relayRunFlag(value: unknown): boolean | null {
	const flag = typeof value === 'string' ? value.trim().toLowerCase() : value;

	if (flag === true || flag === 'true' || flag === 1) return true;

	if (flag === undefined || flag === false || flag === 'false' || flag === 0) return false;

	return null;
}

export function parseRelay(details?: string): Relay | null {
	try {
		const input = JSON.parse(details || '');
		const run = relayRunFlag(input.run);

		if (
			typeof input.chat_id !== 'string' ||
			!input.chat_id.trim() ||
			typeof input.message !== 'string' ||
			!input.message.trim() ||
			run === null
		)
			return null;

		return { id: input.chat_id, message: input.message, run };
	} catch {
		return null;
	}
}

export function deliveredChat(call: ResponsesMcpCallItem, chats: Chat[]) {
	if (
		call.name !== 'send_to_chat' ||
		call.server_label !== 'pico' ||
		call.error != null ||
		(call.status && call.status !== 'completed') ||
		!call.output
	)
		return;

	try {
		const { status } = JSON.parse(call.output);

		if (!['delivered', 'alreadyDelivered', 'replyRequested'].includes(status)) return;

		const relay = parseRelay(call.arguments);

		return chats.find((chat) => chat.id === relay?.id);
	} catch {
		return;
	}
}

const titleKey = (name: string) => name.trim().normalize().toLowerCase();

export function sameTitle(a: string, b: string) {
	return titleKey(a) === titleKey(b);
}

// This value travels only with a fresh composer submission. Never derive permission
// from model output, a saved user turn, a forwarded message or a retry.
export type DirectRelay = Relay & {
	source: string | undefined;
	title: string;
	destination: string;
	selected: boolean;
};

export function relayCommand(text: string, previous?: DatabaseMessage) {
	const command = text.trim().replace(/^please\s+/i, '');
	const prefix = /^(?:send|forward|relay)\s+(?:this\s+)?to\s+([^:\n]+):\s*([\s\S]+)$/i.exec(
		command
	);
	const quoted = /^(?:send|forward|relay)\s+(?:"([^"]+)"|“([^”]+)”)\s+to\s+(.+)$/i.exec(command);
	const reference =
		/^(?:send|forward|relay)\s+(?:this|that|these results|the results|your (?:last |previous )?(?:answer|reply|response))\s+to\s+(.+)$/i.exec(
			command
		);

	let destination = prefix?.[1] ?? quoted?.[3] ?? reference?.[1];
	let message = prefix?.[2] ?? quoted?.[1] ?? quoted?.[2];

	if (!destination) return;

	if (reference && !prefix && !quoted) {
		if (
			previous?.role !== MessageRole.ASSISTANT ||
			previous.type !== MessageType.TEXT ||
			previous.crossChat ||
			previous.scheduledTask ||
			previous.isSynthetic ||
			previous.toolCalls ||
			previous.extra?.length ||
			LEGACY_AGENTIC_REGEX.HAS_LEGACY_MARKERS.test(previous.content) ||
			/<(?:think|analysis)\b/i.test(previous.content)
		)
			return;

		message = previous.content;
	}

	if (!message?.trim()) return;

	const reply = /\s+and (?:ask for|request) a reply[.!]?$/i;
	const run = reply.test(destination);

	destination = destination.replace(reply, '').replace(/[.!]$/, '').trim();

	if (!destination || /[\r\n?]/.test(destination)) return;

	return { destination, message: message.trim(), run };
}

export function relayCandidates<T extends Chat>(destination: string, chats: T[]) {
	const quoted = /^(?:"([^"]+)"|“([^”]+)”)$/u.exec(destination);
	const title = titleKey(quoted?.[1] ?? quoted?.[2] ?? destination);
	const names = new Set([title]);

	if (!quoted) {
		names.add(title.replace(/^the /, ''));
		for (const name of [...names]) names.add(name.replace(/ (?:chat|thread)$/, ''));
	}

	if (!quoted && /^(?:(?:the )?other|another) (?:chat|thread)$/.test(title))
		return { choices: chats, exact: false };

	const exact = chats.filter((chat) => names.has(titleKey(chat.name)));

	if (exact.length || quoted) return { choices: exact, exact: true };

	return {
		choices: chats.filter((chat) =>
			[...names].some((name) => name && titleKey(chat.name).includes(name))
		),
		exact: false
	};
}

export function matchesDirectRelay(grant: DirectRelay, details: string, chats: Chat[]) {
	const relay = parseRelay(details);

	if (!relay || relay.id !== grant.id || relay.message !== grant.message || relay.run !== grant.run)
		return false;

	const target = chats.find((chat) => chat.id === grant.id);

	if (!target || !sameTitle(target.name, grant.title)) return false;

	if (grant.selected) return true;

	const { choices, exact } = relayCandidates(grant.destination, chats);

	return exact && choices.length === 1 && choices[0].id === grant.id;
}
