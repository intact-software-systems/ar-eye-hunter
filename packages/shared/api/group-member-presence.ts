import { isLiveRoomSession } from './group-presence/is-live-room-session.ts';
import type { GroupMember, GroupSnapshot } from './group-types.ts';

export interface GroupMemberPresence {
    readonly member: GroupMember;
    readonly presence: 'present' | 'away';
}

/** Membership grants access; only an unexpired, authorized session makes that member present. */
export function computeGroupMemberPresence(
    snapshot: GroupSnapshot,
    nowEpochMs: number
): readonly GroupMemberPresence[] {
    const present = new Set<GroupMember['principalId']>();
    for (const session of snapshot.activeSessions) {
        const member = resolveActiveGroupSessionMember(snapshot, session.sessionId, nowEpochMs);
        if (member?.role !== undefined) {
            present.add(session.principalId);
        }
    }

    return snapshot.members.filter((member) => member.status === 'active').map((member) => ({
        member,
        presence: present.has(member.principalId) ? 'present' : 'away'
    }));
}

/** A live session authorizes only an active member of an active, unexpired group. */
export function resolveActiveGroupSessionMember(
    snapshot: GroupSnapshot | undefined,
    sessionId: string | undefined,
    nowEpochMs: number
): GroupMember | undefined {
    if (
        !snapshot || !sessionId || snapshot.group.status !== 'active' ||
        (snapshot.group.expiresAtEpochMs !== null && snapshot.group.expiresAtEpochMs <= nowEpochMs)
    ) {
        return undefined;
    }
    const session = snapshot.activeSessions.find((entry) =>
        entry.sessionId === sessionId && isLiveRoomSession(entry, nowEpochMs)
    );
    return session
        ? snapshot.members.find((member) => member.principalId === session.principalId && member.status === 'active')
        : undefined;
}
