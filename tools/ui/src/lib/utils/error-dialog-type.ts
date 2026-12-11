import { ErrorDialogType } from '$lib/enums';

/**
 * Sorts a failed request into the error card type.
 * fetch and stream reads reject with TypeError when the connection drops, and the services rename fetch failures to NetworkError.
 * Other errors, such as an HTTP error or a `response.failed` event, count as server errors.
 */
export function errorDialogType(error: unknown): ErrorDialogType {
	const name = error instanceof Error ? error.name : undefined;

	if (name === 'TimeoutError') return ErrorDialogType.TIMEOUT;

	return name === 'NetworkError' || name === 'TypeError'
		? ErrorDialogType.NETWORK
		: ErrorDialogType.SERVER;
}

/**
 * The machine-readable code the server sent with a failed request, such as Pico's `insufficient_memory`.
 * The services copy it onto the error from an HTTP error body or a stream's `error` or `response.failed` event.
 */
export function errorCode(error: unknown): string | undefined {
	const code = error instanceof Error ? (error as Error & { code?: unknown }).code : undefined;

	return typeof code === 'string' ? code : undefined;
}
