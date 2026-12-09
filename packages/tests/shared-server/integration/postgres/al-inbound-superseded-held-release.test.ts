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
        await expect.poll(async () => (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER)).completedThrough).toBe(4);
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
        await expect.poll(async () => (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER)).completedThrough).toBe(7);
        expect(resyncs).toEqual([]);
    });
});

/** A copy whose record names, for this receiver, the sequence its sender sent it before this one. */
function toRecordedCopy(msgId: string, seq: number, priorSeq: number, supersedenceKey?: string): ALMessage {
    const message = createInboundTestMessage({ msgId, seq, supersedenceKey });
    return { ...message, ordering: { ...message.ordering!, priorSeqByRecipient: { [INBOUND_TEST_SELF_PEER_ID]: priorSeq } } };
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
