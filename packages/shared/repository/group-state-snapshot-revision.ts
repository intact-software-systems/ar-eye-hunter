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
        isCommonSessionLeaseAdvance(current, acquired);
}

/** One causal tuple and one content, apart from leases and from which sessions' leases had ended at each read. */
export function isGroupSnapshotLivenessVariation(left: GroupSnapshot, right: GroupSnapshot): boolean {
    return compareGroupCausalRevision(readGroupCausalRevision(left), readGroupCausalRevision(right)) === 'equal' &&
        (isTuplePreservingGroupLivenessReduction(left, right) || isTuplePreservingGroupLivenessReduction(right, left));
}

/** A liveness variation in which a lease of a session both show moved forward and none moved back. */
export function isGroupSnapshotLivenessAdvance(held: GroupSnapshot, read: GroupSnapshot): boolean {
    return isGroupSnapshotLivenessVariation(held, read) && isCommonSessionLeaseAdvance(held, read);
}

/** Of the sessions both snapshots show, no lease moved back and at least one moved forward. */
function isCommonSessionLeaseAdvance(current: GroupSnapshot, acquired: GroupSnapshot): boolean {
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
            return false;
        }
        advanced ||= next.lastHeartbeatAtEpochMs > previous.lastHeartbeatAtEpochMs ||
            next.expiresAtEpochMs > previous.expiresAtEpochMs;
    }
    return advanced;
}

/**
 * The held snapshot with every later session lease the answer carries; the held one itself when it carries none. Leases
 * advance without a causal revision, so an answer older than the held snapshot can still hold the newest lease. A
 * session whose content differs, such as after a reconnect or a drain, keeps what is held.
 */
export function toGroupSnapshotWithLaterLeases(held: GroupSnapshot, answer: GroupSnapshot): GroupSnapshot {
    const answered = new Map(answer.activeSessions.map((session) => [session.sessionId, session]));
    let advanced = false;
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
    return advanced ? { ...held, activeSessions } : held;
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
