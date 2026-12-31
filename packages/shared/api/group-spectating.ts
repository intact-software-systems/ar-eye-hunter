import type { ApiJsonObject } from './api-json-value.ts';
import { resolveActiveGroupSessionMember } from './group-member-presence.ts';
import type {
    GroupMember,
    GroupRole,
    GroupSnapshot
} from './group-types.ts';
import { hasOffCourtOrganizer } from './room-events/room-event-binding.ts';

export const GROUP_SPECTATOR_CAPACITY_METADATA_KEY = 'rallarSpectatorCapacity';

export function readGroupSpectatorCapacity(metadata: ApiJsonObject): number {
    const capacity = metadata[GROUP_SPECTATOR_CAPACITY_METADATA_KEY];
    return typeof capacity === 'number' && Number.isInteger(capacity) && capacity >= 0 && capacity <= 64
        ? capacity
        : 0;
}

export function isGroupSpectator(member: GroupMember | null | undefined): boolean {
    return member?.status === 'active' && member.role === 'spectator';
}

export function countGroupPlayers(snapshot: GroupSnapshot): number {
    const group = snapshot.group;
    const offCourtOrganizer = hasOffCourtOrganizer(group);
    return group.activeMemberCount - snapshot.members.filter(isGroupSpectator).length - Number(offCourtOrganizer);
}

export function countOnlineGroupPlayers(snapshot: GroupSnapshot): number {
    const spectators = new Set(snapshot.members.filter(isGroupSpectator).map((member) => member.principalId));
    const onlineSpectators = new Set(
        snapshot.activeSessions.filter((session) => spectators.has(session.principalId)).map((session) =>
            session.principalId
        )
    );
    return snapshot.onlineMemberCount - onlineSpectators.size;
}

/** Reads live room authority from the canonical snapshot, never from cached online labels. */
export function readActiveGroupSessionRole(
    snapshot: GroupSnapshot | undefined,
    sessionId: string | undefined,
    nowEpochMs: number
): GroupRole | undefined {
    return resolveActiveGroupSessionMember(snapshot, sessionId, nowEpochMs)?.role;
}
