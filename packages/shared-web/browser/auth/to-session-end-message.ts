import type { AuthSession } from '@shared/api/api-config.ts';

import { hasApiErrorStatus, readRateLimitedMessage } from '../api/http-error.ts';
import { isUnansweredApiRequest } from '../api/read-api-view.ts';
import { isUnrequestedSessionEnd } from '../session/is-guest-seat-end.ts';
import type { RallarAuthState } from '../session/rallar-auth-facade.ts';

/** The server names no cause to a guest whose seat has ended, so neither does this. */
const GUEST_SEAT_ENDED = 'Your seat has ended. Open a new invitation or sign in to continue.';
const SESSION_ENDED = 'Your session has ended. Sign in to continue.';
/** Names nobody's fault, and no next step: some pages ask the server again by themselves, others offer a button. */
const NO_ANSWER = 'No answer from the server right now.';

/** What the auth change tells the player of `previous`; null when the session goes on or the player ended it. */
export function toSessionEndNotice(previous: AuthSession | undefined, state: RallarAuthState): string | null {
    return previous !== undefined && isUnrequestedSessionEnd(state) ? toSessionEndMessage(previous) : null;
}

/**
 * What a player reads about a request that failed. A 401 to a registered player says that the server no longer accepts
 * the session, which the page itself may notice only later (D1141). To a guest it says nothing about the seat: routes
 * for accounts answer every guest with it.
 */
export function toRequestFailureMessage(error: Error, session: AuthSession | undefined): string {
    if (session !== undefined && session.guestRoom === undefined && hasApiErrorStatus(error, 401)) {
        return SESSION_ENDED;
    }
    return readRateLimitedMessage(error) ?? (isUnansweredApiRequest(error) ? NO_ANSWER : error.message);
}

export function toSessionEndMessage(session: AuthSession): string {
    return session.guestRoom === undefined ? SESSION_ENDED : GUEST_SEAT_ENDED;
}
