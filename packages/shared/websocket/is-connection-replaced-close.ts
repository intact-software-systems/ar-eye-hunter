/** The close the server sends a socket when a newer connection of the same session holds its place. */
export const CONNECTION_REPLACED_CLOSE = Object.freeze({ code: 1000, reason: 'connection-replaced' } as const);

/**
 * The close of a socket a newer connection of the same session replaced without being open itself: its connect
 * committed and then failed, or its socket closed again. A browser reconnects after it, as after a restart of the
 * server (the code): with `connection-replaced` the session would be left without any live page.
 */
export const REPLACEMENT_NOT_OPEN_CLOSE = Object.freeze({ code: 1012, reason: 'replacement-not-open' } as const);

/** Whether a close is the server's replacement of this socket by a newer connection of the same session. */
export function isConnectionReplacedClose(close: Pick<CloseEvent, 'code' | 'reason'>): boolean {
    return close.code === CONNECTION_REPLACED_CLOSE.code && close.reason === CONNECTION_REPLACED_CLOSE.reason;
}
