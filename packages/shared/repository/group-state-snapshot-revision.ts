import { compareGroupCausalRevision, readGroupCausalRevision } from '@shared/api/group-client-views.ts';
import type { GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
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
export function isGroupSnapshotSessionLeaseAdvance(current: GroupSnapshot, acquired: GroupSnapshot): boolean {
    return jsonEquals(toLeaseInsensitiveSnapshot(current), toLeaseInsensitiveSnapshot(acquired)) &&
        compareCommonSessionLeases(current, acquired) === 'advanced';
}

/**
 * A later read of the held causal tuple: the same content apart from leases and from sessions the read no longer shows,
 * or shows again, with a lease of a session both show moved forward and none moved back. Without a moved lease nothing
 * orders the two reads, so the held snapshot stays.
 */
export function isGroupSnapshotLivenessAdvance(held: GroupSnapshot, read: GroupSnapshot): boolean {
    return (isTuplePreservingGroupLivenessReduction(read, held) ||
        isTuplePreservingGroupLivenessReduction(held, read)) &&
        compareCommonSessionLeases(held, read) === 'advanced';
}

/**
 * A read of the held causal tuple that differs only by sessions whose held lease has ended. No lease moved, so nothing
 * orders the two reads, but an older read cannot bring anyone back this way: it only takes ended sessions away.
 */
export function isGroupSnapshotEndedLeaseRemoval(held: GroupSnapshot, read: GroupSnapshot, atEpochMs: number): boolean {
    const readSessionIds = new Set(read.activeSessions.map((session) => session.sessionId));
    const removed = held.activeSessions.filter((session) => !readSessionIds.has(session.sessionId));
    return removed.length > 0 && removed.every((session) => session.expiresAtEpochMs <= atEpochMs) &&
        isTuplePreservingGroupLivenessReduction(read, held) &&
        compareCommonSessionLeases(held, read) === 'unmoved';
}

/** The leases of the sessions both snapshots show; `moved-back` when any did, whatever the others did. */
function compareCommonSessionLeases(
    current: GroupSnapshot,
    acquired: GroupSnapshot
): 'advanced' | 'unmoved' | 'moved-back' {
    const previousSessions = new Map(current.activeSessions.map((session) => [session.sessionId, session]));
    let advanced = false;
    for (const next of acquired.activeSessions) {
        const previous = previousSessions.get(next.sessionId);
        if (previous === undefined) {
            continue;
        }
        if (
            next.lastHeartbeatAtEpochMs < previous.lastHeartbeatAtEpochMs ||
            next.expiresAtEpochMs < previous.expiresAtEpochMs
        ) {
            return 'moved-back';
        }
        advanced ||= next.lastHeartbeatAtEpochMs > previous.lastHeartbeatAtEpochMs ||
            next.expiresAtEpochMs > previous.expiresAtEpochMs;
    }
    return advanced ? 'advanced' : 'unmoved';
}

/**
 * Session lease fields are the liveness plane, not snapshot content: two
 * assemblies at one causal tuple may legitimately differ only in
 * lastHeartbeatAtEpochMs/expiresAtEpochMs (and in read-time expiry filtering,
 * which the reduction predicate below covers).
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
