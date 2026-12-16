import { ClientStateRepositoryInvariantCorruptionError } from '@shared-server/rallar-system/client-state/persistence/client-state-persistence-contracts.ts';
import { clientStatePrincipalStorageKey } from '@shared-server/rallar-system/client-state/persistence/client-state-principal-storage-key.ts';
import { ClientStateRepository } from '@shared-server/rallar-system/client-state/persistence/client-state-repository.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { groupStateMemberStorageKey } from '@shared-server/rallar-system/group-state/persistence/membership/group-membership-storage-key.ts';
import { groupStatePresenceSessionStorageKey } from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { readStateEventListQuery } from '@shared-server/rallar-system/state-events/state-event-listing.ts';
import type { RuntimeStateReadBatchSelection, RuntimeStateReadBatchSelector } from '@shared-server/runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateEntry, RuntimeStateEntryPageOptions } from '@shared-server/runtime-state/runtime-state-repository.ts';
import { createTestClientStateRepository, createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import type { AuditStamp, ClientEvent, ClientInstance, ClientPrincipal, ClientSession } from '@shared/api/client-types.ts';
import type { Group, GroupEvent, GroupMember, GroupPresenceSession, GroupPresenceSummary } from '@shared/api/group-types.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { createTestGroup } from '../create-test-group.ts';
import { FakeRuntimeStateRepository } from '../shared-server/runtime-state/test-support/fake-runtime-state-repository.ts';

describe('ClientStateRepository', () => {
    it('exposes only conditional client-state mutation methods', () => {
        expectTypeOf<ClientStateRepository>().not.toHaveProperty('putPrincipal');
        expectTypeOf<ClientStateRepository>().not.toHaveProperty('removePrincipal');
        expectTypeOf<ClientStateRepository>().not.toHaveProperty('putInstance');
        expectTypeOf<ClientStateRepository>().not.toHaveProperty('removeInstance');
        expectTypeOf<ClientStateRepository>().not.toHaveProperty('putSession');
        expectTypeOf<ClientStateRepository>().not.toHaveProperty('removeSession');

        const clientRepository = createTestClientStateRepository(new FakeRuntimeStateRepository());
        expect(Object.hasOwn(Object.getPrototypeOf(clientRepository), 'putPrincipal'))
            .toBe(false);
        expect(Object.hasOwn(Object.getPrototypeOf(clientRepository), 'removeSession'))
            .toBe(false);
    });

    it('fails closed when a persisted client row omits its workspace identity', async () => {
        const repository = new FakeRuntimeStateRepository();
        const clientRepository = createTestClientStateRepository(repository);
        const canonical = createClientPrincipal();
        const noncanonical = {
            applicationId: canonical.applicationId,
            principalId: canonical.principalId,
            username: canonical.username,
            status: canonical.status,
            roles: canonical.roles,
            metadata: canonical.metadata,
            snapshotVersion: canonical.snapshotVersion,
            profileVersion: canonical.profileVersion,
            presenceVersion: canonical.presenceVersion,
            created: { atEpochMs: 1, byServiceId: 'seed' },
            updated: { atEpochMs: 2, byServiceId: 'seed' }
        };
        await repository.upsert(
            {
                namespace: 'client-state:principals',
                key: 'app=app-1:ws=workspace-1:principal=principal-1',
                value: JSON.stringify(noncanonical),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            }
        );

        await expect(clientRepository.findPrincipal(canonical)).rejects.toBeInstanceOf(
            ClientStateRepositoryInvariantCorruptionError
        );
    });

    it('fails closed when a client row identity differs from its canonical slot', async () => {
        const repository = new FakeRuntimeStateRepository();
        const clientRepository = createTestClientStateRepository(repository);
        const expected = createClientPrincipal();
        await repository.upsert(
            {
                namespace: 'client-state:principals',
                key: 'app=app-1:ws=workspace-1:principal=principal-1',
                value: JSON.stringify(createClientPrincipal('principal-2')),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            }
        );

        await expect(clientRepository.findPrincipal(expected)).rejects.toThrow(
            'Stored client principal identity differs from its canonical slot'
        );
    });

    it('stores durable client records, expires sessions, and assembles snapshots', async () => {
        const repository = new FakeRuntimeStateRepository();
        const clientRepository = createTestClientStateRepository(repository);
        const now = Date.now();

        const principal = createClientPrincipal();
        const instanceA = createClientInstance('instance-a');
        const instanceB = createClientInstance('instance-b');
        const activeSession = createClientSession('instance-a', 'session-a', {
            expiresAtEpochMs: now + 60_000,
            lastHeartbeatAtEpochMs: now - 500,
            presenceState: 'busy'
        });
        const expiredSession = createClientSession('instance-b', 'session-b', {
            expiresAtEpochMs: now - 1,
            lastHeartbeatAtEpochMs: now - 1_000
        });

        await insertClientPrincipal(clientRepository, principal);
        await insertClientInstance(clientRepository, instanceA);
        await insertClientInstance(clientRepository, instanceB);
        await insertClientSession(clientRepository, activeSession);
        await insertClientSession(clientRepository, expiredSession);
        await clientRepository.appendEvent(createClientEvent('evt-2', now + 2_000));
        await clientRepository.appendEvent(createClientEvent('evt-1', now + 1_000));

        expect(
            await clientRepository.findSession({
                applicationId: principal.applicationId,
                workspaceId: principal.workspaceId,
                principalId: principal.principalId,
                clientInstanceId: 'instance-b',
                sessionId: 'session-b'
            })
        ).toEqual(expiredSession);

        expect(
            await clientRepository.listPrincipals({
                applicationId: principal.applicationId,
                workspaceId: principal.workspaceId
            })
        ).toEqual([principal]);

        const presence = await clientRepository.readPresenceSnapshot({
            applicationId: principal.applicationId,
            workspaceId: principal.workspaceId,
            principalId: principal.principalId
        });

        expect(presence).toEqual({
            applicationId: principal.applicationId,
            workspaceId: principal.workspaceId,
            principalId: principal.principalId,
            presenceVersion: principal.presenceVersion,
            isOnline: true,
            presenceState: 'busy',
            activeSessions: [activeSession],
            lastSeenAtEpochMs: activeSession.lastHeartbeatAtEpochMs
        });

        const snapshot = await clientRepository.readSnapshot({
            applicationId: principal.applicationId,
            workspaceId: principal.workspaceId,
            principalId: principal.principalId
        });

        expect(snapshot?.stateRevision).toBe(1);
        expect(snapshot?.principal).toEqual(principal);
        expect(snapshot?.instances).toEqual([instanceA, instanceB]);
        expect(snapshot?.activeSessions).toEqual([activeSession]);
        expect(snapshot?.activeSessionCount).toBe(1);
        expect(snapshot?.isOnline).toBe(true);
        expect(
            await clientRepository.listEvents({
                applicationId: principal.applicationId,
                workspaceId: principal.workspaceId,
                principalId: principal.principalId
            })
        ).toEqual([
            createClientEvent('evt-1', now + 1_000),
            createClientEvent('evt-2', now + 2_000)
        ]);

        expect((await repository.findAllEntries('client-state:principals'))[0]).toMatchObject({
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
        expect((await repository.findAllEntries('client-state:events'))[0]).toBeUndefined();
    });

    it('exposes the durable principal-row revision without changing snapshotVersion', async () => {
        const repository = new FakeRuntimeStateRepository();
        const clientRepository = createTestClientStateRepository(repository);
        const principal = createClientPrincipal();

        await insertClientPrincipal(clientRepository, principal);
        await updateClientPrincipal(clientRepository, {
            ...principal,
            displayName: 'Updated principal'
        }, 0);

        const ref = {
            applicationId: principal.applicationId,
            workspaceId: principal.workspaceId,
            principalId: principal.principalId
        };
        const direct = await clientRepository.readSnapshot(ref);
        const listed = await clientRepository.listSnapshots(ref);

        expect(direct?.stateRevision).toBe(2);
        expect(direct?.principal.snapshotVersion).toBe(principal.snapshotVersion);
        expect(listed[0]?.stateRevision).toBe(2);
    });

    it('allows one of two concurrent client compare-and-set writes to win', async () => {
        const repository = new FakeRuntimeStateRepository();
        const clientRepository = createTestClientStateRepository(repository);
        const principal = createClientPrincipal();

        await insertClientPrincipal(clientRepository, principal);
        const results = await Promise.all([
            clientRepository.updatePrincipal({ ...principal, displayName: 'A' }, 0),
            clientRepository.updatePrincipal({ ...principal, displayName: 'B' }, 0)
        ]);

        const snapshot = await clientRepository.readSnapshot(principal);
        expect(results.map((result) => result.status).sort()).toEqual([
            'applied',
            'conflict'
        ]);
        expect(snapshot?.stateRevision).toBe(2);
        expect(snapshot?.principal.snapshotVersion).toBe(principal.snapshotVersion);
    });

    it('keeps the principal and instance from the same snapshot when both change after selection', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const clientRepository = createTestClientStateRepository(repository);
        const principal = createClientPrincipal();

        await insertClientPrincipal(clientRepository, principal);
        await insertClientInstance(
            clientRepository,
            createClientInstance('instance-a')
        );
        repository.afterNextSelection = async () => {
            await updateClientInstance(clientRepository, {
                ...createClientInstance('instance-a'),
                platform: 'desktop'
            }, 0);
            await updateClientPrincipal(clientRepository, {
                ...principal,
                displayName: 'Current principal'
            }, 0);
        };

        await expect(clientRepository.readSnapshot(principal)).resolves.toMatchObject({
            stateRevision: 1,
            principal: { displayName: principal.displayName },
            instances: [{ platform: 'web' }]
        });
        await expect(clientRepository.readSnapshot(principal)).resolves.toMatchObject({
            stateRevision: 2,
            principal: { displayName: 'Current principal' },
            instances: [{ platform: 'desktop' }]
        });
    });

    it('observes a principal created after selection on the next snapshot only', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const clientRepository = createTestClientStateRepository(repository);
        const principal = createClientPrincipal();
        repository.afterNextSelection = async () => {
            await insertClientPrincipal(clientRepository, principal);
            await insertClientInstance(
                clientRepository,
                createClientInstance('instance-a')
            );
        };

        await expect(clientRepository.readSnapshot(principal)).resolves.toBeUndefined();
        await expect(clientRepository.readSnapshot(principal)).resolves.toMatchObject({
            principal,
            instances: [{ clientInstanceId: 'instance-a' }]
        });
    });

    it('lists client snapshots with scope-wide child reads instead of per-principal fanout', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const clientRepository = createTestClientStateRepository(repository);
        const now = Date.now();
        const clientCount = 50;

        for (let index = 0; index < clientCount; index += 1) {
            const principalId = `principal-${String(index).padStart(4, '0')}`;
            const instanceId = `instance-${String(index).padStart(4, '0')}`;
            const sessionId = `session-${String(index).padStart(4, '0')}`;

            await insertClientPrincipal(
                clientRepository,
                createClientPrincipal(principalId)
            );
            await insertClientInstance(
                clientRepository,
                createClientInstance(instanceId, principalId)
            );
            await insertClientSession(
                clientRepository,
                createClientSession(instanceId, sessionId, {
                    principalId,
                    expiresAtEpochMs: now + 60_000
                })
            );
        }

        repository.resetCounters();
        const snapshots = await clientRepository.listSnapshots({
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        });

        expect(snapshots).toHaveLength(clientCount);
        expect(snapshots[0].principal.principalId).toBe('principal-0000');
        expect(snapshots[0].instances).toHaveLength(1);
        expect(snapshots[0].activeSessions).toHaveLength(1);
        expect(repository.findEntryCalls).toBe(0);
        expect(repository.readRuntimeStateBatchCalls).toBe(4);
        expect(repository.maxRowsReturnedPerBatchSelection).toBe(clientCount);
    });

    it('target-reads only changed clients and omits clients deleted during full-list validation', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const clientRepository = createTestClientStateRepository(repository);
        for (const principalId of ['principal-0', 'principal-1', 'principal-2']) {
            await insertClientPrincipal(
                clientRepository,
                createClientPrincipal(principalId)
            );
            await insertClientInstance(
                clientRepository,
                createClientInstance(`instance-${principalId}`, principalId)
            );
        }
        repository.resetCounters();
        repository.onReadRuntimeStateBatch = async () => {
            if (repository.readRuntimeStateBatchCalls !== 4) {
                return;
            }
            repository.onReadRuntimeStateBatch = undefined;
            await insertClientInstance(
                clientRepository,
                createClientInstance('instance-new', 'principal-0')
            );
            await updateClientPrincipal(clientRepository, {
                ...createClientPrincipal('principal-0'),
                displayName: 'Changed'
            }, 0);
            await deleteClientPrincipal(
                clientRepository,
                createClientPrincipal('principal-1'),
                0
            );
        };

        const snapshots = await clientRepository.listSnapshots({
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        });

        expect(snapshots.map((snapshot) => snapshot.principal.principalId)).toEqual([
            'principal-0',
            'principal-2'
        ]);
        expect(snapshots[0]).toMatchObject({
            principal: { displayName: 'Changed' },
            instances: expect.arrayContaining([
                expect.objectContaining({ clientInstanceId: 'instance-new' })
            ])
        });
        expect(repository.readRuntimeStateBatchCalls).toBe(5);
        expect(repository.findEntryCalls).toBe(0);
        const targeted = repository.readRuntimeStateBatchSelectors.flat().filter((selector) => selector.kind === 'key');
        expect(targeted.map((selector) => selector.key)).toEqual([
            clientStatePrincipalStorageKey(createClientPrincipal('principal-0'))
        ]);
    });

    it('lists client event pages with event-type filtering through dedicated event-store paging', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const clientRepository = createTestClientStateRepository(repository);
        const ref = {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            principalId: 'principal-1'
        };
        await clientRepository.appendEvent(
            createClientEvent('evt-1', 1_000, { eventType: 'session-connected' })
        );
        await clientRepository.appendEvent(
            createClientEvent('evt-2', 2_000, { eventType: 'session-disconnected' })
        );
        await clientRepository.appendEvent(
            createClientEvent('evt-3', 3_000, { eventType: 'session-connected' })
        );
        await clientRepository.appendEvent(
            createClientEvent('evt-4', 4_000, { eventType: 'session-disconnected' })
        );

        const firstPage = await clientRepository.listEventPage(
            ref,
            readStateEventListQuery(
                new URLSearchParams('eventType=session-disconnected&limit=1')
            )
        );
        const secondPage = await clientRepository.listEventPage(ref, {
            eventTypes: ['session-disconnected'],
            limit: 1,
            after: firstPage.nextCursor
        });
        const recentEvents = await clientRepository.listRecentEvents(ref, {
            eventTypes: ['session-disconnected'],
            limit: 1,
            after: firstPage.nextCursor
        });

        expect(firstPage.events.map((event) => event.eventId)).toEqual(['evt-2']);
        expect(firstPage.hasMore).toBe(true);
        expect(secondPage.events.map((event) => event.eventId)).toEqual(['evt-4']);
        expect(secondPage.hasMore).toBe(false);
        expect(recentEvents.map((event) => event.eventId)).toEqual(['evt-4']);
        expect(repository.findEntriesByPrefixCalls).toBe(0);
        expect(repository.findEntriesByPrefixPageCalls).toHaveLength(0);
    });

    it('preserves client event cursor order when snapshot versions diverge from timestamps', async () => {
        const repository = new FakeRuntimeStateRepository();
        const clientRepository = createTestClientStateRepository(repository);
        const ref = {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            principalId: 'principal-1'
        };
        await clientRepository.appendEvent(
            createClientEvent('evt-late-snapshot', 1_000, {
                eventType: 'session-connected',
                snapshotVersion: 30
            })
        );
        await clientRepository.appendEvent(
            createClientEvent('evt-early-snapshot', 2_000, {
                eventType: 'session-connected',
                snapshotVersion: 10
            })
        );
        await clientRepository.appendEvent(
            createClientEvent('evt-middle-snapshot', 3_000, {
                eventType: 'session-connected',
                snapshotVersion: 20
            })
        );

        const firstPage = await clientRepository.listEventPage(ref, { limit: 2 });
        const secondPage = await clientRepository.listEventPage(ref, {
            limit: 2,
            after: firstPage.nextCursor
        });

        expect(firstPage.events.map((event) => event.eventId)).toEqual([
            'evt-early-snapshot',
            'evt-middle-snapshot'
        ]);
        expect(firstPage.hasMore).toBe(true);
        expect(secondPage.events.map((event) => event.eventId)).toEqual([
            'evt-late-snapshot'
        ]);
        expect(secondPage.hasMore).toBe(false);
    });
});

