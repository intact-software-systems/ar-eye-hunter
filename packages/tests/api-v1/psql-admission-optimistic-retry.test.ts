import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    createDefaultPSqlALInboundRuntimeStores,
    createDefaultPSqlALOutboundRuntimeStores
} from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { createTestALOutboundControlAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import {
    createALInboundAdmissionStore,
    type ALInboundAdmissionRead,
    type ALInboundAdmissionStore
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { ALInboundMessageRuntime, type ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { decodeALInboundWorkEntry, toALInboundWorkType } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { toALOutboundOriginMessageKey } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import { createALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { decodeALOutboundPreparedMessage } from '@shared/alm/outbound/al-outbound-effect-validation.ts';
import {
    ALOutboundMessageRuntime,
    type ALOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { decodeALOutboundWorkEntry, toALOutboundWorkType } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { AL_OUTBOUND_COMMIT_ATTEMPTS } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import { createDefaultALOutboundRuntimeResources } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { toALInboundMessageKey } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import { toALInboundMessageOwnerKey } from '@shared/alm/inbound/al-inbound-source-validation.ts';
import { createPSqlAdmissionTestStorage, type PSqlAdmissionTestStorage } from '../shared-server/al-runtime/postgres/create-p-sql-admission-test-storage.ts';
import { createOutboundTestDequeueDependencies } from '../shared/alm/create-outbound-test-dequeue-dependencies.ts';
import {
    createInboundTestMessage,
    createInboundTestOrderedDelivery,
    INBOUND_TEST_SENDER_PEER_ID,
    loseInboundWritesFromNowOn,
    readInboundTestAdmission
} from '../shared/alm/inbound-runtime-test-fixture.ts';
import { readInboundTestMessageOwner } from '../shared/alm/read-inbound-test-message-owner.ts';

const AUTHENTICATED_SCOPE = { applicationId: 'app', workspaceId: 'workspace' };

describe('PSql admission optimistic retry', () => {
    it('translates an inbound apply-time CAS loss to the owner conflict result', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { sql } = storage;
        const namespace = 'psql-test:inbound:apply-conflict';
        const store = createALInboundAdmissionStore({
            nowMs: Date.now,
            namespace,
            backend: new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now }),
            orderingTrackTtlMs: 60_000,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention(),
            maxOrderingTracks: undefined,
            maxDeliveredMarkers: undefined
        });
        const message = createInboundMessage('inbound-conflict');
        conflictNextInboundCommit({ storage, namespace, msg: message, nowMs: Date.now, row: 'owner' });

        await expect(store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: 'peer-1',
            observations: (await readIncoming(store, message, Date.now())).observations,
            mutations: [{
                kind: 'set-msg-owner',
                value: {
                    msgId: 'inbound-conflict',
                    senderId: 'peer-1',
                    source: { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: AUTHENTICATED_SCOPE },
                    supersedenceKey: null,
                    deliveredLocally: true
                },
                expireAtTimestamp: Date.now() + 60_000
            }],
            durableEffects: []
        })).resolves.toBe('conflict');
    });

    it('does not translate an unexpected inbound apply failure into a conflict', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { sql } = storage;
        const namespace = 'psql-test:inbound:apply-error';
        const store = createALInboundAdmissionStore({
            nowMs: Date.now,
            namespace,
            backend: new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now }),
            orderingTrackTtlMs: 60_000,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention(),
            maxOrderingTracks: undefined,
            maxDeliveredMarkers: undefined
        });
        const message = createInboundMessage('inbound-error');
        vi.spyOn(sql, 'begin').mockRejectedValueOnce(new Error('inbound storage unavailable'));

        await expect(store.commitBundle({
            admissionExpiresAtMs: null,
            senderId: 'peer-1',
            observations: (await readIncoming(store, message, Date.now())).observations,
            mutations: [{
                kind: 'set-msg-owner',
                value: {
                    msgId: 'inbound-error',
                    senderId: 'peer-1',
                    source: { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: AUTHENTICATED_SCOPE },
                    supersedenceKey: null,
                    deliveredLocally: true
                },
                expireAtTimestamp: Date.now() + 60_000
            }],
            durableEffects: []
        })).rejects.toThrow('inbound storage unavailable');
    });

    // The owner row is no fence of the completion: its write reads the row in the store's callback, and PostgreSQL
    // updates it only at the revision that read saw.
    it('loses an inbound completion without a delivery to an owner row that moved after its read, and completes on the next attempt', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const namespace = 'psql-test:inbound:owner-mark-conflict';
        const backend = new PSqlAdmissionWorkBackend({ sql: storage.sql, namespace, nowMs: Date.now });
        const store = createALInboundAdmissionStore({
            nowMs: Date.now,
            namespace,
            backend,
            orderingTrackTtlMs: 60_000,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention(),
            maxOrderingTracks: undefined,
            maxDeliveredMarkers: undefined
        });
        const held = createInboundTestMessage({ msgId: 'owner-moved', seq: 2 });
        const predecessor = createInboundTestMessage({ msgId: 'owner-moved-predecessor', seq: 1 });
        for (const msg of [held, predecessor]) {
            expect(await store.commitBundle(await readInboundTestAdmission(store, msg))).toBe('committed');
        }
        const orderedDelivery = createInboundTestOrderedDelivery(store);
        expect(await orderedDelivery.complete(predecessor, 'delivered')).toMatchObject({ kind: 'completed' });
        const ownerRow = { backend, namespace, msgId: 'owner-moved', senderId: INBOUND_TEST_SENDER_PEER_ID };
        const moved = { ...await readInboundTestMessageOwner(ownerRow), supersedenceKey: 'moved-after-read' };
        const begin = storage.sql.begin;
        vi.spyOn(storage.sql, 'begin').mockImplementationOnce(async (write) => {
            await storage.repository.upsert({
                namespace,
                key: toALInboundMessageOwnerKey(namespace, 'owner-moved', INBOUND_TEST_SENDER_PEER_ID),
                value: JSON.stringify(moved),
                expireAtTimestamp: Date.now() + 60_000
            });
            return await begin(write);
        });

        expect(await orderedDelivery.complete(held, 'undelivered')).toEqual({
            kind: 'completed',
            position: { trackKey: toALOrderingTrackKey(held), completedThrough: 2 }
        });

        // A write over the stale read would restore its null supersedence key.
        expect(await readInboundTestMessageOwner(ownerRow)).toMatchObject({
            supersedenceKey: 'moved-after-read',
            deliveredLocally: false
        });
    });

    it('retains an inbound apply-time CAS loss for fresh admission after restart', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const namespace = 'psql-test:inbound:runtime-retry';
        const options = { namespace, repository: storage.repository };
        const stores = createDefaultPSqlALInboundRuntimeStores(options);
        const store = stores.admissionStore;
        const deliveredMessageIds: string[] = [];
        const controls: ALMessage[] = [];
        const runtime = createInboundTestRuntime(stores, deliveredMessageIds, controls);
        await runtime.ready();
        const retain = stores.workQueue.enqueueIfAbsent.bind(stores.workQueue);
        let disposal: Promise<void> | undefined;
        const retention = vi.spyOn(stores.workQueue, 'enqueueIfAbsent').mockImplementationOnce(async (entry) => {
            const observed = await retain(entry);
            disposal = runtime.dispose(); // Stop synchronously before the first worker claim.
            // The post-admission join and registered runtime cleanup retain this failure.
            void disposal.catch(() => undefined);
            return observed;
        });
        const msg = createInboundMessage('inbound-runtime-retry');
        conflictNextInboundCommit({ storage, namespace: store.namespace, msg, nowMs: Date.now, row: 'envelope' });
        // The first write meets that CAS loss in the store's own transaction; every later attempt's write is lost too,
        // so the admission is retained however often its owner looks again.
        vi.spyOn(store, 'commitBundle').mockImplementationOnce(store.commitBundle.bind(store));
        const restoreWrites = loseInboundWritesFromNowOn(store);
        const source = { kind: 'ws-client' as const, peerId: 'peer-1', authenticatedScope: AUTHENTICATED_SCOPE };

        const conflicted = await runtime.admitIncomingMessage(msg, source);
        expect(disposal).toBeDefined();
        await disposal;

        expect(conflicted.right).toEqual({ kind: 'pending-admission' });
        expect(deliveredMessageIds).toEqual([]);
        expect(controls).toEqual([]);
        expect((await readIncoming(store, msg, Date.now())).dedupExpiresAt).toBeUndefined();
        const page = await stores.workQueue.readWorkPage({
            typeId: toALInboundWorkType(store.namespace, 'ws'),
            status: EntityStatus.NEW,
            maxToRead: 2,
            order: 'key',
            cursor: null
        });
        expect(page.entries).toHaveLength(1);
        const pending = decodeALInboundWorkEntry(page.entries[0], store.namespace);
        expect(pending.payload).toMatchObject({ kind: 'admit-message', msg: { id: msg.id }, source });
        expect(pending.expireAtTimestamp).toBe(msg.constraints?.expiresAtMs);
        restoreWrites();
        retention.mockRestore();

        const restartedStores = createDefaultPSqlALInboundRuntimeStores(options);
        const restartedStore = restartedStores.admissionStore;
        const restarted = createInboundTestRuntime(restartedStores, deliveredMessageIds, controls);
        await restarted.ready();
        await expect.poll(() => deliveredMessageIds).toEqual([msg.id.msgId]);
        expect((await readIncoming(restartedStore, msg, Date.now())).dedupExpiresAt).toBeGreaterThan(Date.now());
        expect((await restarted.admitIncomingMessage(msg, source)).right).toEqual({ kind: 'duplicate', cause: 'dedup-row' });
        expect(deliveredMessageIds).toEqual([msg.id.msgId]);
    });

    it('translates an outbound apply-time CAS loss to the owner conflict result', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { sql } = storage;
        const namespace = 'psql-test:outbound:apply-conflict';
        const backend = new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now });
        const store = createALOutboundAdmissionStore({
            decodePrepared: decodeALOutboundTransportMessage,
            nowMs: Date.now,
            namespace,
            canonicalScope: namespace,
            backend,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        conflictNextAdmissionCommit(storage, { namespace, senderId: 'self' }, Date.now);

        await expect(store.commitBundle({
            senderId: 'self',
            expectedVersion: undefined,
            fencesSender: true,
            message: { originPeerId: 'self', msgId: 'outbound-conflict', expectedVersion: undefined, expiresAtMs: undefined },
            mutations: [{
                kind: 'set-msg-owner',
                msgId: 'outbound-conflict',
                senderId: 'self'
            }],
            durableEffects: [],
            endedTimeoutEffectIds: []
        })).resolves.toBe('conflict');
    });

    it('translates an outbound retry-schedule CAS loss to the owner conflict result', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { sql } = storage;
        const namespace = 'psql-test:outbound:retry-apply-conflict';
        const backend = new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now });
        const store = createALOutboundAdmissionStore({
            decodePrepared: decodeALOutboundTransportMessage,
            nowMs: Date.now,
            namespace,
            canonicalScope: namespace,
            backend,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        conflictNextAdmissionCommit(storage, { namespace, senderId: 'self' }, Date.now);

        const control = createTestALOutboundControlAdmission({
            admissionStore: store,
            workQueue: backend.workQueue,
            nowMs: Date.now,
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' }
        });

        await expect(control.scheduleNotYetInSyncRetry({
            senderId: 'self',
            expectedVersion: undefined,
            msgId: 'outbound-retry-conflict',
            maxAttempts: 1,
            expireAtTimestamp: Date.now() + 60_000,
            retryAtMs: Date.now()
        })).resolves.toEqual({ status: 'conflict' });
    });

    it('does not translate an unexpected outbound apply failure into a conflict', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { sql } = storage;
        const namespace = 'psql-test:outbound:apply-error';
        const store = createALOutboundAdmissionStore({
            decodePrepared: decodeALOutboundTransportMessage,
            nowMs: Date.now,
            namespace,
            canonicalScope: namespace,
            backend: new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now }),
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        vi.spyOn(sql, 'begin').mockRejectedValueOnce(new Error('outbound storage unavailable'));

        await expect(store.commitBundle({
            senderId: 'self',
            expectedVersion: undefined,
            fencesSender: true,
            message: { originPeerId: 'self', msgId: 'outbound-error', expectedVersion: undefined, expiresAtMs: undefined },
            mutations: [{
                kind: 'set-msg-owner',
                msgId: 'outbound-error',
                senderId: 'self'
            }],
            durableEffects: [],
            endedTimeoutEffectIds: []
        })).rejects.toThrow('outbound storage unavailable');
    });

    it('retains a post-read outbound conflict and activates its canonical row after restart', async () => {
        const storage = await createPSqlAdmissionTestStorage();
        const { repository } = storage;
        const options = {
            namespace: 'psql-test:outbound:runtime-conflict',
            repository,
            decodePrepared: decodeALOutboundPreparedMessage
        };
        const stores = createDefaultPSqlALOutboundRuntimeStores(options);
        const store = stores.admissionStore;
        const runtime = createOutboxOnlyTestRuntime(stores);
        await runtime.ready();
        const commit = store.commitBundle.bind(store);
        let attempts = 0;
        // Another commit of the message moves its version after each attempt's read, so every attempt loses the fence
        // its message's version takes; the send reads no row its sender's other messages share.
        vi.spyOn(store, 'commitBundle').mockImplementation(async (candidate) => {
            if (attempts < AL_OUTBOUND_COMMIT_ATTEMPTS) {
                expect(candidate.message.expectedVersion).toBe(attempts === 0 ? undefined : attempts);
                attempts += 1;
                await repository.upsert(
                    {
                        namespace: store.namespace,
                        key: toALOutboundOriginMessageKey({
                            row: 'msg-version',
                            namespace: store.namespace,
                            originPeerId: candidate.message.originPeerId,
                            msgId: candidate.message.msgId
                        }),
                        value: JSON.stringify({ msgId: candidate.message.msgId, version: attempts }),
                        expireAtTimestamp: Date.now() + 60_000
                    }
                );
            }
            return await commit(candidate);
        });
        const retain = store.retainPendingAdmission.bind(store);
        let disposal: Promise<void> | undefined;
        vi.spyOn(store, 'retainPendingAdmission').mockImplementationOnce(async (input) => {
            const status = await retain(input);
            disposal = runtime.dispose(); // Retention stops activation before admission returns.
            // Observe rejection now; join after admission rather than from its active retention callback.
            void disposal.catch(() => undefined);
            return status;
        });
        const message = createOutboundMessage('outbound-runtime-conflict');

        const result = await runtime.enqueueIfAbsent(message);
        expect(disposal).toBeDefined();
        await disposal;

        expect(result).toMatchObject({ verdict: { kind: 'pending' }, message });
        expect(await store.readSentMessage(message.id.msgId)).toBeUndefined();
        const canonical = await stores.workQueue.getItem(result.entries[0].key);
        expect(canonical?.status).toBe(EntityStatus.COMPLETED);
        expect(decodePersistedALMessage(canonical!.resource)).toEqual(JSON.parse(JSON.stringify(message)));
        const page = await stores.workQueue.readWorkPage({
            typeId: toALOutboundWorkType(store.namespace),
            status: EntityStatus.NEW,
            maxToRead: 2,
            order: 'key',
            cursor: null
        });
        expect(page.entries).toHaveLength(1);
        const pending = decodeALOutboundWorkEntry(page.entries[0], store.namespace, { message, decodePrepared: decodeALOutboundPreparedMessage });
        expect(pending.payload).toMatchObject({ kind: 'admit-message', preparedMessages: [] });
        expect(pending.expireAtTimestamp).toBe(message.constraints?.expiresAtMs);

        const restartedStores = createDefaultPSqlALOutboundRuntimeStores(options);
        const restarted = createOutboxOnlyTestRuntime(restartedStores);
        await restarted.ready();
        await expect.poll(() => restartedStores.admissionStore.readSentMessage(message.id.msgId)).toMatchObject({ msg: JSON.parse(JSON.stringify(message)) });
        const activated = await restartedStores.workQueue.getItem(canonical!.key);
        expect(activated?.status).toBe(EntityStatus.NEW);
        expect((await restarted.enqueueIfAbsent(message)).verdict).toEqual({ kind: 'duplicate' });
        expect(await restartedStores.workQueue.getItem(canonical!.key)).toEqual(activated);
    });
});

