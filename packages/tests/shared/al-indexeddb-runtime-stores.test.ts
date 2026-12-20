import { Temporal } from '@js-temporal/polyfill';
// @vitest-environment happy-dom
import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    createTestALInboundControlAdmission,
    createTestALInboundWorkPort
} from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import { createTestALOutboundControlAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { ALInboundControlAdmission } from '@shared/alm/inbound/control/al-inbound-control-admission.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { createDefaultALOutboundRuntimeResources } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    ALInboundMessageRuntime,
    ALOutboundMessageRuntime,
    createDefaultIndexedDbALInboundRuntimeStores,
    createDefaultIndexedDbALOutboundRuntimeStores,
    EntityStatus,
    IndexedDbQueueBox,
    IndexedDbStringPersistenceProvider,
    newALAckControlMessage,
    newALMulticastMessage,
    newALNackControlMessage,
    newALRepairControlMessage,
    newALUnicastMessage,
    planALMessageHandling,
    QueueBoxUtilities,
    type ALInboundAdmissionRead,
    type ALInboundAdmissionStore,
    type ALInboundPlanner,
    type ALInboundRuntimeStores,
    type ALMessage,
    type ALOutboundPlanner,
    type ResourceEntry
} from '@shared/mod.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createOutboundRuntimeWithWorkTask,
    enqueueOutboundOrThrow,
    holdOutboundClaims,
    peekOutboundWorkReadyAt,
    readOutboundTestAdmission
} from './alm/outbound-runtime-test-fixture.ts';
import '../setup-browser-indexeddb.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from './alm/outbound-test-payload.ts';
import { waitForALInboundWorkDueNowSettled, waitForSettledALInboundWork } from './wait-for-al-inbound-work.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { toTestALAckPayload, toTestALNackPayload } from '../al-control-test-payloads.ts';
import { createOutboundTestDequeueDependencies } from './alm/create-outbound-test-dequeue-dependencies.ts';
import { toTestALOutboundControlAdmission } from './alm/to-test-al-outbound-control-admission.ts';

const SCOPED_PEER_1_SOURCE = {
    kind: 'ws-client' as const,
    peerId: 'peer-1',
    authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
};

