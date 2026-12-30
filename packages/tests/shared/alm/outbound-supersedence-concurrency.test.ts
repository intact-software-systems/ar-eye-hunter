import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID } from '@shared/alm/open-indexed-db-admission-database.ts';
import { createALOutboundAdmissionStore, type ALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundMessageRuntime, ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { computeALOutboundDispatch, type ALOutboundComputedDto } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import type { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import '../../setup-browser-indexeddb.ts';
import { toTestALIdOfSender } from '../to-test-al-id-of-sender.ts';
import {
    claimOutboundTestWork,
    createOutboundCanonicalEntry,
    createOutboundMessage,
    releaseOutboundTestWork
} from './outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from './outbound-test-payload.ts';

interface ReadSupersedenceDecisionInput {
    readonly store: ALOutboundAdmissionStore<OutboundTestPayload>;
    readonly message: ALMessage;
    readonly creationNow: QueueBoxUtilities.CreationClock;
    readonly clock: ALOutboundMessageRuntime.Clock;
}

// A latest-wins row is keyed by its sender (ruled 2026-12-02), so the decisions that share it are one sender's.
describe('outbound shared supersedence decisions', () => {
    it.each(
        [
            { storage: 'memory', populated: false },
            { storage: 'memory', populated: true },
            { storage: 'indexeddb', populated: false },
            { storage: 'indexeddb', populated: true }
        ] as const
    )(
        'rejects a stale $storage decision after the sender\'s newer message changes the original observation (populated: $populated)',
        async ({ storage, populated }) => {
            const stores = createStore(storage);
            const store = stores.admissionStore;
            if (populated) {
                const seed = await readDecision({
                    store: store,
                    message: createMessage('sender-a', 0),
                    creationNow: () => Temporal.Now.instant(),
                    clock: { nowMs: () => Date.now() }
                });
                expect(await store.commitBundle(seed.bundle!)).toBe('committed');
                for (const work of await claimOutboundTestWork(stores, 10)) {
                    await releaseOutboundTestWork(stores, work.entry, { status: 'completed' });
                }
            }
            const older = createMessage('sender-a', 1);
            const newer = createMessage('sender-a', 2);
            const oldDecision = await readDecision({
                store: store,
                message: older,
                creationNow: () => Temporal.Now.instant(),
                clock: { nowMs: () => Date.now() }
            });
            const newDecision = await readDecision({
                store: store,
                message: newer,
                creationNow: () => Temporal.Now.instant(),
                clock: { nowMs: () => Date.now() }
            });
            expect(oldDecision.verdict).toMatchObject({ kind: 'admitted', durable: false });
            expect(newDecision.verdict).toMatchObject({ kind: 'admitted', durable: false });

            expect(await store.commitBundle(newDecision.bundle!)).toBe('committed');
            expect(await store.commitBundle(oldDecision.bundle!)).toBe('conflict');
            expect(await store.readSentMessage(older.id.msgId)).toBeUndefined();
            const effects = await claimOutboundTestWork(stores, 10);
            expect(effects.map((effect) => effect.payload.kind === 'send-prepared' ? effect.payload.message.msgId : '')).toEqual([newer.id.msgId]);

            const refreshed = await readDecision({
                store: store,
                message: older,
                creationNow: () => Temporal.Now.instant(),
                clock: { nowMs: () => Date.now() }
            });
            expect(refreshed.verdict.kind).toBe('superseded');
            expect(refreshed.bundle).toBeUndefined();
            expect(JSON.stringify((await store.readSentMessage(newer.id.msgId))?.msg)).toBe(JSON.stringify(newer));
        }
    );

    // sender-c names the same key as sender-a: its row is its own, so it commits beside sender-a's and moves nothing of it.
    it.each(['memory', 'indexeddb'] as const)('allows another sender on the same key and a newer message recomputed after conflict in %s', async (storage) => {
        const stores = createStore(storage);
        const store = stores.admissionStore;
        const older = createMessage('sender-a', 1);
        const newer = createMessage('sender-a', 2);
        const other = createMessage('sender-c', 3);
        const oldDecision = await readDecision({ store: store, message: older, creationNow: () => Temporal.Now.instant(), clock: { nowMs: () => Date.now() } });
        const newDecision = await readDecision({ store: store, message: newer, creationNow: () => Temporal.Now.instant(), clock: { nowMs: () => Date.now() } });
        const otherDecision = await readDecision({
            store: store,
            message: other,
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });

        expect(await store.commitBundle(oldDecision.bundle!)).toBe('committed');
        expect(await store.commitBundle(otherDecision.bundle!)).toBe('committed');
        expect(await store.commitBundle(newDecision.bundle!)).toBe('conflict');
        const retry = await readDecision({ store: store, message: newer, creationNow: () => Temporal.Now.instant(), clock: { nowMs: () => Date.now() } });
        expect(await store.commitBundle(retry.bundle!)).toBe('committed');
        expect((await readLatest(store, 'sender-a'))?.latestMsgId).toBe(newer.id.msgId);
        expect((await readLatest(store, 'sender-c'))?.latestMsgId).toBe(other.id.msgId);
        expect(JSON.stringify((await store.readSentMessage(other.id.msgId))?.msg)).toBe(JSON.stringify(other));
    });

    // Every writer of a latest row is its one sender, whose version every such commit fences and moves, so the version
    // decides any race between two writers. The latest row's own guard is left one case of its own: the row expires
    // between a decision's read and its commit, which no version records.
    it('conflicts when the latest row the decision read expires before its commit', async () => {
        let nowMs = Date.now();
        const clock = { nowMs: () => nowMs };
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), clock.nowMs);
        const store = createALOutboundAdmissionStore({
            nowMs: clock.nowMs,
            canonicalScope: 'outbound',
            decodePrepared: decodeOutboundTestPayload,
            namespace: 'outbound',
            backend,
            supersedenceTrackTtlMs: 1_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        const creationNow = () => Temporal.Instant.fromEpochMilliseconds(nowMs);
        const older = createMessage('sender-a', 1);
        const newer = createMessage('sender-a', 2);
        const first = await readDecision({ store, message: older, creationNow, clock });
        expect(await store.commitBundle(first.bundle!)).toBe('committed');
        const stale = await readDecision({ store, message: newer, creationNow, clock });
        expect(stale.verdict).toMatchObject({ kind: 'admitted' });

        nowMs += 1_001;

        expect(await store.commitBundle(stale.bundle!)).toBe('conflict');
        const recomputed = await readDecision({ store, message: newer, creationNow, clock });
        expect(await store.commitBundle(recomputed.bundle!)).toBe('committed');
    });
});

function createStore(storage: 'memory' | 'indexeddb'): ALOutboundRuntimeStores<OutboundTestPayload> {
    const backend = storage === 'memory'
        ? new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now)
        : new IndexedDbAdmissionBackend({
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: `supersedence-${crypto.randomUUID()}`,
            storeName: 'admission',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
    return {
        admissionStore: createALOutboundAdmissionStore({
            nowMs: Date.now,
            canonicalScope: 'outbound',
            decodePrepared: decodeOutboundTestPayload,
            namespace: 'outbound',
            backend,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention()
        }),
        workQueue: backend.workQueue
    };
}

function createMessage(senderId: string, sequence: number): ALMessage {
    const message = createOutboundMessage(`message-${sequence}`);
    return { ...message, id: toTestALIdOfSender(message.id, senderId), ordering: { orderingKey: 'shared-topic', seq: sequence } };
}

/** The latest row of `senderId`'s stream on the shared key, as a later message of that sender reads it. */
async function readLatest(store: ALOutboundAdmissionStore<OutboundTestPayload>, senderId: string) {
    const read = await store.readOutgoingMessage({
        msg: createMessage(senderId, 9),
        planner: (message) => ({
            msg: message,
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: [],
            supersedenceTracking: { enabled: true, algo: 'latest-wins', key: 'shared-topic' }
        }),
        observedCanonicalEntry: undefined,
        intent: 'enqueue',
        stampsAppliedSupersedence: false
    });
    return read.supersedence.latest;
}

async function readDecision(input: ReadSupersedenceDecisionInput): Promise<ALOutboundComputedDto<OutboundTestPayload>> {
    const read = await input.store.readOutgoingMessage({
        msg: input.message,
        planner: () => ({
            msg: input.message,
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: [{ text: input.message.id.msgId }],
            supersedenceTracking: { enabled: true, algo: 'latest-wins', key: 'shared-topic' }
        }),
        observedCanonicalEntry: undefined,
        intent: 'enqueue',
        stampsAppliedSupersedence: false
    });
    return computeALOutboundDispatch({
        read,
        outboxEntry: createOutboundCanonicalEntry(input.store, read.msg, input.creationNow()),
        dispatchAtMs: input.clock.nowMs(),
        intent: 'enqueue',
        phase: 'immediate',
        options: {}
    });
}
