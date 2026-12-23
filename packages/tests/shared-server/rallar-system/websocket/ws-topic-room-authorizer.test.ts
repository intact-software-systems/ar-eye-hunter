import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createGroupStateService } from '@shared-server/rallar-system/group-state/group-state-service.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { createCachedGroupStateService } from '@shared-server/rallar-system/group-state/snapshot/cached-group-state-service.ts';
import { createGroupStateSnapshotReadThroughCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-snapshot-read-through-cache.ts';
import type {
    RallarServerWsRoomAuthorizationAllowed,
    RallarServerWsRoomAuthorizationInput
} from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { createTestPrincipalGroupList } from '@shared-test/shared-server/create-test-principal-group-list.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import {
    newALBroadcastMessage,
    newALEventRoute,
    newALMulticastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { readGroupVersion } from '@shared/api/group-client-views.ts';
import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata } from '@shared/api/group-director.ts';
import { GROUP_LIFECYCLE_STATES } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupPresenceSummary, GroupSnapshot } from '@shared/api/group-types.ts';
import { findGroupStateSnapshotByRef } from '@shared/repository/group-state-snapshots-repository.ts';

import { configureTestCacheRepositories } from '../../../configure-test-cache-repositories.ts';
import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    createGroupSnapshot,
    createTestGroupRoomWsAuthorizer,
    withGroupStatus,
    withMemberStatus,
    withoutActiveSessions
} from './ws-topic-room-authorizer-fixture.ts';

