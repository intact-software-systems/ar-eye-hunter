import type { AuthSession } from '@shared/api/api-config.ts';

import { hasApiErrorStatus } from '../api/http-error.ts';
import { isUnrequestedSessionEnd } from './is-guest-seat-end.ts';
import type { RallarAuthState } from './rallar-auth-facade.ts';

/** The server names no cause to a guest whose seat has ended, so neither does this. */
const GUEST_SEAT_ENDED = 'Your seat has ended. Open a new invitation or sign in to continue.';
const SESSION_ENDED = 'Your session has ended. Sign in to continue.';

/** What the auth change tells the player of `previous`; null when the session goes on or the player ended it. */
export function toSessionEndNotice(previous: AuthSession | undefined, state: RallarAuthState): string | null {
    return previous !== undefined && isUnrequestedSessionEnd(state) ? toSessionEndMessage(previous) : null;
}

/**
 * What a player reads about a request that failed. A 401 says that the server no longer accepts the request's session,
 * which the page itself may notice only later (D1141), so the player reads that and not the API's answer.
 */
export function toRequestFailureMessage(error: Error, session: AuthSession): string {
    return hasApiErrorStatus(error, 401) ? toSessionEndMessage(session) : error.message;
}

export function toSessionEndMessage(session: AuthSession): string {
    return session.guestRoom === undefined ? SESSION_ENDED : GUEST_SEAT_ENDED;
}
