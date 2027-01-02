import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { isAccessEnded } from '@shared-web/browser/api/read-api-view.ts';
import type { GuestEventMatch } from '@shared/api/room-guests/temporary-room.ts';

import { TableRequestClosed } from '../party/request-table.ts';
import type { GameNightEntry } from './event.ts';

export function gameNightFailure(
    error: Error,
    match?: GuestEventMatch
): Extract<GameNightEntry, { kind: 'unavailable' | 'reconnect'; }> {
    if (error instanceof TableRequestClosed && error.code === 4004) {
        return { kind: 'unavailable', message: 'Game Night is closed or unavailable.' };
    }
    if (error instanceof ApiHttpError) {
        if (error.status === 403 && error.path.includes('/guest-events/')) {
            return {
                kind: 'unavailable',
                message: match
                    ? 'This match is no longer available. Return to your party and search again.'
                    : 'Game Night hosting is disabled on this server.'
            };
        }
        const refusal = error.mutationFailure?.denial?.code ?? error.mutationFailure?.code ?? error.policyError?.code;
        if (refusal === 'group-full') {
            return { kind: 'unavailable', message: 'This Game Night is full.' };
        }
        if (isAccessEnded(error)) {
            return {
                kind: 'unavailable',
                message: 'This Game Night is closed or the invitation is invalid or expired.'
            };
        }
    }
    return { kind: 'reconnect', message: 'Could not connect to Game Night. Check your connection and try again.' };
}
