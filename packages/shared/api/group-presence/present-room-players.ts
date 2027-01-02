import {
    computeGroupMemberPresence,
    resolveActiveGroupSessionMember,
    type GroupMemberPresence
} from '../group-member-presence.ts';
import { isGroupSpectator } from '../group-spectating.ts';
import type { Group, GroupMember, GroupRef, GroupSnapshot, PrincipalId, SessionId } from '../group-types.ts';
import { hasOffCourtOrganizer } from '../room-events/room-event-binding.ts';
import { roomGuestAccessMode } from '../room-guests/access.ts';
import { resolveRoomGuestSeat } from '../room-guests/room-guest-seat.ts';

/** A player of a room and the session that speaks for the player. */
export interface RoomPlayerSession {
    readonly roomRef: GroupRef;
    readonly principalId: PrincipalId;
    readonly sessionId: SessionId;
}

/** The room's active players, here or only away for a while. A spectator and a guest whose access has ended are none. */
export function computeRoomPlayers(snapshot: GroupSnapshot, nowEpochMs: number): readonly GroupMemberPresence[] {
    return computeGroupMemberPresence(snapshot, nowEpochMs)
        .filter(({ member }) => isRoomPlayer(snapshot, member, nowEpochMs));
}

/** The room's players with a live session, in the order they joined: the same input gives every seat the same number. */
export function computePresentRoomPlayers(snapshot: GroupSnapshot, nowEpochMs: number): readonly GroupMember[] {
    return computeRoomPlayers(snapshot, nowEpochMs)
        .filter(({ presence }) => presence === 'present')
        .map(({ member }) => member)
        .toSorted((left, right) =>
            (left.joined?.atEpochMs ?? 0) - (right.joined?.atEpochMs ?? 0) ||
            (left.principalId < right.principalId ? -1 : 1)
        );
}

/** Whether the room's list may open with this many present players. Only an event's court asks for a number of them. */
export function hasEnoughRoomPlayers({ eventRoom, maxMembers }: Group, playerCount: number): boolean {
    const court = eventRoom?.destination;
    if (!court) {
        return true;
    }
    return court.minimumPlayers === undefined ? playerCount === maxMembers : playerCount >= court.minimumPlayers;
}

/** Whether the player's own session still speaks for one of the room's players. */
export function isPresentRoomPlayer(
    snapshot: GroupSnapshot,
    { roomRef, principalId, sessionId }: RoomPlayerSession,
    nowEpochMs: number
): boolean {
    const member = resolveActiveGroupSessionMember(snapshot, sessionId, nowEpochMs);
    return member?.principalId === principalId && isRoomPlayer(snapshot, member, nowEpochMs) &&
        (!member.guestLease ||
            resolveRoomGuestSeat({ roomRef, clientId: principalId, sessionId }, snapshot, nowEpochMs) !== 'expired');
}

/** Whether this principal is one of the players of an open room, present or not. */
export function isOpenRoomPlayer(snapshot: GroupSnapshot, principalId: PrincipalId, nowEpochMs: number): boolean {
    const { status, expiresAtEpochMs } = snapshot.group;
    return status === 'active' && (expiresAtEpochMs === null || expiresAtEpochMs > nowEpochMs) &&
        snapshot.members.some((member) =>
            member.principalId === principalId && member.status === 'active' &&
            isRoomPlayer(snapshot, member, nowEpochMs)
        );
}

function isRoomPlayer({ group }: GroupSnapshot, member: GroupMember, nowEpochMs: number): boolean {
    return !isGroupSpectator(member) &&
        !(hasOffCourtOrganizer(group) && member.principalId === group.ownerPrincipalId) &&
        (!member.guestLease || roomGuestAccessMode(group, member, nowEpochMs) !== 'expired');
}
