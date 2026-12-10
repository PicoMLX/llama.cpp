import type { PicoCardContext, PicoCardHandle } from '../../types';
import { normalizeOpenUIAction } from '../openui/action';
import { parseJSONRenderSpec } from './validation';

export async function renderJSONRender(
	host: HTMLElement,
	source: string,
	context: PicoCardContext
): Promise<PicoCardHandle> {
	context.signal.throwIfAborted();
	const spec = parseJSONRenderSpec(source);
	const { mountJSONRender } = await import('./mount');

	context.signal.throwIfAborted();

	let current = context;
	let disposed = false;

	function sendMessage(message: string) {
		if (disposed || current.signal.aborted) return;

		// The catalog invokes this callback only for a trusted Button click.
		const action = normalizeOpenUIAction(
			{ humanFriendlyMessage: message, type: 'continue_conversation' },
			true
		);

		if (action) current.onAction?.(action);
	}
	const view = mountJSONRender(host, spec, current.onAction && sendMessage, current.resolveImage);

	function dispose() {
		if (disposed) return;

		disposed = true;
		current.signal.removeEventListener('abort', dispose);
		view.dispose();
	}
	current.signal.addEventListener('abort', dispose, { once: true });

	return {
		dispose,
		update(next) {
			if (disposed) return;

			if (next.id !== context.id) throw new Error('JSON Render occurrence identity changed.');

			if (next.signal !== current.signal) {
				current.signal.removeEventListener('abort', dispose);
				next.signal.addEventListener('abort', dispose, { once: true });
			}

			const previous = current;

			current = next;

			if (next.signal.aborted) {
				dispose();

				return;
			}

			if (Boolean(previous.onAction) !== Boolean(next.onAction)) {
				view.setOnSendMessage(next.onAction && sendMessage);
			}

			if (previous.resolveImage !== next.resolveImage) view.setResolveImage(next.resolveImage);
		}
	};
}