function createInboundTestRuntime(
    stores: ALInboundRuntimeStores,
    deliveredMessageIds: string[],
    controls: ALMessage[]
): ALInboundMessageRuntime {
    const runtime = new ALInboundMessageRuntime({
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'self',
            stores,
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
                connectedPeerIds: ['peer-1'],
                groupMemberPeerIds: ['self', 'peer-1'],
                overlayNeighborPeerIds: [],
                ...observations
            }),
        dispatchInboxEntry: async (entry) => {
            deliveredMessageIds.push(decodePersistedALMessage(entry.resource).id.msgId);
        },
        sendControlMessages: async (messages) => {
            controls.push(...messages);
        },
        diagnostics: undefined
    });
    onTestFinished(() => runtime.dispose());
    return runtime;
}

function createOutboxOnlyTestRuntime(
    stores: ALOutboundRuntimeStores<ALMessage>
): ALOutboundMessageRuntime<ALMessage> {
    const planOutgoingMessage: ALOutboundMessageRuntime.Dependencies<ALMessage>['planOutgoingMessage'] = (msg) => ({
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: []
    });
    const runtime = new ALOutboundMessageRuntime({
        ...createDefaultALOutboundRuntimeResources({
            stores,
            decodePrepared: decodeALOutboundPreparedMessage
        }),
        ...createOutboundTestDequeueDependencies(planOutgoingMessage),
        carrier: 'ws',
        recipientAuthentication: { kind: 'carrier' },
        toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
        readMessageFromEntry: (entry) => decodePersistedALMessage(entry.resource),
        decodePreparedMessage: decodeALOutboundPreparedMessage,
        planOutgoingMessage,
        sendPreparedMessage: async () => {
            throw new Error('An outbox-only admission must not submit a transport send');
        }
    });
    onTestFinished(() => runtime.dispose());
    return runtime;
}

