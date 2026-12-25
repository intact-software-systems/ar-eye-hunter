import type { AuthSession } from '@shared/api/api-config.ts';

/**
 * `keep`: the stored session is the tab's own, perhaps renewed. `follow`: it is the same user's newer `session`, which
 * the tab runs as from now on. `stop`: it is not this user's, and the tab stops as its own (D1135).
 */
export type TabSessionChange =
    | { readonly kind: 'keep'; }
    | { readonly kind: 'follow'; readonly session: AuthSession; }
    | { readonly kind: 'stop'; };

/**
 * The one decision of what a tab does when the stored session is read against the session it runs as. A login always
 * makes a new session, so the same user logging in again in another tab is a new session of the same `clientId`, the
 * user's id the server issues at login; the tab follows it quietly, as the maintainer ruled. A room guest's session
 * cannot be proven the same user's, so a guest on either side stops.
 */
export function resolveTabSessionChange(pinned: AuthSession, stored: AuthSession | undefined): TabSessionChange {
    if (stored === undefined) {
        return { kind: 'stop' };
    }
    if (isSameAuthSession(stored, pinned)) {
        return { kind: 'keep' };
    }
    return isSameSignedInUser(pinned, stored) ? { kind: 'follow', session: stored } : { kind: 'stop' };
}

function isSameSignedInUser(pinned: AuthSession, stored: AuthSession): boolean {
    return pinned.guestRoom === undefined && stored.guestRoom === undefined && pinned.clientId === stored.clientId;
}

/** Compared field by field: the two ids joined into one key would let `one:two` + `three` pass as `one` + `two:three`. */
export function isSameAuthSession(left: AuthSession | undefined, right: AuthSession): boolean {
    return left?.clientId === right.clientId && left?.sessionId === right.sessionId;
}