describe('IndexedDB AL runtime stores', () => {
    beforeEach(() => {
        onTestFinished(() => {
            vi.restoreAllMocks();
            vi.useRealTimers();
        });
    });

    it('keeps the default AL schema separate from generic persistence', async () => {
        onTestFinished(() => deleteTestDatabase('rallar-al-runtime'));
        onTestFinished(() => deleteTestDatabase(IndexedDbStringPersistenceProvider.DEFAULT_DB_NAME));
        const persistence = new IndexedDbStringPersistenceProvider<string>();
        await persistence.setItem(
            'generic-entry',
            'generic-value',
            { expireAtTimestamp: Date.now() + 60_000 }
        );
        const inboundStores = createDefaultIndexedDbALInboundRuntimeStores();
        const outboundStores = createDefaultIndexedDbALOutboundRuntimeStores({ decodePrepared: decodeOutboundTestPayload });

        const original = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'peer-default-schema',
            route: { topicId: 'chat', resourceId: 'schema', contextId: 'self' },
            toPeerId: 'self',
            typeId: 'chat',
            resource: {},
            options: {
                ttlMs: 30_000
            }
        });
        const message = { ...original, id: { ...original.id, msgId: 'message-default-schema' } };
        await expect(
            inboundStores.admissionStore.commitBundle({
                admissionExpiresAtMs: null,
                senderId: 'peer-default-schema',
                observations: (await readInboundAdmission(inboundStores.admissionStore, message)).observations,
                mutations: [{
                    kind: 'set-msg-owner',
                    value: {
                        msgId: 'message-default-schema',
                        senderId: 'peer-default-schema',
                        source: {
                            kind: 'ws-client',
                            peerId: 'peer-default-schema',
                            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
                        },
                        supersedenceKey: null,
                        deliveredLocally: true
                    },
                    expireAtTimestamp: Date.now() + 60_000
                }],
                durableEffects: []
            })
        ).resolves.toBe('committed');
        await expect(outboundStores.admissionStore.ready()).resolves.toBeUndefined();
        await expect(persistence.getItem('generic-entry')).resolves.toBe('generic-value');
    });

    it('keeps inbound dedup state across runtime instances', async () => {
        const dbName = createTestDatabaseName();
        const namespace = 'ws-client';
        const dispatchedMsgIds: string[] = [];
        const msg = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-1',
                    contextId: 'conversation-1'
                },
                toPeerId: 'self',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'hello'
                },
                options: {
                    ttlMs: 30_000,
                    qos: {
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );

        const runtime1 = createDefaultInboundRuntime({ dbName: dbName, namespace: namespace, dispatchedMsgIds: dispatchedMsgIds });
        await runtime1.admitIncomingMessage(msg, SCOPED_PEER_1_SOURCE);
        await expect.poll(() => dispatchedMsgIds).toEqual([msg.id.msgId]);

        const restartedStores = createDefaultIndexedDbALInboundRuntimeStores({ dbName, namespace });
        const runtime2 = createDefaultInboundRuntime({
            dbName: dbName,
            namespace: namespace,
            dispatchedMsgIds: dispatchedMsgIds,
            stores: restartedStores
        });
        await runtime2.admitIncomingMessage(msg, SCOPED_PEER_1_SOURCE);

        // The redelivered duplicate must not dispatch again: settle every retained row before reading.
        await waitForSettledALInboundWork(restartedStores.workQueue);
        expect(dispatchedMsgIds).toEqual([msg.id.msgId]);
    });

    it('releases buffered ordered messages after restart', async () => {
        const dbName = createTestDatabaseName();
        const namespace = 'rtc-inbound';
        const dispatchedMsgIds: string[] = [];
        const stores = createDefaultIndexedDbALInboundRuntimeStores({ dbName, namespace });
        const runtime1 = createDefaultInboundRuntime({
            dbName: dbName,
            namespace: namespace,
            dispatchedMsgIds: dispatchedMsgIds,
            stores
        });
        const seq2 = createOrderedMulticastMessage(2, 'two');
        const seq1 = createOrderedMulticastMessage(1, 'one');

        await runtime1.admitIncomingMessage(seq2, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        // A gap retains no work due now, only its renewal's timer due later, so the queue is read once nothing is due.
        await waitForALInboundWorkDueNowSettled(stores.workQueue);
        await expect.poll(() =>
            stores.admissionStore.readBufferedRelease({
                trackKey: toALOrderingTrackKey(seq2)!,
                seq: 2,
                nowMs: Date.now()
            })
        ).toBeDefined();
        expect(dispatchedMsgIds).toEqual([]);
        await runtime1.dispose();

        const runtime2 = createDefaultInboundRuntime({ dbName: dbName, namespace: namespace, dispatchedMsgIds: dispatchedMsgIds });
        await runtime2.admitIncomingMessage(seq1, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        await expect.poll(() => dispatchedMsgIds).toEqual([seq1.id.msgId, seq2.id.msgId]);
    });

    it('keeps admission state and inbox queue data in owner-specific databases', async () => {
        const dbName = createTestDatabaseName();
        const namespace = 'shared-browser-db';
        const inboxStoreName = 'queuebox:inbox';
        onTestFinished(() => deleteTestDatabase(`${dbName}:${inboxStoreName}`));
        const inbox = new IndexedDbQueueBox({
            dbName: `${dbName}:${inboxStoreName}`,
            storeName: inboxStoreName,
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const dispatchedMsgIds: string[] = [];
        const runtime = new ALInboundMessageRuntime({
            onOrderingSkip: () => {},
            appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
            ...createDefaultALInboundRuntimeResources({
                selfPeerId: 'self',
                stores: createDefaultIndexedDbALInboundRuntimeStores({
                    dbName,
                    namespace
                }),
                toInboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'inbox', Temporal.Now.instant())
            }),
            readUpstreamPeerId: () => undefined,
            readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
            isRoutedPeerReady: () => false,
            isLayoutChildPeer: () => false,
            receiptProofs: { kind: 'carrier-authenticated' },
            orderingObserver: 'addressed',
            carrier: 'ws',
            planIncomingMessage: (msg, source, observations) =>
                planALMessageHandling(msg, {
                    selfPeerId: 'self',
                    fromPeerId: source.kind === 'trusted-server' ? undefined : source.peerId,
                    ...observations
                }),
            dispatchInboxEntry: async (entry) => {
                const msg = decodePersistedALMessage(entry.resource);
                dispatchedMsgIds.push(msg.id.msgId);
            },
            sendControlMessages: async () => Promise.resolve(),
            diagnostics: undefined
        });
        onTestFinished(() => runtime.dispose());
        const msg = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-shared-db',
                    contextId: 'conversation-1'
                },
                toPeerId: 'self',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'persist me'
                },
                options: { ttlMs: 30_000 }
            }
        );

        await inbox.getAllKeys();
        await runtime.ready();
        await runtime.admitIncomingMessage(msg, SCOPED_PEER_1_SOURCE);

        await expect.poll(() => dispatchedMsgIds).toEqual([msg.id.msgId]);
        expect(await inbox.getAllKeys()).toEqual([]);
    });

    it('persists inbound local-inbox effects without leaking Temporal values into IndexedDB', async () => {
        const dbName = createTestDatabaseName();
        const namespace = 'rtc-inbound-local-inbox';
        const stores = createDefaultIndexedDbALInboundRuntimeStores({
            dbName,
            namespace
        });
        const pausedClaims = vi.spyOn(stores.workQueue, 'reserveEntries').mockResolvedValue(new Map());
        const runtime = createDefaultInboundRuntime({
            dbName: dbName,
            namespace: namespace,
            dispatchedMsgIds: [],
            stores
        });
        const msg = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-local-inbox',
                    contextId: 'conversation-1'
                },
                toPeerId: 'self',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'persist me later'
                },
                options: {
                    ttlMs: 30_000,
                    qos: {
                        durability: {
                            algo: 'local-inbox'
                        }
                    }
                }
            }
        );

        await runtime.admitIncomingMessage(msg, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });
        await runtime.dispose();
        pausedClaims.mockRestore();

        const port = createTestALInboundWorkPort({ carrier: 'ws', ...stores, nowMs: Date.now });
        const page = await port.readPage({ status: EntityStatus.NEW, maxToRead: 10, cursor: null });
        const claimed = (await port.claim({ maxCount: 10, observedEntries: page.entries, heldTypes: new Set() }))
            .map((claim) => decodeALInboundWorkEntry(claim.entry, stores.admissionStore.namespace));
        const delivery = claimed.find((effect) => effect.payload.kind === 'dispatch-local');

        expect(delivery).toBeDefined();
        expect(delivery?.payload.kind).toBe('dispatch-local');
        if (!delivery || delivery.payload.kind !== 'dispatch-local') {
            throw new Error('Expected admitted local delivery work');
        }

        expect(delivery.payload.message).toEqual({ senderId: msg.id.senderId, msgId: msg.id.msgId });
        expect(
            (await stores.admissionStore.readDeliverySurface(delivery.payload.message, Date.now()))?.msg
        ).toMatchObject({
            id: {
                msgId: msg.id.msgId
            }
        });
        expect(typeof delivery.entry.audit.date).toBe('object');
        expect(typeof delivery.entry.audit.createdTs).toBe('object');
        expect(typeof delivery.entry.audit.expiryTs).toBe('object');
    });

    it('expires inbound control history and message provenance before rejecting late controls', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

        const dbName = createTestDatabaseName();
        const namespace = 'rtc-inbound-retention';
        const stores = createDefaultIndexedDbALInboundRuntimeStores({
            dbName,
            namespace,
            retention: {
                controlHistoryTtlMs: 20,
                msgOwnerTtlMs: 20
            }
        });
        const control = createInboundControlAdmission(stores);
        const msg = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-inbound-retention',
                    contextId: 'conversation-1'
                },
                toPeerId: 'self',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'retained briefly'
                },
                options: { ttlMs: 30_000 }
            }
        );
        const planner = createInboundPlanner();

        expect(
            await stores.admissionStore.commitBundle({
                admissionExpiresAtMs: null,
                senderId: msg.id.senderId,
                observations: (await readInboundAdmission(stores.admissionStore, msg)).observations,
                mutations: [
                    {
                        kind: 'set-msg-owner',
                        value: {
                            msgId: msg.id.msgId,
                            senderId: msg.id.senderId,
                            source: { kind: 'ws-client', peerId: msg.id.senderId, authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } },
                            supersedenceKey: null,
                            deliveredLocally: true
                        },
                        expireAtTimestamp: Date.now() + 20
                    },
                    {
                        kind: 'set-control-pending',
                        msgId: msg.id.msgId,
                        senderId: msg.id.senderId,
                        value: {
                            kind: 'pending',
                            value: {
                                toPeerId: 'upstream',
                                status: 'subtree-complete',
                                localReady: false,
                                expectedFromPeerIds: ['peer-2', 'peer-3'],
                                ackedFromPeerIds: [],
                                outsideAudiencePeerIds: [],
                                carrier: 'ws'
                            }
                        },
                        expireAtTimestamp: Date.now() + 20
                    },
                    {
                        kind: 'set-control-owners',
                        msgId: msg.id.msgId,
                        value: {
                            ambiguous: false,
                            values: [
                                { peerId: 'peer-2', senderId: msg.id.senderId },
                                { peerId: 'peer-3', senderId: msg.id.senderId }
                            ]
                        },
                        expireAtTimestamp: Date.now() + 20
                    }
                ],
                durableEffects: []
            })
        ).toBe('committed');

        await control.admit(
            newALAckControlMessage(
                { v: 4, msgId: 'control-ack-peer-2', ts: 1, senderId: 'peer-2', traceId: 'trace-al-indexeddb-runtime-stores' },
                toTestALAckPayload({
                    ackedMsgId: msg.id.msgId,
                    originPeerId: msg.id.senderId,
                    logicalRecipientPeerId: 'peer-2',
                    fromPeerId: 'peer-2',
                    toPeerId: 'self',
                    status: 'accepted',
                    observedAtEpochMs: 1,
                    carrier: 'ws'
                })
            ),
            { kind: 'trusted-server' }
        );

        const source = { kind: 'ws-client' as const, peerId: 'peer-1', authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } };
        const beforeReadAtMs = Date.now();
        const beforeExpiry = await stores.admissionStore.readIncomingMessage({
            selfPeerId: 'self',
            orderingObserver: 'addressed',
            msg,
            source,
            nowMs: beforeReadAtMs,
            prePlan: planner(msg, source, { nowMs: beforeReadAtMs, copy: 'arriving' })
        });
        expect(beforeExpiry.observations.messageOwner?.msgId).toBe(msg.id.msgId);
        expect(beforeExpiry.acks).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(21);

        await expect(control.admit(
            newALAckControlMessage(
                { v: 4, msgId: 'control-ack-peer-3', ts: 2, senderId: 'peer-3', traceId: 'trace-al-indexeddb-runtime-stores' },
                toTestALAckPayload({
                    ackedMsgId: msg.id.msgId,
                    originPeerId: msg.id.senderId,
                    logicalRecipientPeerId: 'peer-3',
                    fromPeerId: 'peer-3',
                    toPeerId: 'self',
                    status: 'accepted',
                    observedAtEpochMs: 2,
                    carrier: 'ws'
                })
            ),
            { kind: 'trusted-server' }
        )).resolves.toEqual({ kind: 'not-handled' });

        const afterReadAtMs = Date.now();
        const afterExpiry = await stores.admissionStore.readIncomingMessage({
            selfPeerId: 'self',
            orderingObserver: 'addressed',
            msg,
            source,
            nowMs: afterReadAtMs,
            prePlan: planner(msg, source, { nowMs: afterReadAtMs, copy: 'arriving' })
        });
        expect(afterExpiry.observations.messageOwner).toBeUndefined();
        expect(afterExpiry.acks).toEqual([]);
    });

    it('expires outbound sent snapshots at their captured message deadline', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

        const dbName = createTestDatabaseName();
        const namespace = 'rtc-outbound-retention-defaults';
        const sent: Array<OutboundTestPayload> = [];
        const stores = createDefaultIndexedDbALOutboundRuntimeStores({
            dbName,
            namespace,
            decodePrepared: decodeOutboundTestPayload
        });
        const admissionStore = stores.admissionStore;
        const runtime = createDefaultOutboundRuntime({ dbName: dbName, namespace: namespace, sent: sent, stores });
        const msg = createOutboundUnicastMessage('msg-outbound-default-retention');

        await enqueueOutboundOrThrow(runtime, msg);
        expect(await admissionStore.readSentMessage(msg.id.msgId)).toBeDefined();

        await vi.advanceTimersByTimeAsync(30_000);

        expect(await admissionStore.readSentMessage(msg.id.msgId)).toBeUndefined();
        await runtime.dispose();
    });

    it('expires outbound repair attempts and control history with configured retention', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

        const dbName = createTestDatabaseName();
        const namespace = 'rtc-outbound-retention-ephemeral';
        const stores = createDefaultIndexedDbALOutboundRuntimeStores({
            dbName,
            namespace,
            decodePrepared: decodeOutboundTestPayload,
            retention: {
                controlHistoryTtlMs: 20,
                repairAttemptTtlMs: 20,
                repositoryTtlMs: 60_000
            }
        });
        const admissionStore = stores.admissionStore;
        const msg = createOutboundUnicastMessage('msg-outbound-ephemeral-retention');
        const planner = createOutboundPlanner();

        const bundle = await readOutboundTestAdmission({
            store: admissionStore,
            message: msg,
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        expect(
            await admissionStore.commitBundle({
                ...bundle,
                mutations: [...bundle.mutations, { kind: 'set-repair-attempt', snapshot: { msgId: msg.id.msgId, attemptsByRequester: { 'peer-1': 1 } } }]
            })
        ).toBe('committed');

        await createTestALOutboundControlAdmission({ ...stores, nowMs: Date.now, carrier: 'ws', recipientAuthentication: { kind: 'carrier' } }).admit(
            toTestALOutboundControlAdmission(
                newALRepairControlMessage(
                    { v: 4, msgId: 'control-retransmit', ts: 1, senderId: 'peer-1', traceId: 'trace-al-indexeddb-runtime-stores' },
                    {
                        msgId: msg.id.msgId,
                        fromPeerId: 'peer-1',
                        toPeerId: 'self',
                        reason: 'retransmit',
                        observedAtEpochMs: 1
                    }
                ),
                'peer',
                undefined
            )
        );

        const beforeExpiry = await admissionStore.readOutgoingMessage({
            msg: msg,
            planner: planner,
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        expect(beforeExpiry.sentSnapshot).toBeDefined();
        expect(beforeExpiry.repairAttempt?.attemptsByRequester).toEqual({ 'peer-1': 1 });
        expect(beforeExpiry.repairs).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(21);

        const afterExpiry = await admissionStore.readOutgoingMessage({
            msg: msg,
            planner: planner,
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        expect(afterExpiry.sentSnapshot).toBeDefined();
        expect(afterExpiry.repairAttempt).toBeUndefined();
        expect(afterExpiry.repairs).toEqual([]);
    });

    it('expires outbound gap NACK history with configured control-history retention', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

        const stores = createDefaultIndexedDbALOutboundRuntimeStores({
            dbName: createTestDatabaseName(),
            namespace: 'rtc-outbound-nack-retention-ephemeral',
            decodePrepared: decodeOutboundTestPayload,
            retention: {
                controlHistoryTtlMs: 20,
                repairAttemptTtlMs: 20,
                repositoryTtlMs: 60_000
            }
        });
        const admissionStore = stores.admissionStore;
        // Seq 2 of the track reveals to peer-1 that it missed seq 1, so its gap NACK names that range.
        const revealing = {
            ...createOutboundUnicastMessage('msg-outbound-nack-retention'),
            ordering: { orderingKey: 'conversation-1', epoch: 0, seq: 2 }
        };
        const planner = createOutboundPlanner();
        const bundle = await readOutboundTestAdmission({
            store: admissionStore,
            message: revealing,
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        expect(await admissionStore.commitBundle(bundle)).toBe('committed');

        const admitted = await createTestALOutboundControlAdmission({
            ...stores,
            nowMs: Date.now,
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' }
        }).admit(
            toTestALOutboundControlAdmission(
                newALNackControlMessage(
                    { v: 4, msgId: 'control-gap', ts: 1, senderId: 'peer-1', traceId: 'trace-al-indexeddb-runtime-stores' },
                    toTestALNackPayload({
                        msgId: revealing.id.msgId,
                        fromPeerId: 'peer-1',
                        logicalRecipientPeerId: 'peer-1',
                        toPeerId: 'self',
                        reason: 'gap',
                        observedAtEpochMs: 1,
                        orderingKey: toALOrderingTrackKey(revealing),
                        expectedSeq: 1,
                        missingRanges: [{ from: 1, to: 1 }]
                    })
                ),
                'peer',
                undefined
            )
        );

        expect(admitted).toEqual({ kind: 'committed' });
        expect((await admissionStore.readRepairMessage(revealing.id.msgId, planner)).nacks).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(21);

        expect((await admissionStore.readRepairMessage(revealing.id.msgId, planner)).nacks).toEqual([]);
    });

    it('retransmits cached ordered outbound messages after restart', async () => {
        const dbName = createTestDatabaseName();
        const namespace = 'rtc-outbound';
        const sent: Array<OutboundTestPayload> = [];
        const runtime1 = createDefaultOutboundRuntime({ dbName: dbName, namespace: namespace, sent: sent });
        const seq1 = {
            ...newALUnicastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'self',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-seq-1',
                        contextId: 'conversation-1'
                    },
                    toPeerId: 'peer-1',
                    typeId: 'chat.private-text.v1',
                    resource: {
                        text: 'one'
                    },
                    options: { ttlMs: 30_000 }
                }
            ),
            ordering: {
                orderingKey: 'conversation-1',
                epoch: 0,
                seq: 1
            }
        };
        const seq2 = {
            ...newALUnicastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'self',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-seq-2',
                        contextId: 'conversation-1'
                    },
                    toPeerId: 'peer-1',
                    typeId: 'chat.private-text.v1',
                    resource: {
                        text: 'two'
                    },
                    options: { ttlMs: 30_000 }
                }
            ),
            ordering: {
                orderingKey: 'conversation-1',
                epoch: 0,
                seq: 2
            }
        };

        await enqueueOutboundOrThrow(runtime1, seq1);
        await enqueueOutboundOrThrow(runtime1, seq2);
        await runtime1.dispose();

        const runtime2 = createDefaultOutboundRuntime({ dbName: dbName, namespace: namespace, sent: sent });
        await runtime2.acceptControlMessage(
            newALNackControlMessage(
                { v: 4, msgId: 'control-ordering-gap', ts: 1, senderId: 'peer-1', traceId: 'trace-al-indexeddb-runtime-stores' },
                toTestALNackPayload({
                    msgId: seq2.id.msgId,
                    fromPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-1',
                    toPeerId: 'self',
                    reason: 'gap',
                    observedAtEpochMs: 1,
                    orderingKey: toALOrderingTrackKey(seq1),
                    expectedSeq: 1,
                    missingRanges: [{ from: 1, to: 1 }]
                })
            ),
            'peer'
        );

        await expect.poll(() => sent.filter((entry) => entry.msgId === seq1.id.msgId)).toHaveLength(2);
    });

    it('drains committed outbound effects from IndexedDB after restart', async () => {
        const dbName = createTestDatabaseName();
        const namespace = 'rtc-outbound-crash-before-drain';
        const sent: Array<OutboundTestPayload> = [];
        const stores = createDefaultIndexedDbALOutboundRuntimeStores({
            dbName,
            namespace,
            decodePrepared: decodeOutboundTestPayload
        });
        const admissionStore = stores.admissionStore;
        const msg = createOutboundUnicastMessage('msg-indexeddb-crash-before-drain');
        const claims = holdOutboundClaims(stores);
        const runtime1 = createDefaultOutboundRuntime({ dbName, namespace, sent, stores });

        await enqueueOutboundOrThrow(runtime1, msg);
        await runtime1.dispose();
        expect(sent).toEqual([]);
        await claims.release(runtime1);

        const runtime2 = createDefaultOutboundRuntime({ dbName: dbName, namespace: namespace, sent: sent });
        await runtime2.ready();

        expect(sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' }
        ]);
        await runtime2.dispose();
    });

    it('lets only one runtime claim the same IndexedDB outbound effect', async () => {
        const dbName = createTestDatabaseName();
        const namespace = 'rtc-outbound-single-claim';
        const sent: Array<OutboundTestPayload> = [];
        const stores = createDefaultIndexedDbALOutboundRuntimeStores({
            dbName,
            namespace,
            decodePrepared: decodeOutboundTestPayload
        });
        const admissionStore = stores.admissionStore;
        const msg = createOutboundUnicastMessage('msg-indexeddb-single-claim');
        const claims = holdOutboundClaims(stores);
        const runtime1 = createDefaultOutboundRuntime({ dbName, namespace, sent, stores });

        await enqueueOutboundOrThrow(runtime1, msg);
        await runtime1.dispose();
        expect(sent).toEqual([]);

        const sendStarted = Promise.withResolvers<void>();
        const sendBarrier = Promise.withResolvers<void>();
        const sendPreparedMessage: ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['sendPreparedMessage'] = async (
            prepared,
            phase
        ) => {
            sent.push({ ...prepared, phase });
            sendStarted.resolve();
            await sendBarrier.promise;

            return { status: 'sent' as const, submissionAttempted: true };
        };
        const runtime2 = createDefaultOutboundRuntime({ dbName: dbName, namespace: namespace, sent: sent, sendPreparedMessage });
        const runtime3 = createDefaultOutboundRuntime({ dbName: dbName, namespace: namespace, sent: sent, sendPreparedMessage });
        onTestFinished(() => sendBarrier.resolve());
        const drain = Promise.all([runtime2.ready(), runtime3.ready()]);

        await sendStarted.promise;
        await Promise.resolve();
        expect(sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' }
        ]);

        sendBarrier.resolve();
        await drain;
        await runtime2.dispose();
        await runtime3.dispose();
    });

    it('does not repair from IndexedDB when an acknowledgement is accepted while timeout is claimed', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
        const dbName = createTestDatabaseName();
        const namespace = 'rtc-outbound-ack-timeout-race';
        const sent: Array<OutboundTestPayload> = [];
        const stores = createDefaultIndexedDbALOutboundRuntimeStores({
            dbName,
            namespace,
            decodePrepared: decodeOutboundTestPayload
        });
        const admissionStore = stores.admissionStore;
        const msg = createOutboundUnicastMessage('msg-indexeddb-ack-during-timeout');
        let acceptedAckDuringTimeout = false;
        const control = createTestALOutboundControlAdmission({ ...stores, nowMs: Date.now, carrier: 'ws', recipientAuthentication: { kind: 'carrier' } });
        const reserveEntries = stores.workQueue.reserveEntries.bind(stores.workQueue);
        vi.spyOn(stores.workQueue, 'reserveEntries').mockImplementation(async (input) => {
            const reserved = await reserveEntries(input);
            const payloads = await Promise.all(
                [...reserved.values()].map(async (entry) => (await admissionStore.readWorkSnapshot(entry, undefined)).payload)
            );
            if (!acceptedAckDuringTimeout && payloads.some((payload) => payload.kind === 'ack-timeout')) {
                acceptedAckDuringTimeout = true;
                await control.admit(
                    toTestALOutboundControlAdmission(
                        newALAckControlMessage(
                            { v: 4, msgId: 'control-timeout-ack', ts: 1, senderId: 'peer-1', traceId: 'trace-al-indexeddb-runtime-stores' },
                            toTestALAckPayload({
                                ackedMsgId: msg.id.msgId,
                                originPeerId: 'self',
                                logicalRecipientPeerId: 'peer-1',
                                fromPeerId: 'peer-1',
                                toPeerId: 'self',
                                status: 'accepted',
                                observedAtEpochMs: 1,
                                carrier: 'ws'
                            })
                        ),
                        'peer',
                        undefined
                    )
                );
            }

            return reserved;
        });
        const runtime = createDefaultOutboundRuntime({
            dbName: dbName,
            namespace: namespace,
            sent: sent,
            stores,
            planOutgoingMessage: (plannedMsg) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: plannedMsg.id.msgId }],
                ackTracking: {
                    enabled: true,
                    timeoutMs: 10,
                    maxAttempts: 1,
                    expectedPeerIds: ['peer-1'],
                    nextHopPeerIds: ['peer-1'],
                    mode: 'hop'
                },
                repairTracking: {
                    enabled: true,
                    algo: 'retransmit',
                    maxAttempts: 1
                }
            }),
            planRepairMessage: async (plannedMsg, request) => ({
                msg: plannedMsg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [
                    {
                        kind: 'repair',
                        msgId: plannedMsg.id.msgId,
                        trigger: request.trigger
                    }
                ]
            })
        });

        await enqueueOutboundOrThrow(runtime, msg);
        await expect.poll(() => sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' }
        ]);

        vi.setSystemTime(new Date('2026-01-01T00:00:00.011Z'));
        await expect.poll(() => acceptedAckDuringTimeout).toBe(true);
        await expect.poll(() => peekOutboundWorkReadyAt(stores.workQueue, admissionStore.namespace)).toBeUndefined();
        expect(sent).toEqual([
            { kind: 'send', msgId: msg.id.msgId, phase: 'immediate' }
        ]);
        await runtime.dispose();
    });
});

