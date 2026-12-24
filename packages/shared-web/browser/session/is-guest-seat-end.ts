import type { AuthSession } from '@shared/api/api-config.ts';

import type { RallarAuthState } from './rallar-auth-facade.ts';

/** Whether the auth change tells the guest of `previous` that the seat has ended; a guest who left is not told so. */
export function isGuestSeatEnd(previous: AuthSession | undefined, { session, reason }: RallarAuthState): boolean {
    return previous?.guestRoom !== undefined && session === undefined &&
        (reason === 'expired' || reason === 'unauthorized');
}
