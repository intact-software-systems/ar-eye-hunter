import type { ClientInfo } from './api-config.ts';
import type { ClientSession, ClientSnapshot } from './client-types.ts';
import type { GroupSnapshot, GroupStateCausalRevision } from './group-types.ts';

export type AnyClientPresence = ClientInfo | ClientSnapshot;
export type AnyGroupPresence = GroupSnapshot;

export function readActiveClientSessionIds(
    snapshot: AnyClientPresence
): readonly string[] {
    if ('principal' in snapshot) {
        return snapshot.activeSessions.map((session) => session.sessionId);
    }

    return snapshot.isOnline ? [snapshot.sessionId] : [];
}

export function toClientSnapshotLastSeenAtEpochMs(
    principalLastSeenAtEpochMs: number | null,
    activeSessions: readonly Pick<ClientSession, 'lastHeartbeatAtEpochMs'>[]
): number | null {
    const timestamps = [
        principalLastSeenAtEpochMs ?? Number.NEGATIVE_INFINITY,
        ...activeSessions.map((session) => session.lastHeartbeatAtEpochMs)
    ];
    const lastSeenAtEpochMs = Math.max(...timestamps);
    return Number.isFinite(lastSeenAtEpochMs) ? lastSeenAtEpochMs : null;
}

export function readGroupId(snapshot: AnyGroupPresence): string {
    return snapshot.group.groupId;
}

export function readGroupDisplayName(snapshot: AnyGroupPresence): string {
    return snapshot.group.displayName;
}

export function readGroupCreatedByPrincipalId(
    snapshot: AnyGroupPresence
): string {
    const owner = snapshot.members.find((member) => member.role === 'owner');
    if (owner) {
        return owner.principalId;
    }
    const actor = snapshot.group.created.actor;
    return actor.kind === 'principal' || actor.kind === 'session'
        ? actor.principalId
        : actor.serviceId;
}

export function readGroupCreatedAtEpochMs(snapshot: AnyGroupPresence): number {
    return snapshot.group.created.atEpochMs;
}

export function readGroupUpdatedAtEpochMs(snapshot: AnyGroupPresence): number {
    return snapshot.group.updated.atEpochMs;
}

export function readGroupVersion(snapshot: AnyGroupPresence): number {
    return snapshot.group.snapshotVersion;
}

/**
 * The snapshot a parked admission requester may see (plan decision 5.1):
 * their own pending row and the aggregate facts, never the roster or the
 * live sessions — the same invite visibility tier their reads get. Returns
 * the snapshot unchanged for any principal who is not parked pending.
 */
export function toPendingMemberGroupSnapshot(
    snapshot: GroupSnapshot,
    principalId: string
): GroupSnapshot {
    const member = snapshot.members.find(
        (candidate) => candidate.principalId === principalId
    );
    if (member?.status !== 'pending') {
        return snapshot;
    }
    return { ...snapshot, members: [member], activeSessions: [] };
}

export function readGroupCausalRevision(
    snapshot: AnyGroupPresence
): GroupStateCausalRevision {
    return snapshot.causalRevision;
}

export type GroupCausalRevisionOrder =
    | 'equal'
    | 'dominates'
    | 'dominated'
    | 'incomparable';

/** Compare the authoritative group/presence tuple as a partial order. */
export function compareGroupCausalRevision(
    left: GroupStateCausalRevision,
    right: GroupStateCausalRevision
): GroupCausalRevisionOrder {
    const groupComparison = Math.sign(
        left.groupRevision - right.groupRevision
    );
    const presenceComparison = Math.sign(
        left.presenceRevision - right.presenceRevision
    );
    if (groupComparison === 0 && presenceComparison === 0) {
        return 'equal';
    }
    if (groupComparison >= 0 && presenceComparison >= 0) {
        return 'dominates';
    }
    if (groupComparison <= 0 && presenceComparison <= 0) {
        return 'dominated';
    }
    return 'incomparable';
}

/**
 * A causal fence admits what is at or after it; `incomparable` is refused
 * rather than folded into either answer (product decision 29).
 */
export function isGroupCausalRevisionAtOrAfter(
    candidate: GroupStateCausalRevision,
    fence: GroupStateCausalRevision
): boolean {
    const order = compareGroupCausalRevision(candidate, fence);
    return order === 'equal' || order === 'dominates';
}

export function readClientVersion(snapshot: ClientSnapshot): number {
    return snapshot.principal.snapshotVersion;
}

export function readClientStateRevision(snapshot: ClientSnapshot): number {
    return snapshot.stateRevision;
}

export function isGroupActive(snapshot: AnyGroupPresence): boolean {
    return snapshot.group.status === 'active';
}

export function readGroupMemberSessionIds(
    snapshot: AnyGroupPresence
): readonly string[] {
    return [
        ...new Set(snapshot.activeSessions.map((session) => session.sessionId))
    ];
}

export function isSessionInGroup(
    snapshot: AnyGroupPresence,
    sessionId: string
): boolean {
    return readGroupMemberSessionIds(snapshot).includes(sessionId);
}

/** Whether the room names `sessionId` an active session that has asked to drain before it leaves. */
export function isGroupSessionDraining(snapshot: AnyGroupPresence, sessionId: string): boolean {
    return snapshot.activeSessions.some((session) =>
        session.sessionId === sessionId && session.drainingAtEpochMs !== null
    );
}