interface IndexedDbInboundFixtureInput {
    readonly dbName: string;
    readonly namespace: string;
    readonly dispatchedMsgIds: string[];
    readonly stores?: ALInboundRuntimeStores;
}

function createDefaultInboundRuntime(input: IndexedDbInboundFixtureInput): ALInboundMessageRuntime {
    const { dbName, namespace, dispatchedMsgIds } = input;
    const runtime = new ALInboundMessageRuntime({
        onOrderingSkip: () => {},
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'self',
            stores: input.stores ?? createDefaultIndexedDbALInboundRuntimeStores({
                dbName,
                namespace
            }),
            toInboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'inbox', Temporal.Now.instant())
        }),
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver: 'addressed',
        carrier: 'ws',
        planIncomingMessage: (msg, source, observations) =>
            planALMessageHandling(msg, {
                selfPeerId: 'self',
                fromPeerId: source.kind === 'trusted-server' ? undefined : source.peerId,
                ...observations
            }),
        dispatchInboxEntry: async (entry: ResourceEntry) => {
            const msg = decodePersistedALMessage(entry.resource);
            dispatchedMsgIds.push(msg.id.msgId);
        },
        sendControlMessages: async () => Promise.resolve(),
        diagnostics: undefined
    });
    onTestFinished(() => runtime.dispose());
    return runtime;
}