async function insertClientPrincipal(
    repository: ClientStateRepository,
    principal: ClientPrincipal
): Promise<void> {
    expect(await repository.insertPrincipal(principal)).toEqual({
        status: 'applied',
        revision: 0
    });
}

async function updateClientPrincipal(
    repository: ClientStateRepository,
    principal: ClientPrincipal,
    expectedRevision: number
): Promise<void> {
    expect(await repository.updatePrincipal(principal, expectedRevision)).toEqual({
        status: 'applied',
        revision: expectedRevision + 1
    });
}

async function deleteClientPrincipal(
    repository: ClientStateRepository,
    principal: ClientPrincipal,
    expectedRevision: number
): Promise<void> {
    expect(await repository.deletePrincipal(principal, expectedRevision)).toEqual({
        status: 'applied'
    });
}

async function insertClientInstance(
    repository: ClientStateRepository,
    instance: ClientInstance
): Promise<void> {
    expect(await repository.insertInstance(instance)).toEqual({
        status: 'applied',
        revision: 0
    });
}

async function updateClientInstance(
    repository: ClientStateRepository,
    instance: ClientInstance,
    expectedRevision: number
): Promise<void> {
    expect(await repository.updateInstance(instance, expectedRevision)).toEqual({
        status: 'applied',
        revision: expectedRevision + 1
    });
}