function createOutboundMessage(resourceId: string): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'chat', resourceId, contextId: 'chat-1' },
            toPeerId: 'peer-1',
            typeId: 'chat.private-text.v1',
            resource: { text: 'hello' },
            options: { ttlMs: 30_000 }
        }
    );
}

function conflictNextAdmissionCommit(
    storage: PSqlAdmissionTestStorage,
    scope: Readonly<{ namespace: string; senderId: string; }>,
    nowMs: () => number
): void {
    const begin = storage.sql.begin;
    vi.spyOn(storage.sql, 'begin').mockImplementationOnce(async (write) => {
        await storage.repository.upsert(
            {
                namespace: scope.namespace,
                key: `${scope.namespace}:version:${scope.senderId}`,
                value: JSON.stringify({ senderId: scope.senderId, version: 1 }),
                expireAtTimestamp: nowMs() + 60_000
            }
        );
        return await begin(write);
    });
}

function createInboundMessage(msgId: string): ALMessage {
    const original = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route: { topicId: 'chat', resourceId: msgId, contextId: 'chat-1' },
            toPeerId: 'self',
            typeId: 'chat.private-text.v1',
            resource: { text: 'retry' },
            options: { ttlMs: 30_000 }
        }
    );
    return { ...original, id: { ...original.id, msgId } };
}