function createInboundPlanner(): ALInboundPlanner {
    return (msg, source, observations) =>
        planALMessageHandling(msg, {
            selfPeerId: 'self',
            fromPeerId: source.kind === 'trusted-server' ? undefined : source.peerId,
            ...observations
        });
}

interface IndexedDbOutboundFixtureInput {
    readonly dbName: string;
    readonly namespace: string;
    readonly sent: Array<OutboundTestPayload>;
    readonly stores?: ALOutboundRuntimeStores<OutboundTestPayload>;
    readonly planOutgoingMessage?: ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['planOutgoingMessage'];
    readonly planRepairMessage?: ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['planRepairMessage'];
    readonly sendPreparedMessage?: ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['sendPreparedMessage'];
}

function createDefaultOutboundRuntime(input: IndexedDbOutboundFixtureInput): ALOutboundMessageRuntime<OutboundTestPayload> {
    const { dbName, namespace, sent } = input;
    const planOutgoingMessage: ALOutboundPlanner<OutboundTestPayload> = input.planOutgoingMessage ?? ((msg) => ({
        msg: msg,
        dropReasonCode: undefined,
        lane: 'volatile',
        preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
        repairTracking: {
            enabled: true,
            algo: 'retransmit',
            maxAttempts: 1
        }
    }));
    const runtime = createOutboundRuntimeWithWorkTask(() =>
        new ALOutboundMessageRuntime<OutboundTestPayload>({
            ...createDefaultALOutboundRuntimeResources({
                stores: input.stores ?? createDefaultIndexedDbALOutboundRuntimeStores({
                    dbName,
                    namespace,
                    decodePrepared: decodeOutboundTestPayload
                }),
                decodePrepared: decodeOutboundTestPayload
            }),
            ...createOutboundTestDequeueDependencies(planOutgoingMessage),
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' },
            toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
            decodePreparedMessage: decodeOutboundTestPayload,
            readMessageFromEntry: (entry) => decodePersistedALMessage(entry.resource),
            planOutgoingMessage,
            planRepairMessage: input.planRepairMessage ?? (async (msg, request) => ({
                msg: msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [
                    {
                        kind: 'repair',
                        msgId: msg.id.msgId,
                        trigger: request.trigger
                    }
                ]
            })),
            sendPreparedMessage: input.sendPreparedMessage ?? (async (prepared, phase) => {
                sent.push({ ...prepared, phase });

                return { status: 'sent' as const, submissionAttempted: true };
            })
        })
    );
    onTestFinished(() => runtime.dispose());
    return runtime;
}

