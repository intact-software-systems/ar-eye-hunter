import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';

import {
    createInboundTestMessage,
    createInboundTestRuntime,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SOURCE,
    type InboundTestRuntime
} from '../../../shared/alm/inbound-runtime-test-fixture.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { createPostgresInboundRuntimeStores } from './test-support/create-postgres-inbound-admission-store.ts';
import {
    deletePostgresRunRows,
    NO_POSTGRES_RUN_ROWS,
    readPostgresRunRowCounts
} from './test-support/delete-postgres-run-rows.ts';

const RUN_ID = `al-inbound-superseded-held-release-${crypto.randomUUID()}`;
const TRACK_KEY = toALOrderingTrackKey(createInboundTestMessage({ msgId: 'track', seq: 1 }))!;
const SUPERSEDENCE_KEY = 'feed-latest';
/** Lane rounds run while the stored copy's consumer is absent, in which the slot released above it must not be delivered. */
const HANDED_BACK_ROUNDS = 5;
/** Longer than the wait before the next claim of a delivery set aside for an absent consumer. */
const HANDED_BACK_DELIVERY_TIMEOUT_MS = 30_000;

// The newer message's admission commit deletes the held slot its key replaces and rewrites, in the same transaction,
// the stored slot of another message that waited on it (ruled 2026-12-09, "Approve, in store entry (Recommended)").
describe.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')('PostgreSQL release past a held slot a newer message of its key replaced', () => {
    let sql: PostgresSql | undefined;

    beforeAll(async () => {
        sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
    });

    afterAll(async () => {
        if (sql !== undefined) {
            try {
                await deletePostgresRunRows(sql, RUN_ID);
                expect(await readPostgresRunRowCounts(sql, RUN_ID)).toEqual(NO_POSTGRES_RUN_ROWS);
            }
            finally {
                await sql.end();
            }
        }
    });

    it('stores the waiting slot of another message past the replaced one, and delivers both in order once the gap closes', async () => {
        const resyncs: ALInboundResyncRequired[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            stores: createPostgresInboundRuntimeStores(sql!, RUN_ID),
            effectWorkerId: `al-inbound:${RUN_ID}`,
            onResyncRequired: (resync) => resyncs.push(resync)
        });
        await admit(fixture, toLatestWins('replaced', 2));
        await admit(fixture, createInboundTestMessage({ msgId: 'between', seq: 3 }));
        await admit(fixture, toLatestWins('replacing', 4));

        expect(await readStoredSlot(fixture, 2)).toBeUndefined();
        expect(await readStoredSlot(fixture, 3)).toMatchObject({ status: 'omitted', priorSeq: 1 });
        expect(await readStoredSlot(fixture, 4)).toMatchObject({ status: 'gap' });

        await admit(fixture, createInboundTestMessage({ msgId: 'first', seq: 1 }));
        // The shared database holds other runs' work rows, so the lane is run round by round rather than until it is idle.
        await expect.poll(async () => {
            await fixture.queueEngine.runOnce();
            return fixture.deliveredMessages.map((msg) => msg.id.msgId);
        }).toEqual(['first', 'between', 'replacing']);
        await expect.poll(async () =>
            (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER, 'every-track')).completedThrough
        ).toBe(4);
        expect(resyncs).toEqual([]);
    });

    // The record skips sequences for this receiver: the stored track lets go of the deleted sequence it steps over.
    it('releases the newer message through the prior its rewrite set, on a track whose record skips sequences', async () => {
        const resyncs: ALInboundResyncRequired[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            stores: createPostgresInboundRuntimeStores(sql!, `${RUN_ID}:recorded`),
            effectWorkerId: `al-inbound:${RUN_ID}:recorded`,
            onResyncRequired: (resync) => resyncs.push(resync)
        });
        await admit(fixture, toRecordedCopy('first', 1, 0));
        await admit(fixture, toRecordedCopy('replaced', 5, 3, SUPERSEDENCE_KEY));
        await admit(fixture, toRecordedCopy('replacing', 7, 5, SUPERSEDENCE_KEY));
        await admit(fixture, toRecordedCopy('third', 3, 1));

        expect(await fixture.stores.admissionStore.readOrderingSnapshot(TRACK_KEY, Date.now())).toMatchObject({
            lastContiguousSeq: 7,
            bufferedSeqs: []
        });
        await expect.poll(async () => {
            await fixture.queueEngine.runOnce();
            return fixture.deliveredMessages.map((msg) => msg.id.msgId);
        }).toEqual(['first', 'third', 'replacing']);
        await expect.poll(async () =>
            (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER, 'every-track')).completedThrough
        ).toBe(7);
        expect(resyncs).toEqual([]);
    });

    // The WS server's setting, WS-leg copies naming carrier priors. Two commits delete a slot each, and the lower deleted
    // sequence is the one just above the gap-closing copy: the stored snapshot still lists both, the newest slot neither.
    it('releases the newest message at the lowest deleted sequence of a chain, at the WS server\'s setting', async () => {
        const resyncs: ALInboundResyncRequired[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            stores: createPostgresInboundRuntimeStores(sql!, `${RUN_ID}:chain`),
            effectWorkerId: `al-inbound:${RUN_ID}:chain`,
            onResyncRequired: (resync) => resyncs.push(resync)
        });
        await admit(fixture, toWsLegCopy('first', 1, 0));
        await admit(fixture, toWsLegCopy('fourth', 4, 3, SUPERSEDENCE_KEY));
        await admit(fixture, toWsLegCopy('sixth', 6, 4, SUPERSEDENCE_KEY));
        await admit(fixture, toWsLegCopy('eighth', 8, 6, SUPERSEDENCE_KEY));

        expect(await fixture.stores.admissionStore.readOrderingSnapshot(TRACK_KEY, Date.now())).toMatchObject({
            lastContiguousSeq: 1,
            bufferedSeqs: [4, 6, 8]
        });
        expect(await readStoredSlot(fixture, 4)).toBeUndefined();
        expect(await readStoredSlot(fixture, 6)).toBeUndefined();
        expect(await readStoredSlot(fixture, 8)).toMatchObject({ status: 'omitted', priorSeq: 3 });

        await admit(fixture, toWsLegCopy('third', 3, 1));

        expect(await fixture.stores.admissionStore.readOrderingSnapshot(TRACK_KEY, Date.now())).toMatchObject({
            lastContiguousSeq: 8,
            bufferedSeqs: []
        });
        await expect.poll(async () => {
            await fixture.queueEngine.runOnce();
            return fixture.deliveredMessages.map((msg) => msg.id.msgId);
        }).toEqual(['first', 'third', 'eighth']);
        await expect.poll(async () =>
            (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER, 'every-track')).completedThrough
        ).toBe(8);
        expect(resyncs).toEqual([]);
    });

    // The WS server's setting. The stored copy 5 and the replaced 6 name one carrier prior, so the rewritten slot 8 is
    // released above 5 while it waits on 3: its delivery follows 5's, also while 5's is handed back for an absent consumer.
    it('delivers a stored copy before the rewritten slot released above it, at the WS server\'s setting', async () => {
        const resyncs: ALInboundResyncRequired[] = [];
        let consumerPresent = false;
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            canDispatchMessage: (msg) => consumerPresent || msg.id.msgId !== 'fifth',
            stores: createPostgresInboundRuntimeStores(sql!, `${RUN_ID}:owed-below`),
            effectWorkerId: `al-inbound:${RUN_ID}:owed-below`,
            onResyncRequired: (resync) => resyncs.push(resync)
        });
        await admit(fixture, toWsLegCopy('first', 1, 0));
        await admit(fixture, toWsLegCopy('replaced', 6, 3, SUPERSEDENCE_KEY));
        await admit(fixture, toWsLegCopy('fifth', 5, 3));
        await admit(fixture, toWsLegCopy('replacing', 8, 6, SUPERSEDENCE_KEY));
        await admit(fixture, toWsLegCopy('third', 3, 1));
        expect(await readStoredSlot(fixture, 8)).toMatchObject({ status: 'omitted', priorSeq: 3 });

        await expect.poll(async () => {
            await fixture.queueEngine.runOnce();
            return fixture.deliveredMessages.map((msg) => msg.id.msgId);
        }).toContain('third');
        for (let round = 0; round < HANDED_BACK_ROUNDS; round += 1) {
            await fixture.queueEngine.runOnce();
        }
        expect(fixture.deliveredMessages.map((msg) => msg.id.msgId)).toEqual(['first', 'third']);

        consumerPresent = true;
        await expect.poll(async () => {
            await fixture.queueEngine.runOnce();
            return fixture.deliveredMessages.map((msg) => msg.id.msgId);
        }, { timeout: HANDED_BACK_DELIVERY_TIMEOUT_MS }).toEqual(['first', 'third', 'fifth', 'replacing']);
        await expect.poll(async () =>
            (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER, 'every-track')).completedThrough
        ).toBe(8);
        expect(resyncs).toEqual([]);
    }, 2 * HANDED_BACK_DELIVERY_TIMEOUT_MS);

    // The WS server's setting. The stored 4 waits on 3, which ended at the origin; 5 names 2. The admission of 2 releases
    // 4 before 5 and rewrites, in the same transaction, 4's slot to wait on 2 (ruled 2026-12-12, "Deliver both in order
    // (Recommended)", D1106).
    it('rewrites a stored copy the release would pass to wait on its release position, and delivers it first', async () => {
        const resyncs: ALInboundResyncRequired[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            stores: createPostgresInboundRuntimeStores(sql!, `${RUN_ID}:stored-below`),
            effectWorkerId: `al-inbound:${RUN_ID}:stored-below`,
            onResyncRequired: (resync) => resyncs.push(resync)
        });
        await admit(fixture, toWsLegCopy('first', 1, 0));
        await admit(fixture, toWsLegCopy('fourth', 4, 3));
        await admit(fixture, toWsLegCopy('fifth', 5, 2));
        await admit(fixture, toWsLegCopy('second', 2, 1));
        expect(await readStoredSlot(fixture, 4)).toMatchObject({ status: 'omitted', priorSeq: 2 });

        await expect.poll(async () => {
            await fixture.queueEngine.runOnce();
            return fixture.deliveredMessages.map((msg) => msg.id.msgId);
        }).toEqual(['first', 'second', 'fourth', 'fifth']);
        await expect.poll(async () =>
            (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER, 'every-track')).completedThrough
        ).toBe(5);
        expect(resyncs).toEqual([]);
    });

    // As above, with 2 admitted before 5 arrives: the arrival's commit releases 4 first and rewrites its slot alike.
    it('rewrites a stored copy an arriving copy passes to wait on the position, and delivers it first', async () => {
        const resyncs: ALInboundResyncRequired[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            stores: createPostgresInboundRuntimeStores(sql!, `${RUN_ID}:stored-below-arrival`),
            effectWorkerId: `al-inbound:${RUN_ID}:stored-below-arrival`,
            onResyncRequired: (resync) => resyncs.push(resync)
        });
        await admit(fixture, toWsLegCopy('first', 1, 0));
        await admit(fixture, toWsLegCopy('second', 2, 1));
        await admit(fixture, toWsLegCopy('fourth', 4, 3));
        await admit(fixture, toWsLegCopy('fifth', 5, 2));
        expect(await readStoredSlot(fixture, 4)).toMatchObject({ status: 'omitted', priorSeq: 2 });

        await expect.poll(async () => {
            await fixture.queueEngine.runOnce();
            return fixture.deliveredMessages.map((msg) => msg.id.msgId);
        }).toEqual(['first', 'second', 'fourth', 'fifth']);
        await expect.poll(async () =>
            (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER, 'every-track')).completedThrough
        ).toBe(5);
        expect(resyncs).toEqual([]);
    });

    // 5 waits on 4, which ended; 6 names 3. 7 replaces 3, deleting its slot, so 6 waits on 2. 2's release passes 3,
    // which no delivery completes, and releases 5 at 2, then 6 and 7.
    it('releases a stored copy past a slot a newer message of its key deleted to wait on the copy released before it', async () => {
        const resyncs: ALInboundResyncRequired[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            stores: createPostgresInboundRuntimeStores(sql!, `${RUN_ID}:stored-past-deleted`),
            effectWorkerId: `al-inbound:${RUN_ID}:stored-past-deleted`,
            onResyncRequired: (resync) => resyncs.push(resync)
        });
        await admit(fixture, toWsLegCopy('first', 1, 0));
        await admit(fixture, toWsLegCopy('replaced', 3, 2, SUPERSEDENCE_KEY));
        await admit(fixture, toWsLegCopy('fifth', 5, 4));
        await admit(fixture, toWsLegCopy('sixth', 6, 3));
        await admit(fixture, toWsLegCopy('replacing', 7, 6, SUPERSEDENCE_KEY));
        await admit(fixture, toWsLegCopy('second', 2, 1));
        await admit(fixture, toWsLegCopy('eighth', 8, 7));
        expect(await readStoredSlot(fixture, 5)).toMatchObject({ status: 'omitted', priorSeq: 2 });

        await expect.poll(async () => {
            await fixture.queueEngine.runOnce();
            return fixture.deliveredMessages.map((msg) => msg.id.msgId);
        }).toEqual(['first', 'second', 'fifth', 'sixth', 'replacing', 'eighth']);
        await expect.poll(async () =>
            (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER, 'every-track')).completedThrough
        ).toBe(8);
        expect(resyncs).toEqual([]);
    });

    // The WS server's setting. 4 and 5 both wait on 3, which ended at the origin; 6 names 2. The admission of 2 releases
    // 4, 5 and 6 in one commit. The lane claims rows by their due time and then their insertion; the absent consumer of
    // one copy hands its row back, so the other is read first, in either order: 5 waits on 3, which has no stored slot
    // and which the track's position passed.
    it.each([
        { absent: 'fourth', order: 'the higher read first' },
        { absent: 'fifth', order: 'the lower read first' }
    ])('delivers two stored copies released past one sequence with no stored slot, $order', async ({ absent }) => {
        const resyncs: ALInboundResyncRequired[] = [];
        let consumerPresent = false;
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            canDispatchMessage: (msg) => consumerPresent || msg.id.msgId !== absent,
            stores: createPostgresInboundRuntimeStores(sql!, `${RUN_ID}:two-past-one-${absent}`),
            effectWorkerId: `al-inbound:${RUN_ID}:two-past-one-${absent}`,
            onResyncRequired: (resync) => resyncs.push(resync)
        });
        await admit(fixture, toWsLegCopy('first', 1, 0));
        await admit(fixture, toWsLegCopy('fourth', 4, 3));
        await admit(fixture, toWsLegCopy('fifth', 5, 3));
        await admit(fixture, toWsLegCopy('sixth', 6, 2));
        await admit(fixture, toWsLegCopy('second', 2, 1));
        await expect.poll(async () => {
            await fixture.queueEngine.runOnce();
            return fixture.deliveredMessages.map((msg) => msg.id.msgId);
        }).toContain('second');
        for (let round = 0; round < HANDED_BACK_ROUNDS; round += 1) {
            await fixture.queueEngine.runOnce();
        }

        consumerPresent = true;
        await admit(fixture, toWsLegCopy('seventh', 7, 6));
        await expect.poll(async () => {
            await fixture.queueEngine.runOnce();
            return fixture.deliveredMessages.map((msg) => msg.id.msgId);
        }, { timeout: HANDED_BACK_DELIVERY_TIMEOUT_MS }).toEqual(['first', 'second', 'fourth', 'fifth', 'sixth', 'seventh']);
        await expect.poll(async () =>
            (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER, 'every-track')).completedThrough
        ).toBe(7);
        expect(resyncs).toEqual([]);
    }, 2 * HANDED_BACK_DELIVERY_TIMEOUT_MS);

    // The track holds its start for 2, 3's WS send. 5 waits on 4, which ended; 6 names 3. The bounded hold's commit
    // enters at 3 and releases 5 before 6, its slot rewritten to wait on 3. The queue runs on the database's clock.
    it('ends the bounded hold at the held copy and delivers a stored copy below one released there, in order', async () => {
        const resyncs: ALInboundResyncRequired[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            stores: createPostgresInboundRuntimeStores(sql!, `${RUN_ID}:stored-below-hold`),
            effectWorkerId: `al-inbound:${RUN_ID}:stored-below-hold`,
            onResyncRequired: (resync) => resyncs.push(resync)
        });
        await admit(fixture, toWsLegCopy('third', 3, 2));
        await admit(fixture, toWsLegCopy('fifth', 5, 4));
        await admit(fixture, toWsLegCopy('sixth', 6, 3));

        await expect.poll(async () => {
            await fixture.queueEngine.runOnce();
            return fixture.deliveredMessages.map((msg) => msg.id.msgId);
        }, { timeout: 20_000, interval: 250 }).toEqual(['third', 'fifth', 'sixth']);
        await expect.poll(async () =>
            (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER, 'every-track')).completedThrough
        ).toBe(6);
        expect(resyncs).toEqual([]);
    }, 30_000);
});