describe('createGroupRoomWsAuthorizer', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('authorizes multicast messages using target groupRef without an external resolver', async () => {
        const workspaceB = createGroupSnapshot({
            groupId: 'shared-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 1
        });
        const authorizer = createTestGroupRoomWsAuthorizer({
            readGroupSnapshot: (ref) => ref.workspaceId === 'workspace-b' ? workspaceB : undefined
        });
        const message = {
            ...newALMulticastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'session-b',
                    route: newALEventRoute('room.chat', 'shared-room', 'msg-1'),
                    groupRef: workspaceB.group,
                    typeId: 'chat.message.v1',
                    resource: { text: 'workspace-b' }
                }
            )
        };

        const decision = await Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: 'shared-room',
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1'
        }));

        expect(decision).toEqual(authorizedDecision(workspaceB, message, 'session-b'));
    });

    it('authorizes room broadcasts using target groupRef without an external resolver', async () => {
        const workspaceB = createGroupSnapshot({
            groupId: 'shared-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 1
        });
        const authorizer = createTestGroupRoomWsAuthorizer({
            readGroupSnapshot: (ref) => ref.workspaceId === 'workspace-b' ? workspaceB : undefined
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-b',
                route: newALEventRoute('room.chat', 'shared-room', 'msg-1'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'workspace-b' },
                options: {
                    groupRef: workspaceB.group
                }
            }
        );

        const decision = await Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: 'shared-room',
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1'
        }));

        expect(decision).toEqual(authorizedDecision(workspaceB, message, 'session-b'));
    });

    it('narrows the audience of a principal broadcast to the live sessions of that principal in the room', async () => {
        const base = createGroupSnapshot({
            groupId: 'principal-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-a', 'session-b', 'session-c'],
            snapshotVersion: 2
        });
        const secondSession = { ...base.activeSessions[0]!, sessionId: 'session-a-2', generationId: 'generation-session-a-2' };
        const snapshot = { ...base, activeSessions: [...base.activeSessions, secondSession] };
        const authorizer = createTestGroupRoomWsAuthorizer({ readGroupSnapshot: () => snapshot });
        const message: ALMessage = {
            ...newALBroadcastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'session-b',
                route: newALEventRoute('room.chat', 'principal-room', 'msg-principal'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: {},
                options: {
                    groupRef: snapshot.group
                }
            }),
            targets: {
                mode: 'broadcast',
                scope: 'principal',
                groupRef: snapshot.group,
                principalRef: { applicationId: 'app-1', workspaceId: 'workspace-b', principalId: 'session-a' }
            }
        };

        const decision = await Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: 'principal-room',
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1'
        }));

        expect(decision).toEqual({
            authorized: true,
            audience: {
                targets: message.targets,
                sessions: [snapshot.activeSessions[0], secondSession],
                snapshotVersion: 2,
                recipientConnectionGenerationIds: {}
            },
            senderPrincipalId: 'session-b'
        });
    });

    it('narrows the audience of a room broadcast with a fixed list to the listed live sessions in the room', async () => {
        const snapshot = createGroupSnapshot({
            groupId: 'listed-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-a', 'session-b', 'session-c'],
            snapshotVersion: 2
        });
        const authorizer = createTestGroupRoomWsAuthorizer({ readGroupSnapshot: () => snapshot });
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'session-a',
            route: newALEventRoute('room.chat', 'listed-room', 'msg-listed'),
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: {},
            options: {
                groupRef: snapshot.group
            }
        });
        const listed: ALMessage = {
            ...message,
            targets: { mode: 'broadcast', scope: 'room', groupRef: snapshot.group, recipientPeerIds: ['session-c', 'outsider'] }
        };

        const decision = await Promise.resolve(authorizer({
            message: listed,
            topic: { participation: 'members' },
            roomId: 'listed-room',
            senderId: 'session-a',
            topicId: 'room.chat',
            typeId: 'chat.message.v1'
        }));

        expect(decision).toEqual({
            authorized: true,
            audience: { targets: listed.targets, sessions: [snapshot.activeSessions[2]], snapshotVersion: 2, recipientConnectionGenerationIds: {} },
            senderPrincipalId: 'session-a'
        });
    });

    it('narrows the audience of a group-leader room send to the appointed director session in the room', async () => {
        const snapshot = withDirector(createLeaderRoomSnapshot(), 'session-c');
        const authorizer = createTestGroupRoomWsAuthorizer({ readGroupSnapshot: () => snapshot });
        const message = leaderRoomMessage(snapshot, 'session-a');

        const decision = await Promise.resolve(authorizer(leaderAuthorizationInput(message)));

        expect(decision).toEqual({
            authorized: true,
            audience: { targets: message.targets, sessions: [snapshot.activeSessions[2]], snapshotVersion: 2, recipientConnectionGenerationIds: {} },
            senderPrincipalId: 'session-a'
        });
    });

    it.each(
        [
            { situation: 'no director is appointed', director: undefined, sender: 'session-a', targets: { mode: 'broadcast', scope: 'room' } },
            {
                situation: 'the director has no live session in the room',
                director: 'session-gone',
                sender: 'session-a',
                targets: { mode: 'broadcast', scope: 'room' }
            },
            { situation: 'the director sent it', director: 'session-c', sender: 'session-c', targets: { mode: 'broadcast', scope: 'room' } },
            {
                situation: 'its fixed list omits the director',
                director: 'session-c',
                sender: 'session-a',
                targets: { mode: 'broadcast', scope: 'room', recipientPeerIds: ['session-b'] }
            },
            {
                situation: 'it excepts the director',
                director: 'session-c',
                sender: 'session-a',
                targets: { mode: 'broadcast', scope: 'room', exceptPeerIds: ['session-c'] }
            },
            {
                situation: 'the principal it names is not the director\'s',
                director: 'session-c',
                sender: 'session-a',
                targets: {
                    mode: 'broadcast',
                    scope: 'principal',
                    principalRef: { applicationId: 'app-1', workspaceId: 'workspace-b', principalId: 'session-b' }
                }
            },
            {
                situation: 'its frozen multicast audience omits the director',
                director: 'session-c',
                sender: 'session-a',
                targets: { mode: 'multicast', recipientPeerIds: ['session-a', 'session-b'], snapshotVersion: 2 }
            }
        ] as const
    )('refuses a group-leader room send no-leader when $situation', async ({ director, sender, targets }) => {
        const room = createLeaderRoomSnapshot();
        const snapshot = director === undefined ? room : withDirector(room, director);
        const authorizer = createTestGroupRoomWsAuthorizer({ readGroupSnapshot: () => snapshot });
        const base = leaderRoomMessage(snapshot, sender);
        const message: ALMessage = { ...base, targets: { ...targets, groupRef: snapshot.group } };

        const decision = await Promise.resolve(authorizer({ ...leaderAuthorizationInput(message), senderId: sender }));

        expect(decision).toEqual({
            authorized: false,
            reason: 'no-leader',
            logMessage: 'Rejected room message for leader-room: no-leader: the room has no active leader inside the audience the send names.',
            serverSnapshotVersion: 2
        });
    });

    it('a granted topic decides on the publication authority it reads instead of the snapshot, a members topic on the snapshot', async () => {
        const room = createLeaderRoomSnapshot();
        const snapshot: GroupSnapshot = {
            ...room,
            publicationGrants: ['session-a', 'session-b', 'session-c'].map((principalId) => ({
                applicationId: room.group.applicationId,
                workspaceId: room.group.workspaceId,
                groupId: room.group.groupId,
                principalId,
                topics: { 'room.command': { publish: principalId === 'session-a', subscribe: true } },
                updated: room.group.updated
            }))
        };
        const granted = createTestGroupRoomWsAuthorizer({
            readGroupSnapshot: () => Promise.reject(new Error('A granted topic reads its publication authority.')),
            readPublicationAuthority: async (_ref, topicId) => ({
                snapshot,
                subscriptions: [{
                    sessionId: 'session-b',
                    principalId: 'session-b',
                    topicId,
                    connectionGenerationId: 'client-generation-b',
                    leaseExpiresAtEpochMs: Date.now() + 120_000
                }],
                liveSessionGenerations: { 'session-b': ['client-generation-b'] }
            })
        });
        const members = createTestGroupRoomWsAuthorizer({ readGroupSnapshot: () => snapshot });
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'session-a',
            route: newALEventRoute('room.command', 'leader-room', 'msg-granted'),
            scope: 'room',
            typeId: 'command.v1',
            resource: {},
            options: {
                groupRef: snapshot.group
            }
        });
        const input = { ...leaderAuthorizationInput(message), senderId: 'session-a' };

        const grantedDecision = await Promise.resolve(granted({ ...input, topic: { participation: 'granted', serverProducerIds: [] } }));
        const membersDecision = await Promise.resolve(members(input));

        expect(grantedDecision).toEqual({
            authorized: true,
            audience: {
                targets: message.targets,
                sessions: [snapshot.activeSessions[1]],
                snapshotVersion: 2,
                recipientConnectionGenerationIds: { 'session-b': 'client-generation-b' }
            },
            senderPrincipalId: 'session-a'
        });
        expect(membersDecision).toEqual(authorizedDecision(snapshot, message, 'session-a'));
    });

    it('refuses a group-leader room send no-leader when the director\'s presence lease has expired', async () => {
        const room = withDirector(createLeaderRoomSnapshot(), 'session-c');
        const snapshot = {
            ...room,
            activeSessions: room.activeSessions.map((session) => session.sessionId === 'session-c' ? { ...session, expiresAtEpochMs: 1 } : session)
        };
        const authorizer = createTestGroupRoomWsAuthorizer({ readGroupSnapshot: () => snapshot });

        const decision = await Promise.resolve(authorizer(leaderAuthorizationInput(leaderRoomMessage(snapshot, 'session-a'))));

        expect(decision).toMatchObject({ authorized: false, reason: 'no-leader' });
    });

    it('hydrates a cold group snapshot cache from durable state before authorizing', async () => {
        configureTestCacheRepositories();

        const runtimeRepository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(runtimeRepository);
        const group = createGroupSnapshot({
            groupId: 'shared-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 3
        });
        await putDurableSnapshot(groupRepository, group);

        const readThroughCache = createGroupStateSnapshotReadThroughCache({
            groupsRepository: groupRepository
        });
        const authorizer = createTestGroupRoomWsAuthorizer({
            readGroupSnapshot: async (ref, input) =>
                await readThroughCache.findOrLoadByRef(ref, {
                    minSnapshotVersion: input.minSnapshotVersion
                })
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-b',
                route: newALEventRoute('room.chat', 'shared-room', 'msg-1'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'cold cache' },
                options: {
                    groupRef: group.group,
                    minSnapshotVersion: 3
                }
            }
        );

        expect(findGroupStateSnapshotByRef(group.group)).toBeUndefined();

        const decision = await Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: 'shared-room',
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1',
            minSnapshotVersion: 3
        }));

        expect(decision).toEqual(authorizedDecision(group, message, 'session-b'));
        expect(findGroupStateSnapshotByRef(group.group)?.group.snapshotVersion).toBe(3);
    });

    it('refreshes a stale cached group snapshot when the message requires a newer version', async () => {
        configureTestCacheRepositories();

        const runtimeRepository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(runtimeRepository);
        const staleGroup = createGroupSnapshot({
            groupId: 'shared-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 1
        });
        const currentGroup = createGroupSnapshot({
            groupId: 'shared-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 4
        });
        const readThroughCache = createGroupStateSnapshotReadThroughCache({
            groupsRepository: groupRepository
        });
        await putDurableSnapshot(groupRepository, staleGroup);
        expect(await readThroughCache.findOrLoadByRef(staleGroup.group)).toEqual({
            ...staleGroup,
            causalRevision: { groupRevision: 1, presenceRevision: 1 }
        });
        expect(
            findGroupStateSnapshotByRef(staleGroup.group)?.group.snapshotVersion
        ).toBe(1);
        await putDurableSnapshot(groupRepository, currentGroup);

        const authorizer = createTestGroupRoomWsAuthorizer({
            readGroupSnapshot: async (ref, input) =>
                await readThroughCache.findOrLoadByRef(ref, {
                    minSnapshotVersion: input.minSnapshotVersion
                })
        });
        const message = {
            ...newALMulticastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'session-b',
                    route: newALEventRoute('room.chat', 'shared-room', 'msg-2'),
                    groupRef: currentGroup.group,
                    typeId: 'chat.message.v1',
                    resource: { text: 'refresh stale cache' },
                    options: {
                        minSnapshotVersion: 4
                    }
                }
            )
        };

        const decision = await Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: 'shared-room',
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1',
            minSnapshotVersion: 4
        }));

        expect(decision).toEqual(authorizedDecision(currentGroup, message, 'session-b'));
        expect(
            findGroupStateSnapshotByRef(currentGroup.group)?.group.snapshotVersion
        ).toBe(4);
    });

    it('refreshes a warm snapshot and fences a sender whose embedded session has expired', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(0);
        configureTestCacheRepositories();

        const runtimeRepository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(runtimeRepository);
        const group = createGroupSnapshot({
            groupId: 'shared-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 3,
            expiresAtEpochMs: 1_000
        });
        const readThroughCache = createGroupStateSnapshotReadThroughCache({
            groupsRepository: groupRepository
        });
        await putDurableSnapshot(groupRepository, group);
        await expect(readThroughCache.findOrLoadByRef(group.group)).resolves.toEqual({
            ...group,
            causalRevision: { groupRevision: 3, presenceRevision: 3 }
        });

        vi.setSystemTime(1_001);

        const authorizer = createTestGroupRoomWsAuthorizer({
            readGroupSnapshot: async (ref, input) =>
                await readThroughCache.findOrLoadByRef(ref, {
                    minSnapshotVersion: input.minSnapshotVersion
                })
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-b',
                route: newALEventRoute('room.chat', 'shared-room', 'msg-1'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'expired session' },
                options: {
                    groupRef: group.group
                }
            }
        );

        await expect(Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: 'shared-room',
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1'
        }))).resolves.toMatchObject({
            authorized: false,
            reason: 'membership-fenced',
            logMessage: expect.stringContaining('member-not-active')
        });
        expect(findGroupStateSnapshotByRef(group.group)?.activeSessions).toEqual([]);
    });

    it('fences room sends when a summary session is stale behind an authoritative disconnect', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        configureTestCacheRepositories();

        const runtimeRepository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(runtimeRepository);
        const group = createGroupSnapshot({
            groupId: 'stale-disconnect-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 3
        });
        await putDurableSnapshot(groupRepository, group);
        const readThroughCache = createGroupStateSnapshotReadThroughCache({
            groupsRepository: groupRepository
        });
        await expect(readThroughCache.findOrLoadByRef(group.group)).resolves
            .toMatchObject({ activeSessions: [{ sessionId: 'session-b' }] });
        const stored = await groupRepository.findPresenceEntry({
            ...group.group,
            sessionId: 'session-b'
        });
        if (!stored) {
            throw new Error('Expected persisted room session');
        }
        expect(
            await groupRepository.updatePresence({
                ...stored.value,
                status: 'disconnected',
                disconnectedAtEpochMs: 1_000,
                disconnectReason: 'client-disconnect'
            }, stored.entry.revision)
        ).toMatchObject({ status: 'applied' });

        const durableService = createGroupStateService({
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            runtimeRepository,
            groupStateEventStore: runtimeRepository.groupStateEventStore,
            serviceId: 'ws-room-authorizer-test',
            readPlannedLayoutRow: async () => null,
            readAcceptedLayoutRow: async () => null
        });
        const currentService = createCachedGroupStateService({
            durable: durableService,
            cache: {
                findOrLoadByRef: (ref, options) => readThroughCache.findOrLoadByRef(ref, options),
                observe: (snapshot) => readThroughCache.observe(snapshot),
                takeCurrentRead: (ref, readCurrent) => readThroughCache.takeCurrentRead(ref, readCurrent)
            },
            current: durableService,
            principalGroups: createTestPrincipalGroupList(groupRepository)
        });
        const authorizer = createTestGroupRoomWsAuthorizer({
            readGroupSnapshot: (ref) => currentService.readCurrentSnapshot(ref)
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-b',
                route: newALEventRoute('room.chat', group.group.groupId, 'msg-stale-disconnect'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'stale disconnect' },
                options: { groupRef: group.group }
            }
        );

        await expect(Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: group.group.groupId,
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1'
        }))).resolves.toMatchObject({
            authorized: false,
            reason: 'membership-fenced',
            logMessage: expect.stringContaining('member-not-active')
        });
        expect(readThroughCache.peek(group.group)?.activeSessions).toHaveLength(0);
    });

    it('denies halted application data without reading pre-activation policy', async () => {
        const snapshot = createGroupSnapshot({
            groupId: 'halted-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 3
        });
        for (const lifecycleState of GROUP_LIFECYCLE_STATES) {
            for (const preActivationAppData of ['allowed', 'blocked-until-active'] as const) {
                const haltedSnapshot: GroupSnapshot = {
                    ...snapshot,
                    group: {
                        ...snapshot.group,
                        lifecycleState,
                        transportState: 'halted'
                    }
                };
                const authorizer = createTestGroupRoomWsAuthorizer({
                    readGroupSnapshot: () => haltedSnapshot,
                    readPreActivationAppData: () => {
                        throw new Error(
                            `Halted application data must not read ${preActivationAppData} policy.`
                        );
                    }
                });
                const message = newALBroadcastMessage(
                    {
                        createdAtEpochMs: Date.now(),
                        senderId: 'session-b',
                        route: newALEventRoute('room.chat', haltedSnapshot.group.groupId, `msg-halted-${lifecycleState}-${preActivationAppData}`),
                        scope: 'room',
                        typeId: 'chat.message.v1',
                        resource: { text: 'halted' },
                        options: { groupRef: haltedSnapshot.group }
                    }
                );

                await expect(Promise.resolve(authorizer({
                    message,
                    topic: { participation: 'members' },
                    roomId: haltedSnapshot.group.groupId,
                    senderId: 'session-b',
                    topicId: 'room.chat',
                    typeId: 'chat.message.v1'
                }))).resolves.toMatchObject({
                    authorized: false,
                    reason: 'unauthorized'
                });
            }
        }
    });

    it('allows CRDT while transport is halted without reading pre-activation policy', async () => {
        const snapshot = createGroupSnapshot({
            groupId: 'halted-crdt-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 3
        });
        const haltedSnapshot: GroupSnapshot = {
            ...snapshot,
            group: { ...snapshot.group, transportState: 'halted' }
        };
        const authorizer = createTestGroupRoomWsAuthorizer({
            readGroupSnapshot: () => haltedSnapshot,
            readPreActivationAppData: () => {
                throw new Error('CRDT transport must not read pre-activation policy.');
            }
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-b',
                route: newALEventRoute('room.crdt', haltedSnapshot.group.groupId, 'msg-halted-crdt'),
                scope: 'room',
                typeId: 'crdt.update.v1',
                resource: { update: 'halted document' },
                options: { groupRef: haltedSnapshot.group }
            }
        );

        await expect(Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: haltedSnapshot.group.groupId,
            senderId: 'session-b',
            topicId: 'room.crdt',
            typeId: 'crdt.update.v1'
        }))).resolves.toEqual(authorizedDecision(haltedSnapshot, message, 'session-b'));
    });

    it('rejects archived and deleted room messages with lifecycle policy details', async () => {
        for (const status of ['archived', 'deleted'] as const) {
            const group = createGroupSnapshot({
                groupId: `shared-room-${status}`,
                applicationId: 'app-1',
                workspaceId: 'workspace-b',
                sessionIds: ['session-b'],
                snapshotVersion: 3
            });
            const snapshot: GroupSnapshot = {
                ...group,
                group: withGroupStatus(group.group, status)
            };
            const authorizer = createTestGroupRoomWsAuthorizer({
                readGroupSnapshot: () => snapshot
            });
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'session-b',
                    route: newALEventRoute('room.chat', snapshot.group.groupId, `msg-${status}`),
                    scope: 'room',
                    typeId: 'chat.message.v1',
                    resource: { text: status },
                    options: { groupRef: snapshot.group }
                }
            );

            const decision = await Promise.resolve(authorizer({
                message,
                topic: { participation: 'members' },
                roomId: snapshot.group.groupId,
                senderId: 'session-b',
                topicId: 'room.chat',
                typeId: 'chat.message.v1'
            }));

            expect(decision).toMatchObject({
                authorized: false,
                reason: 'unauthorized',
                logMessage: expect.stringContaining(`group-${status}`)
            });
        }
    });

    it('fences missing live sessions and blocked members with stable policy details', async () => {
        const cases = [
            {
                name: 'missing-session',
                snapshot: withoutActiveSessions(
                    createGroupSnapshot({
                        groupId: 'room-missing-session',
                        applicationId: 'app-1',
                        workspaceId: 'workspace-b',
                        sessionIds: ['session-b'],
                        snapshotVersion: 3
                    })
                ),
                expectedCode: 'member-not-active'
            },
            {
                name: 'removed-member',
                snapshot: withMemberStatus(
                    createGroupSnapshot({
                        groupId: 'room-removed-member',
                        applicationId: 'app-1',
                        workspaceId: 'workspace-b',
                        sessionIds: ['session-b'],
                        snapshotVersion: 3
                    }),
                    'removed'
                ),
                expectedCode: 'member-removed'
            },
            {
                name: 'banned-member',
                snapshot: withMemberStatus(
                    createGroupSnapshot({
                        groupId: 'room-banned-member',
                        applicationId: 'app-1',
                        workspaceId: 'workspace-b',
                        sessionIds: ['session-b'],
                        snapshotVersion: 3
                    }),
                    'banned'
                ),
                expectedCode: 'member-banned'
            }
        ] as const;

        for (const { name, snapshot, expectedCode } of cases) {
            const authorizer = createTestGroupRoomWsAuthorizer({
                readGroupSnapshot: () => snapshot,
                nowEpochMs: () => 1
            });
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'session-b',
                    route: newALEventRoute('room.chat', snapshot.group.groupId, `msg-${name}`),
                    scope: 'room',
                    typeId: 'chat.message.v1',
                    resource: { text: name },
                    options: { groupRef: snapshot.group }
                }
            );

            const decision = await Promise.resolve(authorizer({
                message,
                topic: { participation: 'members' },
                roomId: snapshot.group.groupId,
                senderId: 'session-b',
                topicId: 'room.chat',
                typeId: 'chat.message.v1'
            }));

            expect(decision).toMatchObject({
                authorized: false,
                reason: 'membership-fenced',
                logMessage: expect.stringContaining(expectedCode)
            });
        }
    });

    it('refreshes stale snapshots and fences banned members without a live session', async () => {
        configureTestCacheRepositories();

        const runtimeRepository = new FakeRuntimeStateRepository();
        const groupRepository = createTestGroupStateRepository(runtimeRepository);
        const staleGroup = createGroupSnapshot({
            groupId: 'shared-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 1
        });
        const currentGroup = withMemberStatus(
            createGroupSnapshot({
                groupId: 'shared-room',
                applicationId: 'app-1',
                workspaceId: 'workspace-b',
                sessionIds: ['session-b'],
                snapshotVersion: 4
            }),
            'banned'
        );
        const readThroughCache = createGroupStateSnapshotReadThroughCache({
            groupsRepository: groupRepository
        });
        await putDurableSnapshot(groupRepository, staleGroup);
        await expect(readThroughCache.findOrLoadByRef(staleGroup.group)).resolves.toEqual({
            ...staleGroup,
            causalRevision: { groupRevision: 1, presenceRevision: 1 }
        });
        await putDurableSnapshot(groupRepository, currentGroup);

        const authorizer = createTestGroupRoomWsAuthorizer({
            readGroupSnapshot: async (ref, input) =>
                await readThroughCache.findOrLoadByRef(ref, {
                    minSnapshotVersion: input.minSnapshotVersion
                })
        });
        const message = {
            ...newALMulticastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'session-b',
                    route: newALEventRoute('room.chat', 'shared-room', 'msg-banned'),
                    groupRef: currentGroup.group,
                    typeId: 'chat.message.v1',
                    resource: { text: 'refresh banned member' },
                    options: {
                        minSnapshotVersion: 4
                    }
                }
            )
        };

        const decision = await Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: 'shared-room',
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1',
            minSnapshotVersion: 4
        }));

        expect(decision).toMatchObject({
            authorized: false,
            reason: 'membership-fenced',
            logMessage: expect.stringContaining('member-not-active'),
            serverSnapshotVersion: 4
        });
        expect(findGroupStateSnapshotByRef(currentGroup.group)?.group.snapshotVersion).toBe(
            4
        );
    });

    it('returns a stable denial when a scoped target does not match the available snapshot', async () => {
        const workspaceA = createGroupSnapshot({
            groupId: 'shared-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-a',
            sessionIds: ['session-a'],
            snapshotVersion: 1
        });
        const workspaceB = createGroupSnapshot({
            groupId: 'shared-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 1
        });
        const authorizer = createTestGroupRoomWsAuthorizer({
            readGroupSnapshot: () => workspaceA
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-b',
                route: newALEventRoute('room.chat', 'shared-room', 'msg-scope'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'wrong scope' },
                options: {
                    groupRef: workspaceB.group
                }
            }
        );

        const decision = await Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: 'shared-room',
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1'
        }));

        expect(decision).toMatchObject({
            authorized: false,
            reason: 'unauthorized',
            logMessage: expect.stringContaining('scope')
        });
    });

    it('holds a send stamped beyond the cached roster as not-yet-in-sync with the server snapshot version', async () => {
        const snapshot = createGroupSnapshot({
            groupId: 'roster-behind-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 3
        });
        const authorizer = createTestGroupRoomWsAuthorizer({ readGroupSnapshot: () => snapshot });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-b',
                route: newALEventRoute('room.chat', snapshot.group.groupId, 'msg-roster-behind'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'roster behind' },
                options: { groupRef: snapshot.group, minSnapshotVersion: 3, rosterVersion: 2 }
            }
        );

        const decision = await Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: snapshot.group.groupId,
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1',
            minSnapshotVersion: 3,
            rosterVersion: 2
        }));

        expect(decision).toEqual({
            authorized: false,
            reason: 'not-yet-in-sync',
            logMessage: 'Room roster-behind-room cache roster version 1 is older than required roster version 2',
            serverSnapshotVersion: 3
        });
    });

    it('holds a roster-stamped send as not-yet-in-sync while the room cache is missing', async () => {
        const group = createGroupSnapshot({
            groupId: 'roster-missing-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 3
        }).group;
        const authorizer = createTestGroupRoomWsAuthorizer({ readGroupSnapshot: () => undefined });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-b',
                route: newALEventRoute('room.chat', group.groupId, 'msg-roster-missing'),
                groupRef: group,
                typeId: 'chat.message.v1',
                resource: { text: 'roster missing' },
                options: { rosterVersion: 2 }
            }
        );

        const decision = await Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: group.groupId,
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1',
            rosterVersion: 2
        }));

        expect(decision).toEqual({
            authorized: false,
            reason: 'not-yet-in-sync',
            logMessage: 'Room roster-missing-room cache is missing; requires roster version 2'
        });
    });

    it('fences a sender removed from the roster it was stamped with', async () => {
        const snapshot = withRosterVersion(
            withMemberStatus(
                createGroupSnapshot({
                    groupId: 'roster-removed-room',
                    applicationId: 'app-1',
                    workspaceId: 'workspace-b',
                    sessionIds: ['session-b'],
                    snapshotVersion: 4
                }),
                'removed'
            ),
            2
        );
        const authorizer = createTestGroupRoomWsAuthorizer({ readGroupSnapshot: () => snapshot });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-b',
                route: newALEventRoute('room.chat', snapshot.group.groupId, 'msg-roster-removed'),
                groupRef: snapshot.group,
                typeId: 'chat.message.v1',
                resource: { text: 'removed at the stamp' },
                options: { minSnapshotVersion: 4, rosterVersion: 2 }
            }
        );

        const decision = await Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: snapshot.group.groupId,
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1',
            minSnapshotVersion: 4,
            rosterVersion: 2
        }));

        expect(decision).toEqual({
            authorized: false,
            reason: 'membership-fenced',
            logMessage: 'Rejected room message for roster-removed-room: membership-fenced: member-removed: Group member has been removed.',
            serverSnapshotVersion: 4
        });
    });

    it('authorizes an active member whose cached roster is at or beyond the stamp', async () => {
        const snapshot = withRosterVersion(
            createGroupSnapshot({
                groupId: 'roster-current-room',
                applicationId: 'app-1',
                workspaceId: 'workspace-b',
                sessionIds: ['session-b'],
                snapshotVersion: 5
            }),
            3
        );
        const authorizer = createTestGroupRoomWsAuthorizer({ readGroupSnapshot: () => snapshot });
        for (const rosterVersion of [2, 3]) {
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'session-b',
                    route: newALEventRoute('room.chat', snapshot.group.groupId, `msg-roster-${rosterVersion}`),
                    scope: 'room',
                    typeId: 'chat.message.v1',
                    resource: { text: 'current roster' },
                    options: { groupRef: snapshot.group, minSnapshotVersion: 5, rosterVersion }
                }
            );

            const decision = await Promise.resolve(authorizer({
                message,
                topic: { participation: 'members' },
                roomId: snapshot.group.groupId,
                senderId: 'session-b',
                topicId: 'room.chat',
                typeId: 'chat.message.v1',
                minSnapshotVersion: 5,
                rosterVersion
            }));

            expect(decision).toEqual(authorizedDecision(snapshot, message, 'session-b'));
        }
    });

    it('keeps a pre-activation data denial unauthorized', async () => {
        const snapshot = createGroupSnapshot({
            groupId: 'forming-room',
            applicationId: 'app-1',
            workspaceId: 'workspace-b',
            sessionIds: ['session-b'],
            snapshotVersion: 3
        });
        const formingSnapshot: GroupSnapshot = { ...snapshot, group: { ...snapshot.group, lifecycleState: 'forming' } };
        const authorizer = createTestGroupRoomWsAuthorizer({
            readGroupSnapshot: () => formingSnapshot,
            readPreActivationAppData: () => 'blocked-until-active'
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-b',
                route: newALEventRoute('room.chat', formingSnapshot.group.groupId, 'msg-forming'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'before activation' },
                options: { groupRef: formingSnapshot.group }
            }
        );

        await expect(Promise.resolve(authorizer({
            message,
            topic: { participation: 'members' },
            roomId: formingSnapshot.group.groupId,
            senderId: 'session-b',
            topicId: 'room.chat',
            typeId: 'chat.message.v1'
        }))).resolves.toMatchObject({
            authorized: false,
            reason: 'unauthorized',
            logMessage: expect.stringContaining('group-data-blocked-until-active')
        });
    });
});