function createOutboundPlanner(): ALOutboundPlanner<OutboundTestPayload> {
    return (msg) => ({
        msg: msg,
        dropReasonCode: undefined,
        lane: 'volatile',
        preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
        repairTracking: {
            enabled: true,
            algo: 'retransmit',
            maxAttempts: 1
        }
    });
}

function createOutboundUnicastMessage(resourceId: string): Readonly<ALMessage> {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: {
                topicId: 'chat',
                resourceId,
                contextId: 'conversation-1'
            },
            toPeerId: 'peer-1',
            typeId: 'chat.private-text.v1',
            resource: {
                text: resourceId
            },
            options: { ttlMs: 30_000 }
        }
    );
}

function createOrderedMulticastMessage(seq: number, text: string): Readonly<ALMessage> {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route: {
                topicId: 'chat',
                resourceId: `msg-${seq}`,
                contextId: 'group-1'
            },
            groupRef: groupRef('group-1'),
            typeId: 'chat.message.v1',
            resource: {
                text
            },
            options: {
                ttlMs: 30_000,
                seq,
                reliability: 'at-least-once',
                ack: 'none',
                qos: {
                    durability: {
                        algo: 'volatile'
                    }
                }
            }
        }
    );
}

function groupRef(groupId: string): GroupRef {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId
    };
}

