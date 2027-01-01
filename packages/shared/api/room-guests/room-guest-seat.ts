import { isSameGroupRef } from '../api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '../group-types.ts';
import { roomGuestAccessMode } from './access.ts';

export interface RoomGuestRequest {
    readonly seatBinding?: 'court' | 'booking';
    readonly roomRef: GroupRef;
    readonly clientId: string;
    readonly sessionId: string;
}

/** The guest's seat in this room snapshot; `expired` when the snapshot no longer seats the guest. */
export function resolveRoomGuestSeat(
    guest: RoomGuestRequest,
    snapshot: GroupSnapshot,
    nowEpochMs: number
): 'room' | 'finish-round' | 'expired' {
    const member = snapshot.members.find((candidate) => candidate.principalId === guest.clientId);
    const lease = member?.guestLease;
    if (
        (guest.seatBinding === 'booking' || lease?.bookingSessionId !== undefined) &&
        guest.sessionId !== lease?.bookingSessionId
    ) {
        return 'expired';
    }
    if (
        (guest.seatBinding === 'court' || lease?.courtSessionId !== undefined) &&
        guest.sessionId !== lease?.courtSessionId
    ) {
        return 'expired';
    }
    return member && isSameGroupRef(snapshot.group, guest.roomRef) && isSameGroupRef(member, guest.roomRef)
        ? roomGuestAccessMode(snapshot.group, member, nowEpochMs)
        : 'expired';
}
