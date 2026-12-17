import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestBackendStores,
    createInboundTestRuntime,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow
} from '../../inbound-runtime-test-fixture.ts';
import { toAskedRanges } from '../session-ask-port.ts';
import { session } from '../session-copies.ts';

const T0 = Date.UTC(2026, 11, 17, 12);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
});

afterEach(() => {
    vi.useRealTimers();
});

it('starts a conversation anew where only a position row of the version before is stored, delivering nothing twice', async () => {
    const namespace = 'session-conversation-upgrade';
    const { backend, stores } = createInboundTestBackendStores({
        namespace,
        storage: 'memory',
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const fixture = createInboundTestRuntime({ carrier: 'ws', effectWorkerId: namespace, stores });
    const sixth = session({ orderingKey: 'chat', seq: 6, priorSeq: 5 });
    const trackKey = toALOrderingTrackKey(sixth)!;
    // What the version before left: its position row at 5, and the progress of the five deliveries it completed.
    await backend.write(async (transaction) => {
        await transaction.set(`${namespace}:ordering:${trackKey}`, { lastContiguousSeq: 5, bufferedSeqs: [], updatedAtMs: T0 }, T0 + 60_000);
        await transaction.set(`${namespace}:delivered:${trackKey}`, { completedThrough: 5, expireAtTimestamp: T0 + 60_000 }, T0 + 60_000);
    }, null);

    await fixture.runtime.admitIncomingMessage(sixth, INBOUND_TEST_SOURCE);
    await runInboundWorkDueNow(fixture);

    expect(fixture.deliveredMessages).toEqual([]);
    expect(await stores.admissionStore.readOrderingSnapshot(trackKey, Date.now())).toMatchObject({
        lastContiguousSeq: 0,
        bufferedSeqs: [6]
    });
    expect(toAskedRanges(fixture.controlSends.flat())).toContainEqual({ from: 1, to: 5 });

    for (let atMs = 250; atMs <= 15_000; atMs += 250) {
        vi.setSystemTime(T0 + atMs);
        await runInboundWorkDueNow(fixture);
    }

    expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([6]);
});

// The version before held 6 at position 0 and armed its held start's timers; its row lists no gaps. The planner reads
// such a row as no record, but the held entry reads it as a record at 0 with no gap open: read as no record, the hold
// would end nothing and 6 would be lost. Task 2 removes the held entry, and this second reading with it.
it('ends a held start the version before armed and delivers its held copy, reading the row as a record at 0', async () => {
    const namespace = 'session-conversation-upgrade-held-start';
    const { backend, stores } = createInboundTestBackendStores({
        namespace,
        storage: 'memory',
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const fixture = createInboundTestRuntime({ carrier: 'ws', effectWorkerId: namespace, stores });
    const sixth = session({ orderingKey: 'chat', seq: 6, priorSeq: 5 });
    const trackKey = toALOrderingTrackKey(sixth)!;
    await fixture.runtime.admitIncomingMessage(sixth, INBOUND_TEST_SOURCE);
    await runInboundWorkDueNow(fixture);
    await backend.write(async (transaction) => {
        await transaction.set(`${namespace}:ordering:${trackKey}`, { lastContiguousSeq: 0, bufferedSeqs: [6], updatedAtMs: T0 }, T0 + 60_000);
    }, null);

    for (let atMs = 250; atMs <= 15_000; atMs += 250) {
        vi.setSystemTime(T0 + atMs);
        await runInboundWorkDueNow(fixture);
    }

    expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([6]);
    expect(await stores.admissionStore.readOrderingSnapshot(trackKey, Date.now())).toEqual({
        lastContiguousSeq: 6,
        bufferedSeqs: [],
        updatedAtMs: expect.any(Number),
        gaps: []
    });
});