async function readInboundAdmission(store: ALInboundAdmissionStore, msg: ALMessage): Promise<ALInboundAdmissionRead> {
    const source = { kind: 'ws-client' as const, peerId: msg.id.senderId, authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } };
    const nowMs = Date.now();
    return await store.readIncomingMessage({
        selfPeerId: 'self',
        orderingObserver: 'addressed',
        msg,
        source,
        nowMs,
        prePlan: createInboundPlanner()(msg, source, { nowMs, copy: 'arriving' })
    });
}

function createInboundControlAdmission(stores: ALInboundRuntimeStores): ALInboundControlAdmission {
    return createTestALInboundControlAdmission({
        carrier: 'ws',
        ...stores,
        nowMs: Date.now,
        newControlId: () => 'generated-control'
    });
}

function createTestDatabaseName(): string {
    const dbName = `al-runtime-${crypto.randomUUID()}`;
    onTestFinished(() => deleteTestDatabase(dbName));
    return dbName;
}

function deleteTestDatabase(dbName: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const deletion = indexedDB.deleteDatabase(dbName);
        deletion.onsuccess = () => resolve();
        deletion.onerror = () => reject(deletion.error);
        deletion.onblocked = () => reject(new Error('Owned runtime test database deletion is blocked'));
    });
}
