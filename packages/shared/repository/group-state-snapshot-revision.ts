import { compareGroupCausalRevision, readGroupCausalRevision } from '@shared/api/group-client-views.ts';
import type { GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import {
    isRoomDirectorLeaseRenewal,
    toLeaseInsensitiveDirectorMetadata
} from '@shared/api/room-directors/room-director-lease.ts';
import { StateSnapshotRevisionConflictError, type StateSnapshotRevisionDecision } from './state-snapshot-revision.ts';
import { jsonEquals } from './state-utils.ts';

export class GroupStateSnapshotIncomparableError extends Error {
    readonly groupRef: GroupRef;

    constructor(groupRef: GroupRef) {
        super('Group snapshot causal tuple is incomparable');
        this.groupRef = groupRef;
        this.name = 'GroupStateSnapshotIncomparableError';
    }
}

export function decideGroupSnapshotCausalRevision(
    current: GroupSnapshot | undefined,
    incoming: GroupSnapshot
): StateSnapshotRevisionDecision {
    if (!current) {
        return 'inserted';
    }

    const order = compareGroupCausalRevision(
        readGroupCausalRevision(incoming),
        readGroupCausalRevision(current)
    );
    if (order === 'dominates') {
        return 'advanced';
    }
    if (order === 'dominated') {
        return 'stale';
    }
    if (order === 'incomparable') {
        return 'incomparable';
    }
    if (isGroupSnapshotEqualRevisionDuplicate(current, incoming)) {
        return 'duplicate';
    }

    throw new StateSnapshotRevisionConflictError('Group', incoming.group.snapshotVersion);
}

/** Two snapshots at one causal tuple carry the same content apart from the liveness plane. */
function isGroupSnapshotEqualRevisionDuplicate(current: GroupSnapshot, incoming: GroupSnapshot): boolean {
    return current === incoming ||
        jsonEquals(toLeaseInsensitiveSnapshot(current), toLeaseInsensitiveSnapshot(incoming)) ||
        isTuplePreservingGroupLivenessReduction(incoming, current) ||
        isTuplePreservingGroupLivenessReduction(current, incoming);
}

/**
 * The held snapshot is after the incoming causal tuple, or at it with the same content. Different content at one
 * tuple and an incomparable tuple are never covered, so the observation that rejects them still sees them.
 */
export function isGroupSnapshotCausalRevisionCovered(
    held: GroupSnapshot | undefined,
    incoming: GroupSnapshot
): boolean {
    if (!held) {
        return false;
    }
    const order = compareGroupCausalRevision(readGroupCausalRevision(incoming), readGroupCausalRevision(held));
    return order === 'dominated' || (order === 'equal' && isGroupSnapshotEqualRevisionDuplicate(held, incoming));
}

/** A current authoritative acquisition may advance leases without inventing a causal revision. */
export function isGroupSnapshotLeaseAdvance(current: GroupSnapshot, acquired: GroupSnapshot): boolean {
    if (!jsonEquals(toLeaseInsensitiveSnapshot(current), toLeaseInsensitiveSnapshot(acquired))) {
        return false;
    }
    if (isRoomDirectorLeaseRenewal(acquired.group.metadata, current.group.metadata)) {
        return false;
    }
    let advanced = isRoomDirectorLeaseRenewal(current.group.metadata, acquired.group.metadata);
    for (let index = 0; index < current.activeSessions.length; index += 1) {
        const previous = current.activeSessions[index];
        const next = acquired.activeSessions[index];
        if (
            next.lastHeartbeatAtEpochMs < previous.lastHeartbeatAtEpochMs ||
            next.expiresAtEpochMs < previous.expiresAtEpochMs
        ) {
            return false;
        }
        advanced ||= next.lastHeartbeatAtEpochMs > previous.lastHeartbeatAtEpochMs ||
            next.expiresAtEpochMs > previous.expiresAtEpochMs;
    }
    return advanced;
}

/**
 * The held snapshot with every later session and director lease the answer carries; the held one itself when it carries
 * none. Leases advance without a causal revision, so an answer older than the held snapshot can still hold the newest
 * lease. A session whose content differs, such as after a reconnect or a drain, keeps what is held. So does the director
 * at another group revision: one row holds the lease and that revision, and a write that shortens the lease raises it.
 */
export function toGroupSnapshotWithLaterLeases(held: GroupSnapshot, answer: GroupSnapshot): GroupSnapshot {
    const answered = new Map(answer.activeSessions.map((session) => [session.sessionId, session]));
    const metadata = held.group.snapshotVersion === answer.group.snapshotVersion &&
            isRoomDirectorLeaseRenewal(held.group.metadata, answer.group.metadata)
        ? answer.group.metadata
        : held.group.metadata;
    let advanced = metadata !== held.group.metadata;
    const activeSessions = held.activeSessions.map((session) => {
        const next = answered.get(session.sessionId);
        if (
            next === undefined ||
            next.lastHeartbeatAtEpochMs <= session.lastHeartbeatAtEpochMs ||
            next.expiresAtEpochMs <= session.expiresAtEpochMs ||
            !jsonEquals(toLeaseInsensitiveSession(session), toLeaseInsensitiveSession(next))
        ) {
            return session;
        }
        advanced = true;
        return next;
    });
    return advanced ? { ...held, group: { ...held.group, metadata }, activeSessions } : held;
}

/**
 * Lease fields are the liveness plane, not snapshot content: two assemblies at one causal tuple may legitimately differ
 * only in a session's lastHeartbeatAtEpochMs/expiresAtEpochMs, in the director's lease end, and in read-time expiry
 * filtering, which the reduction predicate below covers.
 */
export function isTuplePreservingGroupLivenessReduction(
    reduced: GroupSnapshot,
    full: GroupSnapshot
): boolean {
    const {
        activeSessions: reducedSessions,
        onlineMemberCount: _reducedOnlineMemberCount,
        ...reducedAuthority
    } = toLeaseInsensitiveSnapshot(reduced);
    const {
        activeSessions: fullSessions,
        onlineMemberCount: _fullOnlineMemberCount,
        ...fullAuthority
    } = toLeaseInsensitiveSnapshot(full);
    if (
        !jsonEquals(reducedAuthority, fullAuthority) ||
        !hasConsistentGroupOnlineMemberCount(reduced) ||
        !hasConsistentGroupOnlineMemberCount(full)
    ) {
        return false;
    }

    const fullSessionsById = new Map(
        fullSessions.map((session, index) => [session.sessionId, { index, session }])
    );
    if (
        fullSessionsById.size !== fullSessions.length ||
        new Set(reducedSessions.map((session) => session.sessionId)).size !== reducedSessions.length
    ) {
        return false;
    }
    let previousFullIndex = -1;
    for (const reducedSession of reducedSessions) {
        const full = fullSessionsById.get(reducedSession.sessionId);
        if (!full || full.index <= previousFullIndex || !jsonEquals(reducedSession, full.session)) {
            return false;
        }
        previousFullIndex = full.index;
    }
    return true;
}

function toLeaseInsensitiveSnapshot(snapshot: GroupSnapshot): GroupSnapshot {
    return {
        ...snapshot,
        group: { ...snapshot.group, metadata: toLeaseInsensitiveDirectorMetadata(snapshot.group.metadata) },
        activeSessions: snapshot.activeSessions.map(toLeaseInsensitiveSession)
    };
}

function toLeaseInsensitiveSession(session: GroupPresenceSession): GroupPresenceSession {
    return {
        ...session,
        lastHeartbeatAtEpochMs: 0,
        expiresAtEpochMs: 0
    };
}

function hasConsistentGroupOnlineMemberCount(snapshot: GroupSnapshot): boolean {
    const activePrincipalIds = new Set(snapshot.activeSessions.map((session) => session.principalId));
    return (
        snapshot.onlineMemberCount ===
            snapshot.members.filter(
                (member) => member.status === 'active' && activePrincipalIds.has(member.principalId)
            ).length
    );
}
