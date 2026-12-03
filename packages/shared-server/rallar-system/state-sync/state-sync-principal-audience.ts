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

/** Computes the full principal audience before publication; callers own the durable read. */
export function computePrincipalStateSyncAudience(
    input: PrincipalStateSyncAudienceInput
): readonly string[] {
    const { principalRef, ownSessions, coMemberSessions, groupMemberships, nowEpochMs } = input;
    const principalIds = computeAudiencePrincipalIds({ principalRef, memberships: groupMemberships, nowEpochMs });
    const audience = new Set<string>();
    for (const sessions of [ownSessions, ...coMemberSessions]) {
        if (
            !sameScope(sessions.principalRef, principalRef) ||
            !principalIds.has(sessions.principalRef.principalId) ||
            (sessions !== ownSessions && sessions.principalRef.principalId === principalRef.principalId)
        ) {
            continue;
        }
        for (const session of sessions.activeSessions) {
            if (isClientSnapshotSessionLive(session, nowEpochMs)) {
                audience.add(session.sessionId);
            }
        }
    }
    return [...audience].sort();
}
