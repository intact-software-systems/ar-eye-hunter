import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { toALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import { computeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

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

// The version before held 6 at position 0 and armed its held start's timer; its row lists no gaps. A session's gaps keep
// their times in its record now, so the timer ends and does nothing: the row stays no record and nothing is asked.
it('completes a renewal timer the version before armed for a session, asking and delivering nothing', async () => {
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
    const oldRow = { lastContiguousSeq: 0, bufferedSeqs: [6], updatedAtMs: T0 };
    const oldTimer = computeALInboundWorkEntry({
        namespace,
        effectId: 'renew-gap:version-before',
        payload: {
            kind: 'renew-gap',
            trackKey,
            range: { from: 1, to: 5 },
            requestNumber: 4,
            toPeerId: sixth.id.senderId,
            message: toALInboundMessageReference(sixth),
            traceId: sixth.id.traceId,
            signsForRecipient: false,
            heldStart: true
        },
        observedAtMs: T0,
        expireAtTimestamp: T0 + 60_000,
        carrier: 'ws',
        signsForRecipient: false
    }).entry;
    await backend.write(async (transaction) => {
        await transaction.set(`${namespace}:ordering:${trackKey}`, oldRow, T0 + 60_000);
    }, null);
    await stores.workQueue.setItem(oldTimer.key, oldTimer, { expireAtTimestamp: T0 + 60_000 });
    const sendsBefore = fixture.controlSends.length;

    for (let atMs = 250; atMs <= 15_000; atMs += 250) {
        vi.setSystemTime(T0 + atMs);
        await runInboundWorkDueNow(fixture);
    }

    expect((await stores.workQueue.getItem(oldTimer.key))?.status).toBe(EntityStatus.COMPLETED);
    expect(fixture.controlSends.length).toBe(sendsBefore);
    expect(fixture.deliveredMessages).toEqual([]);
    expect(await stores.admissionStore.readOrderingSnapshot(trackKey, Date.now())).toEqual(oldRow);
});
