import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { roomGuestAccessMode, roomGuestCredentialExpiresAt } from '@shared/api/room-guests/access.ts';
import {
    readRoomGuestCredential,
    ROOM_GUEST_TOKEN_PREFIX
} from '../rallar-system/auth/credentials/room-guest-credential.ts';
import type { IssuedAuthSession } from '../rallar-system/auth/persistence/auth-session-types.ts';
import { authenticationRequired, authorizationDenied, setAcceptedClientId } from './request-auth-service.ts';

export interface RoomGuestRequest {
    readonly seatBinding?: 'court' | 'booking';
    readonly roomRef: GroupRef;
    readonly clientId: string;
    readonly sessionId: string;
}

/** A guest bearer is handled only at an explicitly room-scoped API entry. */
export async function readRoomGuestRequest(
    request: { header(name: string): string | undefined; },
    roomRef?: GroupRef
): Promise<RoomGuestRequest | undefined> {
    const header = request.header('authorization');
    if (!header?.startsWith('Bearer ' + ROOM_GUEST_TOKEN_PREFIX)) {
        return undefined;
    }
    const guest = await readRoomGuestCredential(header.slice('Bearer '.length));
    if (!guest || request.header('x-client-id') !== guest.clientId) {
        throw authenticationRequired('Invalid guest credential.');
    }
    if (roomRef && !isSameGroupRef(guest.roomRef, roomRef)) {
        throw authorizationDenied('Guest credential belongs to a different room.');
    }
    return guest;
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

export interface RoomGuestSeatInput {
    readonly request: { header(name: string): string | undefined; };
    readonly guest: RoomGuestRequest;
    readonly snapshot: GroupSnapshot;
    readonly nowEpochMs: number;
}

/** A guest's credential proves nothing before its seat is found, so this is where a guest's login is accepted. */
export function requireRoomGuestSeat(
    { request, guest, snapshot, nowEpochMs }: RoomGuestSeatInput
): 'room' | 'finish-round' {
    const mode = resolveRoomGuestSeat(guest, snapshot, nowEpochMs);
    if (mode === 'expired') {
        throw authorizationDenied('Guest access to this room has ended.');
    }
    setAcceptedClientId(request, guest.clientId);
    return mode;
}

export interface RoomGuestSessionInput {
    readonly request: { header(name: string): string | undefined; };
    readonly readSnapshot: (ref: GroupRef) => Promise<GroupSnapshot | undefined>;
    readonly temporaryRoomOnly?: boolean;
    readonly nowEpochMs: () => number;
    /** Present at a room-scoped route, where the credential must belong to that room. */
    readonly roomRef?: GroupRef;
}

/** The guest's session when the request carries a guest credential, else the account's. */
export async function requireGuestOrAccountSession<AccountSession>(
    guest: RoomGuestSessionInput,
    requireAccountSession: () => Promise<AccountSession>
): Promise<IssuedAuthSession | AccountSession> {
    return await readRoomGuestSession(guest) ?? await requireAccountSession();
}

export async function readRoomGuestSession(
    { request, readSnapshot, nowEpochMs, roomRef, temporaryRoomOnly }: RoomGuestSessionInput
): Promise<IssuedAuthSession | undefined> {
    const guest = await readRoomGuestRequest(request, roomRef);
    if (!guest) {
        return undefined;
    }
    const snapshot = await readSnapshot(guest.roomRef);
    if (!snapshot) {
        throw authorizationDenied('Guest room is unavailable.');
    }
    if (temporaryRoomOnly && !snapshot.group.temporaryPlayerRoom) {
        throw authenticationRequired('This room requires a registered account for management.');
    }
    requireRoomGuestSeat({ request, guest, snapshot, nowEpochMs: nowEpochMs() });
    const member = snapshot.members.find((member) => member.principalId === guest.clientId);
    if (!member?.guestLease) {
        throw authorizationDenied('Guest membership is unavailable.');
    }
    return {
        clientId: guest.clientId,
        sessionId: guest.sessionId,
        username: guest.clientId,
        accessToken: request.header('authorization')!.slice('Bearer '.length),
        issuedAtEpochMs: member.guestLease.admittedAtEpochMs,
        expiresAtEpochMs: roomGuestCredentialExpiresAt(snapshot.group, member)
    };
}
