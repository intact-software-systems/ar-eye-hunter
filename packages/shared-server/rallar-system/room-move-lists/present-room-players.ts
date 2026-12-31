import { computeGroupMemberPresence, resolveActiveGroupSessionMember } from '@shared/api/group-member-presence.ts';
import { isGroupSpectator } from '@shared/api/group-spectating.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { hasOffCourtOrganizer } from '@shared/api/room-events/room-event-binding.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';

import { resolveRoomGuestSeat } from '../../http/room-guest-request.ts';
import type { RoomMoveListCommand } from './room-move-list-command.ts';

/** The room's players with a live session, in the order they joined: the same input gives every seat the same number. */
export function computePresentRoomPlayers(snapshot: GroupSnapshot, nowEpochMs: number): readonly GroupMember[] {
    return computeGroupMemberPresence(snapshot, nowEpochMs)
        .filter(({ member, presence }) => presence === 'present' && isRoomPlayer(snapshot, member, nowEpochMs))
        .map(({ member }) => member)
        .toSorted((left, right) =>
            (left.joined?.atEpochMs ?? 0) - (right.joined?.atEpochMs ?? 0) ||
            (left.principalId < right.principalId ? -1 : 1)
        );
}

/** Whether the command's own session still speaks for one of the room's players. */
export function isPresentRoomPlayer(
    snapshot: GroupSnapshot,
    command: RoomMoveListCommand,
    nowEpochMs: number
): boolean {
    const { roomRef, principalId, sessionId } = command;
    const member = resolveActiveGroupSessionMember(snapshot, sessionId, nowEpochMs);
    return member?.principalId === principalId && isRoomPlayer(snapshot, member, nowEpochMs) &&
        (!member.guestLease ||
            resolveRoomGuestSeat({ roomRef, clientId: principalId, sessionId }, snapshot, nowEpochMs) !== 'expired');
}

function isRoomPlayer({ group }: GroupSnapshot, member: GroupMember, nowEpochMs: number): boolean {
    return !isGroupSpectator(member) &&
        !(hasOffCourtOrganizer(group) && member.principalId === group.ownerPrincipalId) &&
        (!member.guestLease || roomGuestAccessMode(group, member, nowEpochMs) !== 'expired');
}