function withRosterVersion(snapshot: GroupSnapshot, rosterVersion: number): GroupSnapshot {
    return { ...snapshot, group: { ...snapshot.group, rosterVersion } };
}

async function putDurableSnapshot(
    repository: GroupStateRepository,
    snapshot: GroupSnapshot
): Promise<void> {
    await repository.putGroup(snapshot.group);
    await Promise.all(snapshot.members.map((member) => repository.putMember(member)));
    await Promise.all(
        snapshot.activeSessions.map((session) => repository.putPresenceSession(session))
    );
    const group = await repository.findGroupEntry(snapshot.group);
    if (!group) {
        throw new Error('Expected persisted group');
    }
    const current = await repository.findPresenceSummaryEntry(snapshot.group);
    const summary: GroupPresenceSummary = {
        applicationId: snapshot.group.applicationId,
        workspaceId: snapshot.group.workspaceId,
        groupId: snapshot.group.groupId,
        causalRevision: {
            groupRevision: group.value.snapshotVersion,
            presenceRevision: snapshot.group.presenceVersion
        },
        activePrincipalIds: snapshot.activeSessions.map((session) => session.principalId),
        activeSessionIds: snapshot.activeSessions.map((session) => session.sessionId),
        activeSessions: snapshot.activeSessions,
        activePrincipalCount: snapshot.onlineMemberCount,
        activeSessionCount: snapshot.activeSessions.length,
        computedAtEpochMs: snapshot.group.updated.atEpochMs
    };
    if (current) {
        await repository.updatePresenceSummary(summary, current.entry.revision);
    }
    else {
        await repository.insertPresenceSummary(summary);
    }
}

