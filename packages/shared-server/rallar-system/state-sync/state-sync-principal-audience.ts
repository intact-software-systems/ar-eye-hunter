import type { ClientPrincipalRef, ClientSession } from '@shared/api/client-types.ts';
import type { GroupStateMembership } from '../group-state/persistence/membership/group-state-membership.ts';
import { readGroupMemberVisibility } from '../group-state/policy/group-snapshot-visibility-policy.ts';
import { isClientSnapshotSessionLive } from '../presence/snapshot-presence.ts';
import { sameScope } from './state-sync-payload.ts';

/** A principal and its active sessions: all of a principal the audience reads, never its instances. */
export interface PrincipalAudienceSessions {
    readonly principalRef: ClientPrincipalRef;
    readonly activeSessions: readonly ClientSession[];
}

export function toPrincipalAudienceSessions(
    principalRef: ClientPrincipalRef,
    activeSessions: readonly ClientSession[]
): PrincipalAudienceSessions {
    const { applicationId, workspaceId, principalId } = principalRef;
    return { principalRef: { applicationId, workspaceId, principalId }, activeSessions };
}

export interface PrincipalStateSyncAudienceInput {
    readonly principalRef: ClientPrincipalRef;
    readonly ownSessions: PrincipalAudienceSessions;
    readonly coMemberSessions: readonly PrincipalAudienceSessions[];
    readonly groupMemberships: readonly GroupStateMembership[];
    readonly nowEpochMs: number;
}

export interface AudiencePrincipalIdsInput {
    readonly principalRef: ClientPrincipalRef;
    readonly memberships: readonly GroupStateMembership[];
    readonly nowEpochMs: number;
}

/** The principal plus every active member of each in-scope group the principal is an active member of. */
export function computeAudiencePrincipalIds(input: AudiencePrincipalIdsInput): ReadonlySet<string> {
    const { principalRef, memberships, nowEpochMs } = input;
    const principalIds = new Set<string>([principalRef.principalId]);
    for (const { group, members } of memberships) {
        const fullMemberIds = sameScope(group, principalRef)
            ? members
                .filter((member) => readGroupMemberVisibility(group, member, nowEpochMs) === 'full')
                .map((member) => member.principalId)
            : [];
        if (fullMemberIds.includes(principalRef.principalId)) {
            fullMemberIds.forEach((principalId) => principalIds.add(principalId));
        }
    }
    return principalIds;
}

/** The live sessions a principal's state-sync rows freeze: its own, and those of its full-visibility co-members. */
export interface PrincipalStateSyncAudience {
    readonly ownSessionIds: readonly string[];
    readonly coMemberSessionIds: readonly string[];
}

/** Computes the principal audience before publication; callers own the durable read. */
export function computePrincipalStateSyncAudience(
    input: PrincipalStateSyncAudienceInput
): PrincipalStateSyncAudience {
    const { principalRef, ownSessions, coMemberSessions, groupMemberships, nowEpochMs } = input;
    const principalIds = computeAudiencePrincipalIds({ principalRef, memberships: groupMemberships, nowEpochMs });
    const coMemberSessionIds = coMemberSessions
        .filter((sessions) =>
            sameScope(sessions.principalRef, principalRef) &&
            principalIds.has(sessions.principalRef.principalId) &&
            sessions.principalRef.principalId !== principalRef.principalId
        )
        .flatMap((sessions) => toLiveSessionIds(sessions, nowEpochMs));
    return {
        ownSessionIds: sameScope(ownSessions.principalRef, principalRef) &&
                principalIds.has(ownSessions.principalRef.principalId)
            ? toSortedUnique(toLiveSessionIds(ownSessions, nowEpochMs))
            : [],
        coMemberSessionIds: toSortedUnique(coMemberSessionIds)
    };
}

function toLiveSessionIds(sessions: PrincipalAudienceSessions, nowEpochMs: number): readonly string[] {
    return sessions.activeSessions
        .filter((session) => isClientSnapshotSessionLive(session, nowEpochMs))
        .map((session) => session.sessionId);
}

function toSortedUnique(sessionIds: readonly string[]): readonly string[] {
    return [...new Set(sessionIds)].sort();
}
