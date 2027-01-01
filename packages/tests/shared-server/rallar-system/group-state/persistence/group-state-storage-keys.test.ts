import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { type GroupMutationIdempotencyRecord, type GroupMutationRead } from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import {
    groupStateGroupStorageKey,
    groupStateScopeStorageKey
} from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { groupStateIdempotencyStorageKey } from '@shared-server/rallar-system/group-state/persistence/idempotency/group-idempotency-storage-key.ts';
import { groupStateMemberStorageKey } from '@shared-server/rallar-system/group-state/persistence/membership/group-membership-storage-key.ts';
import {
    groupStatePresenceAdmissionStorageKey,
    groupStatePresenceSessionStorageKey,
    groupStatePresenceSummaryStorageKey
} from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import type {
    AuditStamp,
    Group,
    GroupMember,
    GroupPresenceAdmission,
    GroupPresenceSession
} from '@shared/api/group-types.ts';

import { createTestGroup } from '../../../../create-test-group.ts';
import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';
import {
    groupMemberStorageKey,
    groupRef,
    groupStorageKey,
    storedEntry
} from '../mutation/group-mutation-test-runtime.ts';

describe('GroupStateRepository persistence', () => {
    it('encodes canonical group storage keys for every required identity component', () => {
        const ref = {
            applicationId: 'app/one',
            workspaceId: 'workspace/one',
            groupId: 'group:one'
        };
        const groupKey = 'app=app%2Fone:ws=workspace%2Fone:group=group%3Aone';
        expect(groupStateGroupStorageKey(ref)).toBe(groupKey);
        expect(groupStatePresenceSummaryStorageKey(ref)).toBe(groupKey);
        expect(groupStateMemberStorageKey({ ...ref, principalId: 'p/a' })).toBe(
            `${groupKey}:member=p%2Fa`
        );
        expect(groupStatePresenceSessionStorageKey({ ...ref, sessionId: 's:a' })).toBe(
            `${groupKey}:session=s%3Aa`
        );
        expect(
            groupStatePresenceAdmissionStorageKey({
                ...ref,
                principalId: 'p:a'
            })
        ).toBe(`${groupKey}:principal=p%3Aa`);
        expect(groupStateIdempotencyStorageKey(ref, 'r/a')).toBe(`${groupKey}:request=r%2Fa`);
    });

    it('encodes every present workspace and lookalike identifier injectively', () => {
        const ordinaryRef = {
            applicationId: 'app/one',
            workspaceId: 'workspace/default',
            groupId: 'group:one'
        };
        const explicitSentinelRef = { ...ordinaryRef, workspaceId: '_' };

        expect(groupStateScopeStorageKey(ordinaryRef)).toBe('app=app%2Fone:ws=workspace%2Fdefault');
        expect(groupStateScopeStorageKey(explicitSentinelRef)).toBe('app=app%2Fone:ws=_');

        const ordinaryKeys = [
            groupStateGroupStorageKey(ordinaryRef),
            groupStateMemberStorageKey({ ...ordinaryRef, principalId: 'p:a' }),
            groupStatePresenceSessionStorageKey({ ...ordinaryRef, sessionId: 's:a' }),
            groupStatePresenceAdmissionStorageKey({
                ...ordinaryRef,
                principalId: 'p:a'
            }),
            groupStatePresenceSummaryStorageKey(ordinaryRef),
            groupStateIdempotencyStorageKey(ordinaryRef, 'r:a')
        ];
        const explicitSentinelKeys = [
            groupStateGroupStorageKey(explicitSentinelRef),
            groupStateMemberStorageKey({
                ...explicitSentinelRef,
                principalId: 'p:a'
            }),
            groupStatePresenceSessionStorageKey({
                ...explicitSentinelRef,
                sessionId: 's:a'
            }),
            groupStatePresenceAdmissionStorageKey({
                ...explicitSentinelRef,
                principalId: 'p:a'
            }),
            groupStatePresenceSummaryStorageKey(explicitSentinelRef),
            groupStateIdempotencyStorageKey(explicitSentinelRef, 'r:a')
        ];
        for (let index = 0; index < ordinaryKeys.length; index += 1) {
            expect(explicitSentinelKeys[index]).not.toBe(ordinaryKeys[index]);
        }

        const workspaceValues = ['_', '%5F', 'a:b', 'a%b', 'a/b'];
        const scopeKeys = workspaceValues.map((workspaceId) =>
            groupStateScopeStorageKey({
                applicationId: 'app/one',
                workspaceId
            })
        );
        expect(new Set(scopeKeys).size).toBe(workspaceValues.length);

        const lookalikeValues = ['a:b', 'a%3Ab', 'a%b', 'a/b'];
        const keyFamilies = [
            lookalikeValues.map((groupId) => groupStateGroupStorageKey({ ...ordinaryRef, groupId })),
            lookalikeValues.map((principalId) => groupStateMemberStorageKey({ ...ordinaryRef, principalId })),
            lookalikeValues.map((sessionId) => groupStatePresenceSessionStorageKey({ ...ordinaryRef, sessionId })),
            lookalikeValues.map((principalId) => groupStatePresenceAdmissionStorageKey({ ...ordinaryRef, principalId })),
            lookalikeValues.map((groupId) => groupStatePresenceSummaryStorageKey({ ...ordinaryRef, groupId })),
            lookalikeValues.map((requestId) => groupStateIdempotencyStorageKey(ordinaryRef, requestId))
        ];
        for (const keys of keyFamilies) {
            expect(new Set(keys).size).toBe(lookalikeValues.length);
        }
        expect(() => groupStateScopeStorageKey({ applicationId: 'app', workspaceId: '' })).toThrow(
            TypeError
        );
    });

    it('rejects noncanonical percent aliases for every derived child key on direct, list, and snapshot reads', async () => {
        const ref = {
            applicationId: 'canonical-child-app',
            workspaceId: 'canonical-child-workspace',
            groupId: 'canonical-child-group'
        };
        const group: Group = {
            ...createMutationRead().group!.value,
            ...ref,
            activeMemberCount: 1
        };
        const member: GroupMember = {
            ...createMutationRead().actorMember!,
            ...ref,
            principalId: 'alice'
        };
        const session: GroupPresenceSession = {
            ...ref,
            sessionId: 'session',
            principalId: 'alice',
            generationId: 'generation',
            connectionGenerationId: 'ws-generation',
            publicationKey: null,
            drainingAtEpochMs: null,
            generationVersion: 1,
            connectedAtEpochMs: 1_000,
            lastHeartbeatAtEpochMs: 1_000,
            expiresAtEpochMs: 10_000,
            status: 'active',
            disconnectedAtEpochMs: null,
            disconnectReason: null
        };
        const admission: GroupPresenceAdmission = {
            ...ref,
            principalId: 'alice',
            admittedSessions: [],
            updatedAtEpochMs: 1_000
        };
        const validIdempotency: GroupMutationIdempotencyRecord = {
            aggregateRef: ref,
            requestId: 'request',
            commandHash: `sha256:${'1'.repeat(64)}`,
            receipt: {
                commandId: 'request',
                requestId: 'request',
                commandHash: `sha256:${'1'.repeat(64)}`,
                aggregateRef: ref,
                outcome: 'no-op',
                attemptCount: 1,
                acceptedStorageRevision: 0,
                snapshotVersion: 1,
                causalRevision: { groupRevision: 1, presenceRevision: 0 },
                eventId: null,
                outboxIds: [],
                joinCode: null,
                joinCodeExpiresAtEpochMs: null,
                subscriptionOutcome: null,
                rejection: null
            }
        };
        const cases = [
            {
                namespace: 'group-state:members',
                canonicalKey: groupStateMemberStorageKey({ ...ref, principalId: 'alice' }),
                aliasKey: `${groupStateGroupStorageKey(ref)}:member=%61lice`,
                value: member,
                direct: (repository: GroupStateRepository) => repository.findMemberEntry({ ...ref, principalId: 'alice' }),
                lists: (repository: GroupStateRepository) => [
                    () => repository.listMembers(ref),
                    () => repository.listMemberEntries(ref)
                ]
            },
            {
                namespace: 'group-state:sessions',
                canonicalKey: groupStatePresenceSessionStorageKey({ ...ref, sessionId: 'session' }),
                aliasKey: `${groupStateGroupStorageKey(ref)}:session=%73ession`,
                value: session,
                direct: (repository: GroupStateRepository) => repository.findPresenceEntry({ ...ref, sessionId: 'session' }),
                lists: (repository: GroupStateRepository) => [
                    () => repository.listPresenceSessions(ref),
                    () => repository.listPresenceSessionEntries(ref),
                    () => repository.listAllPresenceSessions()
                ]
            },
            {
                namespace: 'group-state:presence-admissions',
                canonicalKey: groupStatePresenceAdmissionStorageKey({
                    ...ref,
                    principalId: 'alice'
                }),
                aliasKey: `${groupStateGroupStorageKey(ref)}:principal=%61lice`,
                value: admission,
                direct: (repository: GroupStateRepository) => repository.findPresenceAdmissionEntry({ ...ref, principalId: 'alice' }),
                lists: (repository: GroupStateRepository) => [
                    () => repository.listPresenceAdmissions(ref),
                    () => repository.listPresenceAdmissionEntries(ref)
                ]
            },
            {
                namespace: 'group-state:idempotent',
                canonicalKey: groupStateIdempotencyStorageKey(ref, 'request'),
                aliasKey: `${groupStateGroupStorageKey(ref)}:request=%72equest`,
                value: validIdempotency,
                direct: (repository: GroupStateRepository) => repository.findIdempotentGroupMutationReceiptEntry(ref, 'request'),
                lists: (_repository: GroupStateRepository) => []
            }
        ] as const;

        for (const testCase of cases) {
            const directRuntime = new FakeRuntimeStateRepository();
            vi.spyOn(directRuntime, 'findEntry').mockResolvedValue({
                key: testCase.aliasKey,
                value: JSON.stringify(testCase.value),
                expireAtTimestamp: Number.MAX_SAFE_INTEGER,
                updatedTimestamp: new Date().toISOString(),
                revision: 0
            });
            await expect(testCase.direct(createTestGroupStateRepository(directRuntime))).rejects.toMatchObject({
                code: 'group-state-repository-invariant-corruption'
            });

            const listRuntime = new FakeRuntimeStateRepository();
            await listRuntime.upsert(
                { namespace: testCase.namespace, key: testCase.aliasKey, value: JSON.stringify(testCase.value), expireAtTimestamp: Number.MAX_SAFE_INTEGER }
            );
            const listRepository = createTestGroupStateRepository(listRuntime);
            for (const read of testCase.lists(listRepository)) {
                await expect(read()).rejects.toMatchObject({
                    code: 'group-state-repository-invariant-corruption'
                });
            }

            expect(testCase.aliasKey).not.toBe(testCase.canonicalKey);
        }

        const snapshotRuntime = new FakeRuntimeStateRepository();
        await snapshotRuntime.upsert(
            { namespace: 'group-state:groups', key: groupStateGroupStorageKey(ref), value: JSON.stringify(group), expireAtTimestamp: Number.MAX_SAFE_INTEGER }
        );
        await snapshotRuntime.upsert(
            {
                namespace: 'group-state:members',
                key: `${groupStateGroupStorageKey(ref)}:member=%61lice`,
                value: JSON.stringify(member),
                expireAtTimestamp: Number.MAX_SAFE_INTEGER
            }
        );
        const snapshotRepository = createTestGroupStateRepository(snapshotRuntime);
        for (
            const read of [
                () => snapshotRepository.readSnapshot(ref),
                () =>
                    snapshotRepository.listSnapshots({
                        applicationId: ref.applicationId,
                        workspaceId: ref.workspaceId
                    }),
                () =>
                    snapshotRepository.listSnapshotsPage(
                        {
                            applicationId: ref.applicationId,
                            workspaceId: ref.workspaceId
                        },
                        { limit: 10 }
                    )
            ]
        ) {
            await expect(read()).rejects.toMatchObject({
                code: 'group-state-repository-invariant-corruption'
            });
        }
    });
});

function auditStamp(atEpochMs: number, principalId: string, requestId: string | null): AuditStamp {
    return {
        atEpochMs,
        actor: { kind: 'principal', principalId },
        reason: null,
        traceId: null,
        requestId
    };
}

function createMutationRead(): GroupMutationRead {
    const audit = auditStamp(1_000, 'alice', 'seed');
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
    const actorMember = createOwnerMember(audit);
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
    } as GroupMutationRead;
}

function createOwnerMember(audit: AuditStamp): GroupMember {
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