async function insertClientSession(
    repository: ClientStateRepository,
    session: ClientSession
): Promise<void> {
    expect(await repository.insertSession(session)).toEqual({
        status: 'applied',
        revision: 0
    });
}

describe('GroupStateRepository', () => {
    it('rejects group rows that omit current identity and audit fields', async () => {
        const repository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const ref = {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            groupId: 'noncanonical-group'
        };
        const noncanonicalAudit = { atEpochMs: 1, byServiceId: 'seed' };
        const { workspaceId: _workspaceId, ...groupWithoutWorkspace } = createTestGroup({
            applicationId: ref.applicationId,
            workspaceId: ref.workspaceId,
            groupId: ref.groupId,
            displayName: 'Noncanonical group',
            activeMemberCount: 1,
            ownerPrincipalId: 'owner',
            snapshotVersion: 1,
            metadataVersion: 1,
            rosterVersion: 1,
            presenceVersion: 0
        });
        const noncanonicalGroup = {
            ...groupWithoutWorkspace,
            created: noncanonicalAudit,
            updated: noncanonicalAudit
        };
        const noncanonicalMember = {
            applicationId: ref.applicationId,
            groupId: ref.groupId,
            principalId: 'owner',
            role: 'owner',
            status: 'active',
            joined: noncanonicalAudit,
            updated: noncanonicalAudit
        };
        const noncanonicalSession = {
            applicationId: ref.applicationId,
            groupId: ref.groupId,
            principalId: 'owner',
            sessionId: 'session-1',
            generationId: 'generation-1',
            generationVersion: 1,
            connectedAtEpochMs: 1,
            lastHeartbeatAtEpochMs: 1,
            expiresAtEpochMs: 60_000
        };
        await repository.upsert(
            {
                namespace: 'group-state:groups',
                key: groupStateGroupStorageKey(ref),
                value: JSON.stringify(noncanonicalGroup),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            }
        );
        await repository.upsert(
            {
                namespace: 'group-state:members',
                key: groupStateMemberStorageKey({ ...ref, principalId: 'owner' }),
                value: JSON.stringify(noncanonicalMember),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            }
        );
        await repository.upsert(
            {
                namespace: 'group-state:sessions',
                key: groupStatePresenceSessionStorageKey({
                    ...ref,
                    sessionId: 'session-1'
                }),
                value: JSON.stringify(noncanonicalSession),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            }
        );

        await expect(groupRepository.findGroup(ref)).rejects.toThrow();
        await expect(groupRepository.findMember({ ...ref, principalId: 'owner' }))
            .rejects.toThrow();
        await expect(groupRepository.findPresenceSession({
            ...ref,
            sessionId: 'session-1'
        })).rejects.toThrow();
    });

    it('rejects explicit null and wrong-slot persisted group identities', async () => {
        const repository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const expected = createGroup('expected-group');
        await repository.upsert(
            {
                namespace: 'group-state:groups',
                key: groupStateGroupStorageKey(expected),
                value: JSON.stringify({ ...expected, workspaceId: null }),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            }
        );
        await expect(groupRepository.findGroup(expected)).rejects.toThrow(
            /workspaceId/
        );
        await repository.upsert(
            {
                namespace: 'group-state:groups',
                key: groupStateGroupStorageKey(expected),
                value: JSON.stringify(createGroup('wrong-group')),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            }
        );
        await expect(groupRepository.findGroup(expected)).rejects.toThrow(
            /scope differs|identity differs/
        );
    });

    it('stores groups by scope, supports slug lookup, and assembles group snapshots', async () => {
        const repository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const now = Date.now();

        const group = createGroup();
        const activeMember = createGroupMember('principal-a', 'active');
        const invitedMember = createGroupMember('principal-b', 'invited');
        const activeSession = createGroupSession('principal-a', 'session-a', {
            expiresAtEpochMs: now + 60_000
        });
        const disconnectedSession = createGroupSession('principal-b', 'session-b', {
            expiresAtEpochMs: now + 60_000,
            disconnected: { atEpochMs: now - 10, reason: 'closed' }
        });
        const expiredSession = createGroupSession('principal-c', 'session-c', {
            expiresAtEpochMs: now - 1
        });

        await putGroupFixture(groupRepository, group);
        await groupRepository.putMember(activeMember);
        await groupRepository.putMember(invitedMember);
        await groupRepository.putPresenceSession(activeSession);
        await groupRepository.putPresenceSession(disconnectedSession);
        await groupRepository.putPresenceSession(expiredSession);
        await groupRepository.insertPresenceSummary(
            createGroupPresenceSummary(group.groupId, [activeSession], 3)
        );
        await groupRepository.appendEvent(createGroupEvent('evt-2', now + 2_000));
        await groupRepository.appendEvent(createGroupEvent('evt-1', now + 1_000));

        expect(
            await groupRepository.findPresenceSession({
                applicationId: group.applicationId,
                workspaceId: group.workspaceId,
                groupId: group.groupId,
                sessionId: 'session-c'
            })
        ).toEqual(expiredSession);

        expect(
            await groupRepository.findGroupBySlug(
                {
                    applicationId: group.applicationId,
                    workspaceId: group.workspaceId
                },
                'party-1'
            )
        ).toEqual(group);

        const snapshot = await groupRepository.readSnapshot({
            applicationId: group.applicationId,
            workspaceId: group.workspaceId,
            groupId: group.groupId
        });

        expect(snapshot).toEqual({
            causalRevision: {
                groupRevision: 6,
                presenceRevision: 3
            },
            group,
            members: [activeMember, invitedMember],
            activeSessions: [activeSession],
            memberCount: 1,
            onlineMemberCount: 1,
            publicationGrants: []
        });

        expect(
            await groupRepository.listEvents({
                applicationId: group.applicationId,
                workspaceId: group.workspaceId,
                groupId: group.groupId
            })
        ).toEqual([createGroupEvent('evt-1', now + 1_000), createGroupEvent('evt-2', now + 2_000)]);
        expect((await repository.findAllEntries('group-state:events'))[0]).toBeUndefined();
    });

    it('exposes the canonical causal group revision without changing snapshotVersion', async () => {
        const repository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const group = createGroup();

        await putGroupFixture(groupRepository, group);
        await groupRepository.putGroup({
            ...group,
            displayName: 'Updated group'
        });

        const direct = await groupRepository.readSnapshot(group);
        const listed = await groupRepository.listSnapshots(group);
        const page = await groupRepository.listSnapshotsPage(group, { limit: 10 });

        expect(direct?.causalRevision.groupRevision).toBe(6);
        expect(direct?.group.snapshotVersion).toBe(group.snapshotVersion);
        expect(listed[0]?.causalRevision.groupRevision).toBe(6);
        expect(page.snapshots[0]?.causalRevision.groupRevision).toBe(6);
    });

    it('assigns distinct causal revisions to concurrent group writes with one domain version', async () => {
        const repository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const group = createGroup();

        await groupRepository.putMember(createGroupOwner(group));

        await Promise.all([
            groupRepository.putGroup({ ...group, displayName: 'A' }),
            groupRepository.putGroup({ ...group, displayName: 'B' })
        ]);

        const snapshot = await groupRepository.readSnapshot(group);
        expect(snapshot?.causalRevision.groupRevision).toBe(6);
        expect(snapshot?.group.snapshotVersion).toBe(group.snapshotVersion);
    });

    it('retries a group snapshot when the aggregate revision changes during child reads', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const group = { ...createGroup(), activeMemberCount: 2 };

        await putGroupFixture(groupRepository, group);
        await groupRepository.putMember(createGroupMember('principal-b', 'active'));
        repository.onReadRuntimeStateBatch = async () => {
            repository.onReadRuntimeStateBatch = undefined;
            await groupRepository.putMember(
                createGroupMember('principal-b', 'banned')
            );
            await groupRepository.putGroup({
                ...group,
                displayName: 'Current group',
                activeMemberCount: 1
            });
        };

        const snapshot = await groupRepository.readSnapshot(group);

        expect(snapshot).toMatchObject({
            causalRevision: { groupRevision: 6 },
            group: { displayName: 'Current group' },
            members: expect.arrayContaining([
                expect.objectContaining({ principalId: 'principal-b', status: 'banned' })
            ])
        });
    });

    it('returns absent when a group is deleted during child reads', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const group = createGroup('group-delete');
        await putGroupFixture(groupRepository, group);
        await groupRepository.putMember(
            createGroupMember('principal-a', 'active', group.groupId)
        );
        repository.onReadRuntimeStateBatch = async () => {
            repository.onReadRuntimeStateBatch = undefined;
            await groupRepository.removeGroup(group);
        };

        await expect(groupRepository.readSnapshot(group)).resolves.toBeUndefined();
    });

    it('uses one current group authority snapshot without an extra reread', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const group = createGroup();

        await putGroupFixture(groupRepository, group);
        let batchReads = 0;
        repository.onReadRuntimeStateBatch = async () => {
            batchReads += 1;
            await groupRepository.putGroup({
                ...group,
                displayName: `Revision ${batchReads}`
            });
        };

        await expect(groupRepository.readSnapshot(group)).resolves.toMatchObject({
            group: { displayName: 'Revision 1' }
        });
        expect(repository.readRuntimeStateBatchCalls).toBe(1);
        expect(batchReads).toBe(1);
    });

    it('lists group snapshots with scope-wide child reads instead of per-group fanout', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const now = Date.now();
        const groupCount = 50;

        for (let index = 0; index < groupCount; index += 1) {
            const groupId = `group-${String(index).padStart(4, '0')}`;
            const principalId = `principal-${String(index).padStart(4, '0')}`;
            const sessionId = `session-${String(index).padStart(4, '0')}`;

            await putGroupFixture(groupRepository, createGroup(groupId));
            await groupRepository.putMember(
                createGroupMember(principalId, 'active', groupId)
            );
            await groupRepository.putPresenceSession(
                createGroupSession(principalId, sessionId, {
                    groupId,
                    expiresAtEpochMs: now + 60_000
                })
            );
            await groupRepository.insertPresenceSummary(
                createGroupPresenceSummary(
                    groupId,
                    [createGroupSession(principalId, sessionId, {
                        groupId,
                        expiresAtEpochMs: now + 60_000
                    })],
                    1
                )
            );
        }

        repository.resetCounters();
        const snapshots = await groupRepository.listSnapshots({
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        });

        expect(snapshots).toHaveLength(groupCount);
        expect(snapshots[0].group.groupId).toBe('group-0000');
        expect(snapshots[0].members).toHaveLength(1);
        expect(snapshots[0].activeSessions).toHaveLength(1);
        expect(snapshots[0].memberCount).toBe(1);
        expect(snapshots[0].onlineMemberCount).toBe(1);
        expect(repository.findEntryCalls).toBe(0);
        expect(repository.readRuntimeStateBatchCalls).toBe(6);
        expect(repository.readRuntimeStateBatchSelectors.flat().map((selector) => selector.namespace)).toEqual([
            'group-state:groups',
            'group-state:members',
            'group-state:presence-summaries',
            'group-state:sessions',
            'group-state:publication-grants',
            'group-state:groups'
        ]);
        expect(repository.maxRowsReturnedPerBatchSelection).toBe(groupCount);
    });

    it('target-reads only changed groups and omits groups deleted during full-list validation', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        for (const groupId of ['group-0', 'group-1', 'group-2']) {
            await putGroupFixture(groupRepository, createGroup(groupId));
            await groupRepository.putMember(
                createGroupMember(`principal-${groupId}`, 'active', groupId)
            );
        }
        repository.resetCounters();
        repository.onReadRuntimeStateBatch = async () => {
            if (repository.readRuntimeStateBatchCalls !== 4) {
                return;
            }
            repository.onReadRuntimeStateBatch = undefined;
            await groupRepository.putMember(
                createGroupMember('principal-new', 'active', 'group-0')
            );
            await groupRepository.putGroup({
                ...createGroup('group-0'),
                displayName: 'Changed',
                activeMemberCount: 2
            });
            await groupRepository.removeGroup(createGroup('group-1'));
        };

        const snapshots = await groupRepository.listSnapshots({
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        });

        expect(snapshots.map((snapshot) => snapshot.group.groupId)).toEqual([
            'group-0',
            'group-2'
        ]);
        expect(snapshots[0]).toMatchObject({
            group: { displayName: 'Changed' },
            members: expect.arrayContaining([
                expect.objectContaining({ principalId: 'principal-new' })
            ])
        });
        expect(repository.readRuntimeStateBatchCalls).toBe(7);
        expect(repository.findEntryCalls).toBe(0);
    });

    it('lists bounded group snapshot pages without scanning every group row', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const now = Date.now();
        const groupCount = 5;

        for (let index = 0; index < groupCount; index += 1) {
            const groupId = `group-${String(index).padStart(4, '0')}`;
            const principalId = `principal-${String(index).padStart(4, '0')}`;

            await putGroupFixture(groupRepository, createGroup(groupId));
            await groupRepository.putMember(
                createGroupMember(principalId, 'active', groupId)
            );
            await groupRepository.putPresenceSession(
                createGroupSession(principalId, `session-${index}`, {
                    groupId,
                    expiresAtEpochMs: now + 60_000
                })
            );
        }

        repository.resetCounters();
        const page = await groupRepository.listSnapshotsPage({
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        }, {
            limit: 2
        });

        expect(page.snapshots.map((snapshot) => snapshot.group.groupId)).toEqual([
            'group-0000',
            'group-0001'
        ]);
        expect(page.scannedGroupCount).toBe(2);
        expect(page.hasMore).toBe(true);
        expect(repository.findEntriesByPrefixPageCalls).toEqual([
            {
                namespace: 'group-state:groups',
                keyPrefix: 'app=app-1:ws=workspace-1:',
                afterKey: undefined,
                limit: 3
            }
        ]);
        expect(repository.readRuntimeStateBatchCalls).toBe(7);
        expect(repository.findEntryCalls).toBe(2);
        expect(repository.maxRowsReturnedPerBatchSelection).toBe(1);
    });

    it('fills bounded group snapshot pages after expired raw group rows are skipped', async () => {
        const repository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);

        await putGroupFixture(groupRepository, {
            ...createGroup('group-0000'),
            purgeAfterEpochMs: Date.now() - 1
        });
        await putGroupFixture(groupRepository, createGroup('group-0001'));
        await putGroupFixture(groupRepository, createGroup('group-0002'));
        await putGroupFixture(groupRepository, createGroup('group-0003'));

        const page = await groupRepository.listSnapshotsPage({
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        }, {
            limit: 2
        });

        expect(page.snapshots.map((snapshot) => snapshot.group.groupId)).toEqual([
            'group-0001',
            'group-0002'
        ]);
        expect(page.scannedGroupCount).toBe(2);
        expect(page.hasMore).toBe(true);
        expect(page.nextGroupKey).toBe('app=app-1:ws=workspace-1:group=group-0002');
    });

    it('omits groups deleted during page validation while retaining the scanned cursor', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        await putGroupFixture(groupRepository, createGroup('group-0000'));
        await putGroupFixture(groupRepository, createGroup('group-0001'));
        repository.onReadRuntimeStateBatch = async (selectors) => {
            if (!selectors.every((selector) => selector.kind === 'key')) {
                return;
            }
            repository.onReadRuntimeStateBatch = undefined;
            await groupRepository.removeGroup(createGroup('group-0000'));
        };

        const page = await groupRepository.listSnapshotsPage({
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        }, { limit: 2 });

        expect(page.snapshots.map((snapshot) => snapshot.group.groupId)).toEqual([
            'group-0001'
        ]);
        expect(page.scannedGroupCount).toBe(2);
        expect(page.nextGroupKey).toBe('app=app-1:ws=workspace-1:group=group-0001');
    });

    it('target-reads a group changed during exact-key page validation', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const group = createGroup('group-0000');
        await putGroupFixture(groupRepository, group);
        await groupRepository.putMember(
            createGroupMember('principal-0000', 'active', group.groupId)
        );
        repository.resetCounters();
        repository.onReadRuntimeStateBatch = async (selectors) => {
            if (!selectors.every((selector) => selector.kind === 'key')) {
                return;
            }
            repository.onReadRuntimeStateBatch = undefined;
            await groupRepository.putMember(
                createGroupMember('principal-new', 'active', group.groupId)
            );
            await groupRepository.putGroup({
                ...group,
                displayName: 'Changed',
                activeMemberCount: 2
            });
        };

        const page = await groupRepository.listSnapshotsPage({
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        }, { limit: 1 });

        expect(page.snapshots[0]).toMatchObject({
            group: { displayName: 'Changed' },
            members: expect.arrayContaining([
                expect.objectContaining({ principalId: 'principal-new' })
            ])
        });
        expect(repository.readRuntimeStateBatchCalls).toBe(5);
        expect(repository.findEntryCalls).toBe(1);
    });

    it('keeps paged group snapshot scans inside the exact workspace scope', async () => {
        const repository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);

        await putGroupFixture(groupRepository, createGroup('room-current'));
        await putGroupFixture(groupRepository, {
            ...createGroup('room-sibling'),
            workspaceId: 'workspace-10'
        });

        const page = await groupRepository.listSnapshotsPage({
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        }, {
            limit: 10
        });

        expect(page.snapshots.map((snapshot) => snapshot.group)).toEqual([
            expect.objectContaining({
                groupId: 'room-current',
                workspaceId: 'workspace-1'
            })
        ]);
        expect(page.scannedGroupCount).toBe(1);
        expect(page.hasMore).toBe(false);
    });

    it('lists group event pages with cursor order through dedicated event-store paging', async () => {
        const repository = new ObservedRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const ref = {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            groupId: 'group-1'
        };
        await groupRepository.appendEvent(createGroupEvent('evt-1', 1_000));
        await groupRepository.appendEvent(createGroupEvent('evt-2', 2_000));
        await groupRepository.appendEvent(createGroupEvent('evt-3', 3_000));

        const firstPage = await groupRepository.listEventPage(
            ref,
            readStateEventListQuery(new URLSearchParams('limit=2'))
        );
        const secondPage = await groupRepository.listEventPage(ref, {
            limit: 2,
            after: firstPage.nextCursor
        });
        const recentEvents = await groupRepository.listRecentEvents(ref, {
            limit: 2,
            after: firstPage.nextCursor
        });

        expect(firstPage.events.map((event) => event.eventId)).toEqual([
            'evt-1',
            'evt-2'
        ]);
        expect(firstPage.hasMore).toBe(true);
        expect(secondPage.events.map((event) => event.eventId)).toEqual([
            'evt-3'
        ]);
        expect(secondPage.hasMore).toBe(false);
        expect(recentEvents.map((event) => event.eventId)).toEqual([
            'evt-2',
            'evt-3'
        ]);
        expect(repository.findEntriesByPrefixCalls).toBe(0);
        expect(repository.findEntriesByPrefixPageCalls).toHaveLength(0);
    });

    it('preserves group event cursor order when snapshot versions diverge from timestamps', async () => {
        const repository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(repository);
        const ref = {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            groupId: 'group-1'
        };
        await groupRepository.appendEvent(
            createGroupEvent('evt-late-snapshot', 1_000, 30)
        );
        await groupRepository.appendEvent(
            createGroupEvent('evt-early-snapshot', 2_000, 10)
        );
        await groupRepository.appendEvent(
            createGroupEvent('evt-middle-snapshot', 3_000, 20)
        );

        const firstPage = await groupRepository.listEventPage(ref, { limit: 2 });
        const secondPage = await groupRepository.listEventPage(ref, {
            limit: 2,
            after: firstPage.nextCursor
        });

        expect(firstPage.events.map((event) => event.eventId)).toEqual([
            'evt-early-snapshot',
            'evt-middle-snapshot'
        ]);
        expect(firstPage.hasMore).toBe(true);
        expect(secondPage.events.map((event) => event.eventId)).toEqual([
            'evt-late-snapshot'
        ]);
        expect(secondPage.hasMore).toBe(false);
    });
});

