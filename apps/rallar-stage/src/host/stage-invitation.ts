import type { BrowserRallarRooms } from '@shared-web/browser/rooms/browser-rallar-rooms.ts';
import { createRoomGuestSecret } from '@shared-web/browser/rooms/entry/redeem-guest-invitation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';

/** A change of the room that gets no answer holds up the next one no longer than this. */
export const ROOM_CHANGE_TIMEOUT_MS = 5_000;

/** The host's own copy. The room holds only the verifier; the secret travels in the link. */
export interface StageInvitation {
    readonly secret: string;
    readonly verifier: string;
    readonly issuedAtEpochMs: number;
}

/** The room holds one invitation at a time, so a new one ends the one before it. */
export async function issueStageInvitation(rooms: BrowserRallarRooms, roomRef: GroupRef): Promise<StageInvitation> {
    const secret = createRoomGuestSecret();
    const verifier = await hashRoomInvitationSecret(secret);
    const issuedAtEpochMs = Date.now();
    await rooms.update({ roomRef, guestInvitationVerifier: verifier, timeoutMs: ROOM_CHANGE_TIMEOUT_MS });
    return { secret, verifier, issuedAtEpochMs };
}
