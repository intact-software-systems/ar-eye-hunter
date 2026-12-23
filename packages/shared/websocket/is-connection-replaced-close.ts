/** The close the server sends a socket when a newer connection of the same session holds its place. */
export const CONNECTION_REPLACED_CLOSE = Object.freeze({ code: 1000, reason: 'connection-replaced' } as const);

/** Whether a close is the server's replacement of this socket by a newer connection of the same session. */
export function isConnectionReplacedClose(close: Pick<CloseEvent, 'code' | 'reason'>): boolean {
    return close.code === CONNECTION_REPLACED_CLOSE.code && close.reason === CONNECTION_REPLACED_CLOSE.reason;
}
