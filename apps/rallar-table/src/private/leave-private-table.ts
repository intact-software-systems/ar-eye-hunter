import { rallar } from '@shared-web/browser/rallar.ts';
import { createRoomGuestSecret } from '@shared-web/browser/rooms/entry/redeem-guest-invitation.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';

import type { TableRoom } from '../table-room.ts';

const leaveTimeoutMs = 5_000;

/** Ends the player's guest session, also when the server does not answer. */
export async function leavePrivateTable({ room, creator }: TableRoom) {
    const signal = AbortSignal.timeout(leaveTimeoutMs);
    try {
        await (creator ? closeRoom(room, signal) : freeSeat(room, signal));
    }
    finally {
        await rallar.disconnect();
    }
}

async function freeSeat(room: TableRoom['room'], signal: AbortSignal) {
    await room.leave({ signal });
    await new GuestEventTransfer(room.roomRef).forget();
}

/** A guest cannot archive a room. The host withdraws the invitation and then ends every other seat. */
async function closeRoom(room: TableRoom['room'], signal: AbortSignal) {
    const { roomRef } = room;
    const guestInvitationVerifier = await hashRoomInvitationSecret(createRoomGuestSecret());
    const { group, members } = await rallar.rooms.update({ roomRef, guestInvitationVerifier, signal });
    for (const { principalId, status } of members) {
        if (status === 'active' && principalId !== group.ownerPrincipalId) {
            await rallar.rooms.removeMember(roomRef, principalId, { signal });
        }
    }
}