function createClientPrincipal(principalId = 'principal-1'): ClientPrincipal {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        principalId,
        username: principalId,
        displayName: principalId,
        avatarUrl: null,
        authProvider: null,
        externalSubjectId: null,
        status: 'active',
        disabled: null,
        deleted: null,
        roles: ['member'],
        metadata: {},
        snapshotVersion: 3,
        profileVersion: 1,
        presenceVersion: 2,
        created: createAuditStamp(1),
        updated: createAuditStamp(2),
        lastSeenAtEpochMs: null
    };
}

function createClientInstance(
    clientInstanceId: string,
    principalId = 'principal-1'
): ClientInstance {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        principalId,
        clientInstanceId,
        status: 'active',
        revoked: null,
        platform: 'web',
        deviceLabel: null,
        appVersion: null,
        userAgent: null,
        capabilities: ['rtc'],
        registered: createAuditStamp(1),
        updated: createAuditStamp(2)
    };
}

function createClientSession(
    clientInstanceId: string,
    sessionId: string,
    overrides: Partial<
        Pick<
            ClientSession,
            | 'principalId'
            | 'generationId'
            | 'generationVersion'
            | 'presenceState'
            | 'connectionId'
            | 'authenticatedAtEpochMs'
            | 'connectedAtEpochMs'
            | 'lastHeartbeatAtEpochMs'
            | 'expiresAtEpochMs'
        >
    > = {}
): ClientSession {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        principalId: 'principal-1',
        clientInstanceId,
        sessionId,
        generationId: `generation-${sessionId}`,
        generationVersion: 10,
        status: 'active',
        presenceState: 'online',
        transport: 'ws',
        connectionId: null,
        authenticatedAtEpochMs: 10,
        connectedAtEpochMs: 20,
        lastHeartbeatAtEpochMs: 30,
        expiresAtEpochMs: Date.now() + 60_000,
        disconnectedAtEpochMs: null,
        disconnectReason: null,
        ...overrides
    };
}

