import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { createTestALInboundWorkPort } from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { computeALInboundAdmission, computeALInboundBufferedRelease } from '@shared/alm/inbound/admission/compute-al-inbound-admission.ts';
import { createALInboundAdmissionStore, type ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import {
    computeALInboundBufferedReleasePlanningObservations,
    computeALInboundPlanningObservations
} from '@shared/alm/inbound/al-inbound-planner-snapshot.ts';
import { decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { readALInboundEffectFacts, type ALInboundEffectFacts } from '@shared/alm/inbound/prepare-al-inbound-commit-bundle.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID } from '@shared/alm/open-indexed-db-admission-database.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import '../../setup-browser-indexeddb.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { createPSqlAdmissionTestStorage } from '../../shared-server/al-runtime/postgres/create-p-sql-admission-test-storage.ts';
import type { InboundTestDecision } from './inbound-runtime-test-fixture.ts';

// A latest-wins row is keyed by its sender (ruled 2026-12-02), so the decisions that share it are one sender's.
describe.each(['memory', 'indexeddb', 'pglite'] as const)('inbound shared supersedence in %s', (storage) => {
    it('admits independent messages from the same sender using their original reads', async () => {
        const stores = await createStore(storage);
        const store = stores.admissionStore;
        const first = await readDecision(store, createMessage('same-sender', 1, 'first-topic'));
        const second = await readDecision(store, createMessage('same-sender', 2, 'second-topic'));
        const original = JSON.stringify(second.bundle);

        expect(await store.commitBundle(first.bundle)).toBe('committed');
        expect(await store.commitBundle(second.bundle)).toBe('committed');

        expect(JSON.stringify(second.bundle)).toBe(original);
        expect(await completeEffects(stores)).toEqual(expect.arrayContaining([first.read.msg.id.msgId, second.read.msg.id.msgId]));
    });

    it('still conflicts when two decisions admit the same message', async () => {
        const stores = await createStore(storage);
        const store = stores.admissionStore;
        const message = createMessage('same-sender', 1);
        const first = await readDecision(store, message);
        const duplicate = await readDecision(store, message);

        expect(await store.commitBundle(first.bundle)).toBe('committed');
        expect(await store.commitBundle(duplicate.bundle)).toBe('conflict');
        expect((await readDecision(store, message)).plan.dropReason).toContain('Duplicate message');
        expect(await completeEffects(stores)).toEqual([message.id.msgId]);
    });

    it('conflicts on a shared semantic dedup key across otherwise independent senders', async () => {
        const stores = await createStore(storage);
        const store = stores.admissionStore;
        const firstMessage = createMessage('sender-a', 1, 'first-topic');
        const secondMessage = createMessage('sender-b', 2, 'second-topic');
        const dedup = { algo: 'semantic-key' as const, opts: { semanticKey: 'same-command' } };
        const first = await readDecision(store, { ...firstMessage, qos: { ...firstMessage.qos, dedup } });
        const second = await readDecision(store, { ...secondMessage, qos: { ...secondMessage.qos, dedup } });

        expect(await store.commitBundle(first.bundle)).toBe('committed');
        expect(await store.commitBundle(second.bundle)).toBe('conflict');

        const retry = await readDecision(store, second.read.msg);
        expect(retry.plan.dropReason).toContain('Duplicate message');
        expect(retry.read.observations.messageOwner).toBeUndefined();
        expect(await completeEffects(stores)).toEqual([firstMessage.id.msgId]);
    });

    it('recomputes a shared ordering track after a different message advances it', async () => {
        const stores = await createStore(storage);
        const store = stores.admissionStore;
        const first = { ...createMessage('same-sender', 1, 'first-topic'), ordering: { orderingKey: 'ordered', seq: 1 } };
        const second = { ...createMessage('same-sender', 2, 'second-topic'), ordering: { orderingKey: 'ordered', seq: 2 } };
        const firstDecision = await readDecision(store, first);
        const secondDecision = await readDecision(store, second);

        expect(await store.commitBundle(secondDecision.bundle)).toBe('committed');
        expect(await store.commitBundle(firstDecision.bundle)).toBe('conflict');
        const retry = await readDecision(store, first);
        expect(retry.plan.orderingRuntime.releasableSeqs).toEqual([2]);
        expect(await store.commitBundle(retry.bundle)).toBe('committed');
    });

    it.each([false, true])('rejects a stale sender decision without recording its delivery or deduplication (populated: %s)', async (populated) => {
        const stores = await createStore(storage);
        const store = stores.admissionStore;
        if (populated) {
            const seed = await readDecision(store, createMessage('sender-a', 0));
            expect(await store.commitBundle(seed.bundle)).toBe('committed');
            await completeEffects(stores);
        }
        const older = createMessage('sender-a', 1);
        const newer = createMessage('sender-a', 2);
        const oldDecision = await readDecision(store, older);
        const newDecision = await readDecision(store, newer);
        const originalCandidate = JSON.stringify(oldDecision.bundle);
        expect(oldDecision.plan.dropReason).toBeUndefined();
        expect(newDecision.plan.dropReason).toBeUndefined();

        expect(await store.commitBundle(newDecision.bundle)).toBe('committed');
        expect(await store.commitBundle(oldDecision.bundle)).toBe('conflict');

        expect(JSON.stringify(oldDecision.bundle)).toBe(originalCandidate);
        const refreshed = await readDecision(store, older);
        expect(refreshed.read.observations.messageOwner).toBeUndefined();
        expect(refreshed.read.dedupExpiresAt).toBeUndefined();
        expect(refreshed.plan.supersedence.status).toBe('superseded');
        expect(refreshed.read.supersedence.latest?.latestMsgId).toBe(newer.id.msgId);
        expect(await completeEffects(stores)).toEqual([newer.id.msgId]);
    });

    // sender-c names the same key as sender-a: its row is its own, so it commits beside sender-a's and moves nothing of it.
    it('allows another sender on the same key and recomputes a newer message after conflict', async () => {
        const stores = await createStore(storage);
        const store = stores.admissionStore;
        const older = createMessage('sender-a', 1);
        const newer = createMessage('sender-a', 2);
        const unrelated = createMessage('sender-c', 3);
        const oldDecision = await readDecision(store, older);
        const newDecision = await readDecision(store, newer);
        const otherDecision = await readDecision(store, unrelated);

        expect(await store.commitBundle(oldDecision.bundle)).toBe('committed');
        expect(await store.commitBundle(otherDecision.bundle)).toBe('committed');
        expect(await store.commitBundle(newDecision.bundle)).toBe('conflict');
        const retry = await readDecision(store, newer);
        expect(retry.plan.dropReason).toBeUndefined();
        expect(await store.commitBundle(retry.bundle)).toBe('committed');

        const refreshed = await readDecision(store, older);
        expect(refreshed.read.supersedence.latest?.latestMsgId).toBe(newer.id.msgId);
        expect(refreshed.read.supersedence.replacement?.byMsgId).toBe(newer.id.msgId);
        const otherRead = await readDecision(store, unrelated);
        expect(otherRead.read.supersedence.latest?.latestMsgId).toBe(unrelated.id.msgId);
    });

    // The newer message is the same sender's on a track of its own, so the two share the supersedence latest alone.
    it('rejects a buffered-release decision when the sender\'s newer message changes its original observation', async () => {
        const stores = await createStore(storage);
        const store = stores.admissionStore;
        const older = { ...createMessage('sender-a', 1), ordering: { orderingKey: 'ordered-topic', seq: 1 } };
        const newer = { ...createMessage('sender-a', 2), ordering: { orderingKey: 'newer-topic', seq: 1 } };
        const admitted = await readDecision(store, older);
        expect(await store.commitBundle(admitted.bundle)).toBe('committed');
        expect(await completeEffects(stores)).toEqual([older.id.msgId]);
        const trackKey = toALOrderingTrackKey(older);
        if (trackKey === undefined) {
            throw new Error('Ordered message requires a track key');
        }
        const read = await store.readBufferedRelease({ trackKey, seq: 1, nowMs: Date.now() });
        if (read === undefined) {
            throw new Error('Expected the retained ordered delivery');
        }
        const plan = planALMessageHandling(older, {
            selfPeerId: 'receiver',
            fromPeerId: older.id.senderId,
            ...computeALInboundBufferedReleasePlanningObservations(read)
        });
        expect(plan.localDelivery.enabled).toBe(true);
        const buffered = computeALInboundBufferedRelease({
            orderingObserver: 'addressed',
            read,
            plan,
            facts: readEffectFacts(read.nowMs)
        });
        const originalCandidate = JSON.stringify(buffered);
        const newDecision = await readDecision(store, newer);
        expect(newDecision.plan.dropReason).toBeUndefined();
        expect(await store.commitBundle(newDecision.bundle)).toBe('committed');

        expect(await store.commitBundle(buffered)).toBe('conflict');

        expect(JSON.stringify(buffered)).toBe(originalCandidate);
        expect((await store.readBufferedRelease({ trackKey, seq: 1, nowMs: Date.now() }))?.supersedence.latest?.latestMsgId)
            .toBe(newer.id.msgId);
        expect(await completeEffects(stores)).toEqual([newer.id.msgId]);
    });
});

async function createStore(storage: 'memory' | 'indexeddb' | 'pglite'): Promise<ALInboundRuntimeStores> {
    const namespace = `inbound-supersedence-${crypto.randomUUID()}`;
    if (storage === 'indexeddb') {
        onTestFinished(() =>
            new Promise<void>((resolve, reject) => {
                const deletion = indexedDB.deleteDatabase(namespace);
                deletion.onsuccess = () => resolve();
                deletion.onerror = () => reject(deletion.error);
                deletion.onblocked = () => reject(new Error('Owned admission database deletion is blocked'));
            })
        );
    }
    const backend = storage === 'memory'
        ? new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now)
        : storage === 'indexeddb'
        ? new IndexedDbAdmissionBackend({
            transactionTimings: undefined,
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: namespace,
            storeName: 'admission',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        })
        : new PSqlAdmissionWorkBackend({ sql: (await createPSqlAdmissionTestStorage()).sql, namespace, nowMs: Date.now });
    return {
        admissionStore: createALInboundAdmissionStore({
            nowMs: Date.now,
            namespace,
            backend,
            orderingTrackTtlMs: 60_000,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention(),
            maxOrderingTracks: undefined,
            maxDeliveredMarkers: undefined
        }),
        workQueue: backend.workQueue
    };
}

function createMessage(senderId: string, version: number, supersedenceKey = 'shared-topic'): ALMessage {
    const message = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId,
            route: { topicId: 'latest-values', resourceId: crypto.randomUUID(), contextId: 'receiver' },
            toPeerId: 'receiver',
            typeId: 'latest-value.v1',
            resource: { version },
            options: {
                qos: {
                    delivery: { algo: 'best-effort' },
                    ack: { algo: 'none' },
                    durability: { algo: 'volatile' },
                    supersedence: { algo: 'latest-wins', opts: { supersedenceKey } }
                }
            }
        }
    );
    const createdTs = Date.now() - 1_000 + version;
    return { ...message, id: { ...message.id, ts: createdTs }, audit: { ...message.audit, createdTs } };
}

