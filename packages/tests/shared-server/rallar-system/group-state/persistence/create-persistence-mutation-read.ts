import { type GroupMutationRead } from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import type { GroupMember } from '@shared/api/group-types.ts';
import type { AuditStamp } from '@shared/api/group-types.ts';

import { createTestGroup } from '../../../../create-test-group.ts';
import {
    groupMemberStorageKey,
    groupRef,
    groupStorageKey,
    storedEntry
} from '../mutation/group-mutation-test-runtime.ts';

export function createPersistenceMutationRead(): GroupMutationRead {
    const audit = persistenceAuditStamp(1_000, 'alice', 'seed');
    const group = createTestGroup({
        ...groupRef('pure-room'),
        displayName: 'Before',
        activeMemberCount: 1,
        ownerPrincipalId: 'alice',
        snapshotVersion: 1,
        metadataVersion: 1,
        rosterVersion: 1,
        presenceVersion: 0,
        created: audit,
        updated: audit
    });
    const actorMember = persistenceActorMember(audit);
    return {
        idempotency: null,
        group: storedEntry(groupStorageKey(), group),
        retiredGroup: null,
        expiredGroupEntry: null,
        actorMember,
        targetMember: null,
        authorityMember: null,
        directorMember: null,
        actorMemberEntry: storedEntry(groupMemberStorageKey('alice'), actorMember),
        targetMemberEntry: null,
        authorityMemberEntry: null,
        directorMemberEntry: null,
        targetPresence: null,
        expiredTargetPresenceEntry: null,
        targetAdmission: null,
        authorityAdmission: null,
        directorAdmission: null,
        authorityPresenceSessions: [],
        authorityPresenceSessionEntries: [],
        presenceSummary: null,
        lapsedPresenceSessionIds: [],
        targetPublicationGrant: null,
        targetTurnAlerts: null,
        sessionReservations: null,
        checkpoint: null,
        sessionIntent: null,
        sessionViewAudience: null,
        targetTopicSubscription: null,
        targetClientSessions: null,
        targetPrincipalSubscriptions: null,
        lifecyclePolicy: null,
        activeMemberPrincipalIds: null,
        activeMembers: null,
        plannedLayoutRow: null,
        lobbyState: null,
        tournamentCompetitors: null,
        targetMoveClaim: null,
        connectTriggerLatch: null,
        acceptedLayoutRow: null
    };
}

function persistenceAuditStamp(
    atEpochMs: number,
    principalId: string,
    requestId: string | null
): AuditStamp {
    return {
        atEpochMs,
        actor: { kind: 'principal', principalId },
        reason: null,
        traceId: null,
        requestId
    };
}

function persistenceActorMember(audit: AuditStamp): GroupMember {
    return {
        ...groupRef('pure-room'),
        principalId: 'alice',
        role: 'owner' as const,
        status: 'active' as const,
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null,
        left: null,
        removed: null,
        banned: null,
        joined: audit,
        updated: audit
    };
}