interface ClientEventFixtureOptions {
    readonly eventType?: ClientEvent['eventType'];
    readonly snapshotVersion?: number;
}

function createClientEvent(
    eventId: string,
    occurredAtEpochMs: number,
    options: ClientEventFixtureOptions = {}
): ClientEvent {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        principalId: 'principal-1',
        eventId,
        eventType: options.eventType ?? 'session-connected',
        clientInstanceId: 'instance-a',
        sessionId: 'session-a',
        snapshotVersion: options.snapshotVersion ?? occurredAtEpochMs,
        occurredAtEpochMs,
        actor: { kind: 'service', serviceId: 'seed' },
        reason: null,
        traceId: null,
        requestId: null,
        payload: {}
    };
}

function createGroup(groupId = 'group-1'): Group {
    return createTestGroup({
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId,
        slug: groupId === 'group-1' ? 'party-1' : groupId,
        displayName: groupId === 'group-1' ? 'Party 1' : groupId,
        kind: 'party',
        joinMode: 'invite-only',
        activeMemberCount: 1,
        ownerPrincipalId: ownerPrincipalIdFor(groupId),
        snapshotVersion: 6,
        metadataVersion: 1,
        rosterVersion: 2,
        presenceVersion: 3,
        created: createAuditStamp(1),
        updated: createAuditStamp(2)
    });
}