async function readDecision(store: ALInboundAdmissionStore, message: ALMessage): Promise<InboundTestDecision> {
    const nowMs = Date.now();
    const source = { kind: 'ws-client' as const, peerId: message.id.senderId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } };
    const context = { selfPeerId: 'receiver', fromPeerId: message.id.senderId, nowMs };
    const prePlan = planALMessageHandling(message, context);
    const read = await store.readIncomingMessage({ selfPeerId: 'receiver', orderingObserver: 'addressed', msg: message, source, nowMs, prePlan });
    const plan = planALMessageHandling(message, { ...context, ...computeALInboundPlanningObservations(read) });
    return {
        read,
        plan,
        bundle: computeALInboundAdmission({
            read,
            plan,
            facts: readEffectFacts(nowMs),
            canForward: false,
            recordedParentPresent: true,
            gapRenewalStretch: 1,
            retriedCopyNextHopPeerIds: []
        })
    };
}

function readEffectFacts(nowMs: number): ALInboundEffectFacts {
    return readALInboundEffectFacts(nowMs, {
        newControlId: crypto.randomUUID.bind(crypto),
        selfPeerId: 'receiver',
        createInboxEntry: (incoming) => QueueBoxUtilities.toResourceEntryFromMsg(incoming, 'inbox', Temporal.Now.instant())
    }, () => AL_GAP_NACK_RELAY_HOP_LIMIT);
}

async function completeEffects(stores: ALInboundRuntimeStores): Promise<string[]> {
    const namespace = stores.admissionStore.namespace;
    const port = createTestALInboundWorkPort({ carrier: 'ws', ...stores, nowMs: Date.now });
    const page = await port.readPage({ status: EntityStatus.NEW, maxToRead: 10, cursor: null });
    const deliveries: string[] = [];
    for (const claim of await port.claim({ maxCount: 10, observedEntries: page.entries, heldTypes: new Set() })) {
        const effect = decodeALInboundWorkEntry(claim.entry, namespace);
        if (effect.payload.kind === 'dispatch-local') {
            deliveries.push(effect.payload.message.msgId);
        }
        await port.releaseAll([{ claim: claim, outcome: { status: 'completed' } }]);
    }
    return deliveries;
}
