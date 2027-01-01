import {
    describe,
    expect,
    it
} from 'vitest';

import type {
    GroupMutationCommand,
    GroupMutationFacts,
    GroupMutationRead
} from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { computeGroupMutation } from '@shared-server/rallar-system/group-state/mutation/orchestration/compute-group-mutation.ts';
import { canGovernGroupMember } from '@shared-server/rallar-system/group-state/policy/group-governance-policy.ts';
import { canConnectGroupPresenceSession, canJoinGroup } from '@shared-server/rallar-system/group-state/policy/group-membership-admission-policy.ts';
import { resolveGroupLifecyclePolicyPreset } from '@shared/api/group-lifecycle/group-lifecycle-policy-presets.ts';
import { GROUP_LIFECYCLE_STATES, type GroupLifecycleState } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type {
    AuditStamp,
    Group,
    GroupMember,
    GroupSnapshot
} from '@shared/api/group-types.ts';

import { createTestGroup } from '../../../create-test-group.ts';
import {
    groupMemberStorageKey,
    groupRef,
    groupStorageKey,
    storedEntry
} from './mutation/group-mutation-test-runtime.ts';

const EVERY_LIFECYCLE_STATE = GROUP_LIFECYCLE_STATES;

/**
 * The safety-baseline invariant of the lifecycle plan: phases gate
 * establishment work, never the ability to be in the group. Every membership,
 * admission, and presence decision must hold in every lifecycle state,
 * including a group deliberately stuck in FORMING.
 */
describe('group lifecycle safety baseline', () => {
    it('admits joins in every lifecycle state', () => {
        for (const lifecycleState of EVERY_LIFECYCLE_STATE) {
            expect(
                canJoinGroup({
                    snapshot: snapshotIn(lifecycleState),
                    actor: { principalId: 'carol' }
                })
            ).toEqual({ allowed: true });
        }
    });

    it('admits presence sessions for active members in every lifecycle state', () => {
        for (const lifecycleState of EVERY_LIFECYCLE_STATE) {
            expect(
                canConnectGroupPresenceSession({
                    snapshot: snapshotIn(lifecycleState),
                    actor: { principalId: 'alice' },
                    sessionId: 'alice-session'
                })
            ).toEqual({ allowed: true });
        }
    });

    it('lets owners govern members in every lifecycle state', () => {
        for (const lifecycleState of EVERY_LIFECYCLE_STATE) {
            expect(
                canGovernGroupMember({
                    snapshot: snapshotIn(lifecycleState),
                    actor: { principalId: 'alice' },
                    targetPrincipalId: 'bob',
                    action: 'invite'
                })
            ).toEqual({ allowed: true });
        }
    });

    it('computes a join write on a group stuck in FORMING', () => {
        const computed = computeGroupMutation({
            command: joinCommand(),
            read: joinRead('forming'),
            facts: mutationFacts('carol')
        });
        expect(computed.outcome).toBe('write');
    });

    it('computes a presence connect write on a group stuck in FORMING', () => {
        const computed = computeGroupMutation({
            command: connectPresenceCommand(),
            read: memberRead('forming'),
            facts: mutationFacts('alice')
        });
        expect(computed.outcome).toBe('write');
    });
});

function audit(principalId: string): AuditStamp {
    return {
        atEpochMs: 1_000,
        actor: { kind: 'principal', principalId },
        reason: null,
        traceId: null,
        requestId: 'seed'
    };
}

function member(principalId: string, role: GroupMember['role']): GroupMember {
    return {
        ...groupRef('pure-room'),
        principalId,
        role,
        status: 'active',
        joined: audit(principalId),
        updated: audit(principalId),
        left: null,
        removed: null,
        banned: null,
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null
    };
}

function groupIn(lifecycleState: GroupLifecycleState): Group {
    return createTestGroup({
        ...groupRef('pure-room'),
        ownerPrincipalId: 'alice',
        activeMemberCount: 2,
        lifecycleState,
        formationEpoch: lifecycleState === 'forming' ? 0 : 1,
        created: audit('alice'),
        updated: audit('alice')
    });
}

function snapshotIn(lifecycleState: GroupLifecycleState): GroupSnapshot {
    return {
        causalRevision: { groupRevision: 1, presenceRevision: 0 },
        group: groupIn(lifecycleState),
        members: [member('alice', 'owner'), member('bob', 'member')],
        activeSessions: [],
        memberCount: 2,
        onlineMemberCount: 0,
        publicationGrants: []
    };
}

function baseRead(lifecycleState: GroupLifecycleState): GroupMutationRead {
    const actorMember = member('alice', 'owner');
    return {
        idempotency: null,
        group: storedEntry(groupStorageKey(), groupIn(lifecycleState)),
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

function joinRead(lifecycleState: GroupLifecycleState): GroupMutationRead {
    return {
        ...baseRead(lifecycleState),
        actorMember: null,
        actorMemberEntry: null,
        targetPrincipalSubscriptions: [],
        activeMemberPrincipalIds: null,
        activeMembers: [member('alice', 'owner'), member('bob', 'member')],
        lifecyclePolicy: {
            status: 'present',
            policy: resolveGroupLifecyclePolicyPreset('optimistic')
        }
    };
}

function memberRead(lifecycleState: GroupLifecycleState): GroupMutationRead {
    const stored = baseRead(lifecycleState);
    return {
        ...stored,
        targetMember: stored.actorMember,
        targetMemberEntry: stored.actorMemberEntry,
        targetClientSessions: []
    };
}

function joinCommand(): GroupMutationCommand {
    return {
        operation: 'joinGroup',
        aggregateRef: groupRef('pure-room'),
        commandId: 'safety-join',
        requestId: 'safety-join',
        targetPrincipalId: 'carol',
        input: {
            participation: null,
            inviteToken: null,
            joinCode: null,
            actorPrincipalId: 'carol',
            actorSessionId: 'carol-session',
            reason: null
        }
    };
}

function connectPresenceCommand(): GroupMutationCommand {
    return {
        operation: 'connectPresence',
        aggregateRef: groupRef('pure-room'),
        commandId: 'safety-connect',
        requestId: 'safety-connect',
        sessionId: 'alice-session',
        input: {
            actorPrincipalId: 'alice',
            actorSessionId: 'alice-session',
            reason: null,
            principalId: 'alice',
            generationId: 'generation-1',
            connectionGenerationId: 'ws-generation-1',
            publicationKey: null,
            connectedAtEpochMs: 2_000,
            lastHeartbeatAtEpochMs: 2_000,
            expiresAtEpochMs: 62_000
        }
    };
}

function mutationFacts(principalId: string): GroupMutationFacts {
    return {
        traceId: 'trace-group-lifecycle-safety-baseline',
        nowEpochMs: 2_000,
        attemptAtEpochMs: 2_000,
        expireAtEpochMs: 253_402_300_799_999,
        serviceId: 'group-service',
        eventId: 'event-1',
        commandHash: `sha256:${'a'.repeat(64)}`,
        attemptCount: 1,
        resolvedJoinCode: null,
        joinCodeVerifier: null,
        internalAuthority: 'none',
        capacity: { defaultMaxMembers: null },
        authenticatedAuthority: {
            principalId,
            sessionId: `${principalId}-session`
        }
    };
}