/** A copy whose record names, for this receiver, the sequence its sender sent it before this one. */
function toRecordedCopy(msgId: string, seq: number, priorSeq: number, supersedenceKey?: string): ALMessage {
    const message = createInboundTestMessage({ msgId, seq, supersedenceKey });
    return { ...message, ordering: { ...message.ordering!, priorSeqByRecipient: { [INBOUND_TEST_SELF_PEER_ID]: priorSeq } } };
}

/** Origin `sender`'s WS-leg copy, naming the last sequence it sent the track over WS, as the WS server reads it. */
function toWsLegCopy(msgId: string, seq: number, carrierPriorSeq: number, supersedenceKey?: string): ALMessage {
    const message = createInboundTestMessage({ msgId, seq, supersedenceKey });
    return {
        ...message,
        ordering: { ...message.ordering!, priorSeqByRecipient: {}, originPriorSeqByRecipient: {}, carrierPriorSeq }
    };
}

function toLatestWins(msgId: string, seq: number): ALMessage {
    return createInboundTestMessage({ msgId, seq, supersedenceKey: SUPERSEDENCE_KEY });
}

async function admit(fixture: InboundTestRuntime, msg: ALMessage): Promise<void> {
    expect((await fixture.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE)).right?.kind).toBe('admitted');
}

/** The observation the stored slot at `seq` records, `undefined` when no slot is stored there. */
async function readStoredSlot(fixture: InboundTestRuntime, seq: number) {
    const read = await fixture.stores.admissionStore.readBufferedRelease({ trackKey: TRACK_KEY, seq, nowMs: Date.now() });
    return read?.snapshot.plan.orderingRuntime;
}