function createGroupMember(
    principalId: string,
    status: GroupMember['status'],
    groupId = 'group-1'
): GroupMember {
    const updated = createAuditStamp(2);
    const role: GroupMember['role'] = principalId === ownerPrincipalIdFor(groupId)
        ? 'owner'
        : 'member';
    const base = {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId,
        principalId,
        role,
        joined: createAuditStamp(1),
        updated,
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null
    };
    switch (status) {
        case 'invited':
        case 'pending':
            return {
                ...base,
                status,
                joined: null,
                left: null,
                removed: null,
                banned: null
            };
        case 'active':
            return { ...base, status, left: null, removed: null, banned: null };
        case 'left':
            return { ...base, status, left: updated, removed: null, banned: null };
        case 'removed':
            return { ...base, status, left: null, removed: updated, banned: null };
        case 'banned':
            return { ...base, status, left: null, removed: null, banned: updated };
    }
}

async function putGroupFixture(
    repository: GroupStateRepository,
    group: Group
): Promise<void> {
    await repository.putGroup(group);
    await repository.putMember(createGroupOwner(group));
}

function createGroupOwner(group: Group): GroupMember {
    return {
        applicationId: group.applicationId,
        workspaceId: group.workspaceId,
        groupId: group.groupId,
        principalId: group.ownerPrincipalId,
        role: 'owner',
        status: 'active',
        joined: createAuditStamp(1),
        updated: createAuditStamp(2),
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null,
        left: null,
        removed: null,
        banned: null
    };
}

