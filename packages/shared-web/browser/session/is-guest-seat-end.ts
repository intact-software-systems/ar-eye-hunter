import type { AuthSession } from '@shared/api/api-config.ts';

import type { RallarAuthState } from './rallar-auth-facade.ts';

/** Whether the auth change tells the guest of `previous` that the seat has ended; a guest who left is not told so. */
export function isGuestSeatEnd(previous: AuthSession | undefined, state: RallarAuthState): boolean {
    return previous?.guestRoom !== undefined && isUnrequestedSessionEnd(state);
}

/**
 * Whether this tab found the session ended without its player's doing. `replaced` is not told apart: another tab may
 * have signed in or out, or have been the first to find the same end.
 */
export function isUnrequestedSessionEnd({ session, reason }: RallarAuthState): boolean {
    return session === undefined && (reason === 'expired' || reason === 'unauthorized');
}
