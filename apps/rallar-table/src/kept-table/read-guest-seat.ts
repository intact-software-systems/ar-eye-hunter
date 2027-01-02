import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { readGuestEventAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import type { RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';

import { scope } from '../table-participants.ts';

/**
 * The guest's seat that this browser saved for a private table, or null when it has none. It was saved under the address
 * that the lobby gives Rallar. The library itself does not set Rallar up.
 */
export async function readGuestSeat(groupId: string): Promise<RoomGuestAccess | null> {
    return await readGuestEventAccess(guestRoomProofKey({ ...scope, groupId }, location.origin));
}
