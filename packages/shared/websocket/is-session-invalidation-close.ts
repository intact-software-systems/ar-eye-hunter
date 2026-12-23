/** The close the logout frame names, and the one the server gives a logged-out session's socket (D1141). */
export const SESSION_INVALIDATION_CLOSE = Object.freeze({ code: 1000, reason: 'auth-logout' } as const);

/** Whether a close is the server's end of a logged-out session's socket, after which no ticket is issued for it. */
export function isSessionInvalidationClose(close: Pick<CloseEvent, 'code' | 'reason'>): boolean {
    return close.code === SESSION_INVALIDATION_CLOSE.code && close.reason === SESSION_INVALIDATION_CLOSE.reason;
}
