import { isAccessEnded } from '@shared-web/browser/api/read-api-view.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { forgetRoomVisit } from '../game-night-visits.ts';

export const movedMessage = 'Your place moved to another device.';

export async function movedGuest(lobby: GroupRef, signal: AbortSignal) {
    try {
        if (await new GuestEventTransfer(lobby).transferred(signal)) {
            signal.throwIfAborted();
            await forgetRoomVisit('game-night', lobby.groupId);
            return true;
        }
    }
    catch (error) {
        if (!isAccessEnded(toError(error))) {
            throw error;
        }
    }
    return false;
}
