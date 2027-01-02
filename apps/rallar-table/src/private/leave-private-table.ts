import { rallar } from '@shared-web/browser/rallar.ts';
import { createRoomGuestSecret } from '@shared-web/browser/rooms/entry/redeem-guest-invitation.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';

import { withdrawTurnAlerts } from '../kept-table/turn-alerts/withdraw-turn-alerts.ts';
import type { TableRoom } from '../table-room.ts';

/** Ends the player's guest session, also when the server refuses the rest. */
export async function leavePrivateTable({ room, creator }: TableRoom, signal?: AbortSignal) {
    try {
        await (creator ? closeRoom(room, signal) : room.leave({ signal }));
        // Without the seat, an old notification cannot lead this browser back to a table that the player ended.
        await new GuestEventTransfer(room.roomRef).forget();
    }
    finally {
        await rallar.disconnect();
    }
}

/** A guest cannot archive a room. The host withdraws the invitation and then ends every other seat. */
async function closeRoom(room: TableRoom['room'], signal: AbortSignal | undefined) {
    const { roomRef } = room;
    const guestInvitationVerifier = await hashRoomInvitationSecret(createRoomGuestSecret());
    const { group, members } = await rallar.rooms.update({ roomRef, guestInvitationVerifier, signal });
    const friends = members.filter(({ principalId, status }) =>
        status === 'active' && principalId !== group.ownerPrincipalId
    );
    // The server orders removals that meet, and every friend is told even when one removal fails.
    const removals = await Promise.allSettled(
        friends.map(({ principalId }) => rallar.rooms.removeMember(roomRef, principalId, { signal }))
    );
    const failed = removals.find((removal) => removal.status === 'rejected');
    if (failed) {
        throw failed.reason;
    }
    // The host stays a member of the room, and a last move of the friend can still be on its way to this device.
    await withdrawTurnAlerts();
}
