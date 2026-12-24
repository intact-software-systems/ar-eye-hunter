import type { AuthSession } from '@shared/api/api-config.ts';

import type { RallarAuthState } from './rallar-auth-facade.ts';

/** Whether the auth change tells the guest of `previous` that the seat has ended; a guest who left is not told so. */
export function isGuestSeatEnd(previous: AuthSession | undefined, state: RallarAuthState): boolean {
    return previous?.guestRoom !== undefined && isUnrequestedSessionEnd(state);
}

/** Whether the session ended without its player's doing; a logout or another tab's session is the player's. */
export function isUnrequestedSessionEnd({ session, reason }: RallarAuthState): boolean {
    return session === undefined && (reason === 'expired' || reason === 'unauthorized');
}
