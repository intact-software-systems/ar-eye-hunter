// @vitest-environment happy-dom

import 'fake-indexeddb/auto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { computeALOutboundWorkEntry } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/mod.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createIndexedDbOutboundTestStores,
    OUTBOUND_TEST_SEND_PLANNER,
    peekOutboundWorkReadyAt,
    runOutboundWorkTask
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

type TestStores = ALOutboundRuntimeStores<OutboundTestPayload>;

/** The two stores an outbound lane keeps its work on. */
const LANE_STORES: readonly (readonly [string, () => TestStores])[] = [
    ['memory', () => createDefaultOutboundTestStores()],
    ['IndexedDB', () =>
        createIndexedDbOutboundTestStores({
            observer: createPassThroughIndexedDbOperationObserver(),
            namespace: 'expired-read-bound'
        })]
];

const NOW_MS = Date.UTC(2026, 11, 4, 12);

interface LaneWorkRow {
    readonly id: string;
    readonly dueAtMs: number;
    readonly expireAtMs: number;
}

/** A row of the lane's own work type, written as the lane's admission writes one. */
async function retainLaneWork(stores: TestStores, row: LaneWorkRow): Promise<void> {
    await stores.workQueue.enqueueIfAbsent(computeALOutboundWorkEntry({
        namespace: stores.admissionStore.namespace,
        effectId: `ack-timeout:${row.id}:1`,
        payload: { kind: 'ack-timeout', msgId: row.id },
        observedAtMs: row.dueAtMs,
        retryAtMs: row.dueAtMs,
        expireAtTimestamp: row.expireAtMs
    }));
}

/** The lane over `stores`, the messages its carrier ran and the durable batches it ran. */
function createObservedLane(stores: TestStores) {
    const sent: ALMessage[] = [];
    const durableBatches: number[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: OUTBOUND_TEST_SEND_PLANNER,
        dequeueTiming: (observation) => {
            if (observation.kind === 'work-batch' && observation.lane === 'durable') {
                durableBatches.push(observation.batch.claimedCount);
            }
        },
        sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
            sent.push(lifecycle.canonicalMessage);
            return { status: 'sent', submissionAttempted: true };
        }
    });
    return { runtime, sent, durableBatches };
}

/** Runs the lane's batches as its engine does: one for each time the lane advertises work due now, and none else. */
async function runBatchesWhileDue(runtime: object, stores: TestStores): Promise<void> {
    for (let batch = 0; batch < 20; batch += 1) {
        const readyAtMs = await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace);
        if (readyAtMs === undefined || readyAtMs > Date.now()) {
            return;
        }
        await runOutboundWorkTask(runtime);
    }
}

afterEach(() => {
    vi.useRealTimers();
});

describe.each(LANE_STORES)('the outbound lane behind expired rows of its work type on the %s store', (_store, createStores) => {
    it('delivers a message queued behind 600 expired rows', async () => {
        // The bound must not cost the delivery an unbounded claim made: a claim removes 256 expired rows and takes
        // nothing, and the page the lane reads next stops at 256 more and shows no row. On IndexedDB the lane would
        // rest with the message still queued were that page's bound not a ready time; the memory lane claims again
        // as it admits, so there the case holds without it. Every expired row is due before the message's send. The
        // admission runs the first batch itself, and the clock is the real one because an admission reads it.
        const stores = createStores();
        const nowMs = Date.now();
        for (let index = 0; index < 600; index += 1) {
            await retainLaneWork(stores, { id: `expired-${index}`, dueAtMs: nowMs - 60_000 + index, expireAtMs: nowMs - 1_000 });
        }
        const { runtime, sent } = createObservedLane(stores);
        const message = newALUnicastMessage({
            createdAtEpochMs: nowMs,
            senderId: 'sender',
            route: { topicId: 'chat', resourceId: 'behind-expired-rows', contextId: 'conversation-1' },
            toPeerId: 'receiver',
            typeId: 'chat.private-text.v1',
            resource: { text: 'behind expired rows' },
            options: { ttlMs: 30_000 }
        });

        await runtime.enqueueIfAbsent(message);
        await runBatchesWhileDue(runtime, stores);

        expect(sent.map((msg) => msg.id.msgId)).toEqual([message.id.msgId]);
    });

    it('rests until the due instant of the 256th expired row that is not yet due, then removes those rows in one batch', async () => {
        // A page reads rows due or not, a claim only rows due by now. 300 expired rows due from a minute ahead stand
        // before a live row due in an hour: the page stops at the 256th and shows nothing, and no claim can remove a
        // row before it is due. A bound answered as "work now" would run batch after batch that take nothing; a bound
        // that is no ready time at all would hide the live row for good.
        vi.useFakeTimers({ toFake: ['Date'], now: NOW_MS });
        const stores = createStores();
        const expiredDueAtMs = (index: number) => NOW_MS + 60_000 + index * 1_000;
        const liveDueAtMs = NOW_MS + 3_600_000;
        for (let index = 0; index < 300; index += 1) {
            await retainLaneWork(stores, { id: `expired-${index}`, dueAtMs: expiredDueAtMs(index), expireAtMs: NOW_MS - 1_000 });
        }
        await retainLaneWork(stores, { id: 'live', dueAtMs: liveDueAtMs, expireAtMs: liveDueAtMs + 60_000 });
        const { runtime, durableBatches } = createObservedLane(stores);
        const readReadyAt = () => peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace);

        await runBatchesWhileDue(runtime, stores);
        const before = { batches: durableBatches.length, readyAtMs: await readReadyAt() };
        vi.setSystemTime(expiredDueAtMs(255));
        await runBatchesWhileDue(runtime, stores);

        expect({ before, after: { batches: durableBatches.length, readyAtMs: await readReadyAt() } }).toEqual({
            before: { batches: 0, readyAtMs: expiredDueAtMs(255) },
            after: { batches: 1, readyAtMs: liveDueAtMs }
        });
    });
});