function ownerPrincipalIdFor(groupId: string): string {
    if (groupId === 'group-1' || groupId === 'group-delete') {
        return 'principal-a';
    }
    const paged = /^group-(\d{4})$/.exec(groupId);
    if (paged) {
        return `principal-${paged[1]}`;
    }
    if (/^group-\d$/.test(groupId)) {
        return `principal-${groupId}`;
    }
    return `owner-${groupId}`;
}

function createGroupSession(
    principalId: string,
    sessionId: string,
    overrides: Readonly<{
        groupId?: string;
        generationId?: string;
        generationVersion?: number;
        connectedAtEpochMs?: number;
        lastHeartbeatAtEpochMs?: number;
        expiresAtEpochMs?: number;
        disconnected?: Readonly<{ atEpochMs: number; reason: string; }>;
    }> = {}
): GroupPresenceSession {
    const connectedAtEpochMs = overrides.connectedAtEpochMs ?? 10;
    const base = {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId: overrides.groupId ?? 'group-1',
        principalId,
        sessionId,
        generationId: overrides.generationId ?? `generation-${sessionId}`,
        connectionGenerationId: overrides.generationId ?? `generation-${sessionId}`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: overrides.generationVersion ?? connectedAtEpochMs,
        connectedAtEpochMs,
        lastHeartbeatAtEpochMs: overrides.lastHeartbeatAtEpochMs ?? 20,
        expiresAtEpochMs: overrides.expiresAtEpochMs ?? Date.now() + 60_000
    };
    if (overrides.disconnected !== undefined) {
        return {
            ...base,
            status: 'disconnected',
            disconnectedAtEpochMs: overrides.disconnected.atEpochMs,
            disconnectReason: overrides.disconnected.reason
        };
    }
    return {
        ...base,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
}

function createGroupPresenceSummary(
    groupId: string,
    activeSessions: readonly GroupPresenceSession[],
    presenceRevision: number
): GroupPresenceSummary {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId,
        causalRevision: {
            groupRevision: 1,
            presenceRevision
        },
        activePrincipalIds: [...new Set(activeSessions.map((session) => session.principalId))],
        activeSessionIds: activeSessions.map((session) => session.sessionId),
        activeSessions,
        activePrincipalCount: new Set(
            activeSessions.map((session) => session.principalId)
        ).size,
        activeSessionCount: activeSessions.length,
        computedAtEpochMs: 30
    };
}