function authorizedDecision(
    snapshot: GroupSnapshot,
    message: Pick<ALMessage, 'targets'>,
    senderPrincipalId: string
): RallarServerWsRoomAuthorizationAllowed {
    if (!message.targets) {
        throw new TypeError('Authorized room test message requires targets');
    }
    return {
        authorized: true,
        audience: {
            targets: message.targets,
            sessions: snapshot.activeSessions,
            snapshotVersion: readGroupVersion(snapshot),
            recipientConnectionGenerationIds: {}
        },
        senderPrincipalId
    };
}

function createLeaderRoomSnapshot(): GroupSnapshot {
    return createGroupSnapshot({
        groupId: 'leader-room',
        applicationId: 'app-1',
        workspaceId: 'workspace-b',
        sessionIds: ['session-a', 'session-b', 'session-c'],
        snapshotVersion: 2
    });
}

/** The room with `sessionId`, of the principal of the same name, appointed its director. */
function withDirector(snapshot: GroupSnapshot, sessionId: string): GroupSnapshot {
    const appointment = createRallarGroupDirectorAppointment({ session: { clientId: sessionId, sessionId }, now: 1 });
    return { ...snapshot, group: { ...snapshot.group, metadata: mergeRallarGroupDirectorMetadata(snapshot.group.metadata, appointment) } };
}

function leaderRoomMessage(snapshot: GroupSnapshot, senderId: string): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: newALEventRoute('room.command', 'leader-room', 'msg-leader'),
        scope: 'room',
        typeId: 'command.v1',
        resource: {},
        options: {
            groupRef: snapshot.group,
            reliability: 'at-least-once',
            ack: 'group-leader'
        }
    });
}

function leaderAuthorizationInput(message: ALMessage): RallarServerWsRoomAuthorizationInput {
    return {
        message,
        topic: { participation: 'members' },
        roomId: 'leader-room',
        senderId: message.id.senderId,
        topicId: 'room.command',
        typeId: 'command.v1'
    };
}