async function readIncoming(store: ALInboundAdmissionStore, msg: ALMessage, nowMs: number): Promise<ALInboundAdmissionRead> {
    return await store.readIncomingMessage({
        selfPeerId: 'self',
        orderingObserver: 'addressed',
        msg,
        source: { kind: 'ws-client', peerId: msg.id.senderId, authenticatedScope: AUTHENTICATED_SCOPE },
        nowMs,
        prePlan: planALMessageHandling(msg, { selfPeerId: 'self', nowMs })
    });
}

interface ConflictingInboundCommitInput {
    readonly storage: PSqlAdmissionTestStorage;
    readonly namespace: string;
    readonly msg: ALMessage;
    readonly nowMs: () => number;
    /**
     * The competitor's row the commit also writes: the message's owner row, after which every copy is a duplicate, or
     * its canonical envelope, which leaves the message unadmitted for a later attempt.
     */
    readonly row: 'owner' | 'envelope';
}

function conflictNextInboundCommit({ storage, namespace, msg, nowMs, row }: ConflictingInboundCommitInput): void {
    const begin = storage.sql.begin;
    const { msgId, senderId } = msg.id;
    const competing = row === 'owner'
        ? {
            key: `${namespace}:msg-owner:${encodeURIComponent(msgId)}:${encodeURIComponent(senderId)}`,
            value: {
                msgId,
                senderId,
                source: { kind: 'ws-client', peerId: senderId, authenticatedScope: AUTHENTICATED_SCOPE },
                supersedenceKey: null,
                deliveredLocally: true
            }
        }
        : {
            key: toALInboundMessageKey(namespace, { senderId, msgId }),
            value: { msgId, senderId, msg, retainUntilMs: nowMs() + 60_000 }
        };
    vi.spyOn(storage.sql, 'begin').mockImplementationOnce(async (write) => {
        await storage.repository.upsert({
            namespace,
            key: competing.key,
            value: JSON.stringify(competing.value),
            expireAtTimestamp: nowMs() + 60_000
        });
        return await begin(write);
    });
}