function createGroupEvent(
    eventId: string,
    occurredAtEpochMs: number,
    snapshotVersion = occurredAtEpochMs
): GroupEvent {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId: 'group-1',
        eventId,
        eventType: 'session-connected',
        snapshotVersion,
        causalRevision: {
            groupRevision: snapshotVersion,
            presenceRevision: snapshotVersion
        },
        occurredAtEpochMs,
        actor: { kind: 'service', serviceId: 'seed' },
        reason: null,
        traceId: null,
        requestId: null,
        payload: {}
    };
}

function createAuditStamp(atEpochMs: number): AuditStamp {
    return {
        atEpochMs,
        actor: { kind: 'service', serviceId: 'seed' },
        reason: null,
        traceId: null,
        requestId: null
    };
}

interface PrefixPageRead extends RuntimeStateEntryPageOptions {
    readonly namespace: string;
    readonly keyPrefix: string;
}

class ObservedRuntimeStateRepository extends FakeRuntimeStateRepository {
    findEntryCalls = 0;
    findEntriesByPrefixCalls = 0;
    readonly readRuntimeStateBatchSelectors: RuntimeStateReadBatchSelector[][] = [];
    readonly findEntriesByPrefixPageCalls: PrefixPageRead[] = [];
    maxRowsReturnedPerBatchSelection = 0;
    afterNextSelection?: () => Promise<void>;
    onReadRuntimeStateBatch?: (
        selectors: readonly RuntimeStateReadBatchSelector[]
    ) => Promise<void>;

    get readRuntimeStateBatchCalls(): number {
        return this.readRuntimeStateBatchSelectors.length;
    }

    override findEntry(namespace: string, key: string): Promise<RuntimeStateEntry | undefined> {
        this.findEntryCalls += 1;
        return super.findEntry(namespace, key);
    }

    override async readRuntimeStateBatch(
        selectors: readonly RuntimeStateReadBatchSelector[]
    ): Promise<readonly RuntimeStateReadBatchSelection[]> {
        this.readRuntimeStateBatchSelectors.push([...selectors]);
        await this.onReadRuntimeStateBatch?.(selectors);
        const selections = await super.readRuntimeStateBatch(selectors);
        const afterSelection = this.afterNextSelection;
        this.afterNextSelection = undefined;
        await afterSelection?.();
        this.maxRowsReturnedPerBatchSelection = Math.max(
            this.maxRowsReturnedPerBatchSelection,
            ...selections.map((selection) => selection.entries.length)
        );
        return selections;
    }

    override findEntriesByPrefix(
        namespace: string,
        keyPrefix: string
    ): Promise<readonly RuntimeStateEntry[]> {
        this.findEntriesByPrefixCalls += 1;
        return super.findEntriesByPrefix(namespace, keyPrefix);
    }

    override findEntriesByPrefixPage(
        namespace: string,
        keyPrefix: string,
        options: RuntimeStateEntryPageOptions
    ): Promise<readonly RuntimeStateEntry[]> {
        this.findEntriesByPrefixPageCalls.push({ namespace, keyPrefix, ...options });
        return super.findEntriesByPrefixPage(namespace, keyPrefix, options);
    }

    resetCounters(): void {
        this.findEntryCalls = 0;
        this.findEntriesByPrefixCalls = 0;
        this.readRuntimeStateBatchSelectors.length = 0;
        this.maxRowsReturnedPerBatchSelection = 0;
        this.findEntriesByPrefixPageCalls.length = 0;
    }
}
