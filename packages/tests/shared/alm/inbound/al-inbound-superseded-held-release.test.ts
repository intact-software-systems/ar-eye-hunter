import '../../../setup-browser-indexeddb.ts';

import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    createInboundTestMessage,
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    readInboundTestWorkRows,
    runInboundWorkDueNow,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';

const SUPERSEDENCE_KEY = 'feed-latest';
const TRACK_KEY = toALOrderingTrackKey(createInboundTestMessage({ msgId: 'track', seq: 1 }))!;

const SOURCES: Readonly<Record<ALDeliveryCarrier, ALInboundMessageRuntime.Source>> = {
    ws: INBOUND_TEST_SOURCE,
    rtc: { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID }
};

interface SupersededHoldRuntime {
    readonly fixture: InboundTestRuntime;
    readonly resyncs: readonly ALInboundResyncRequired[];
    admit(msg: ALMessage): Promise<void>;
}

function createRuntime(carrier: ALDeliveryCarrier, storage: InboundTestStorage): SupersededHoldRuntime {
    const name = `inbound-superseded-held-${carrier}-${storage}`;
    const resyncs: ALInboundResyncRequired[] = [];
    const fixture = createInboundTestRuntime({
        carrier,
        stores: createInboundTestStores({ namespace: name, storage, observer: createPassThroughIndexedDbOperationObserver() }),
        effectWorkerId: name,
        onResyncRequired: (resync) => resyncs.push(resync)
    });
    return {
        fixture,
        resyncs,
        admit: async (msg) => {
            expect((await fixture.runtime.admitIncomingMessage(msg, SOURCES[carrier])).right?.kind).toBe('admitted');
        }
    };
}

function toLatestWins(msgId: string, seq: number): ALMessage {
    return createInboundTestMessage({ msgId, seq, supersedenceKey: SUPERSEDENCE_KEY });
}

/** What the receiver handed its application, where its track stands, and how each work row ended. */
async function readOutcome(runtime: SupersededHoldRuntime) {
    const { fixture } = runtime;
    const rows = await readInboundTestWorkRows(fixture.stores);
    return {
        delivered: fixture.deliveredMessages.map((msg) => msg.id.msgId),
        completedThrough: (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER))
            .completedThrough,
        unfinishedRows: rows.filter((row) => row.entry.status !== EntityStatus.COMPLETED)
            .map((row) => ({ kind: row.payload.kind, status: row.entry.status })),
        controlRows: rows.filter((row) => row.payload.kind === 'send-control').length,
        resyncs: runtime.resyncs.length
    };
}

const CASES = [
    { carrier: 'ws', storage: 'memory' },
    { carrier: 'rtc', storage: 'memory' },
    { carrier: 'ws', storage: 'indexeddb' },
    { carrier: 'rtc', storage: 'indexeddb' }
] as const;

/**
 * A newer message of a supersedence key that arrives while an older one of the key is held for a gap deletes the older
 * one's slot (R20 case 1). The track must step past the deleted sequence when the gap closes, so the newer message is
 * delivered in order and nothing asks the sender to resynchronize.
 */
describe('a held message a newer message of its supersedence key replaced', () => {
    it.each(CASES)('delivers the newer message once the gap below both closes ($carrier, $storage)', async ({ carrier, storage }) => {
        const runtime = createRuntime(carrier, storage);
        await runtime.admit(toLatestWins('replaced', 2));
        await runtime.admit(toLatestWins('replacing', 3));
        await runtime.admit(createInboundTestMessage({ msgId: 'first', seq: 1 }));

        await runInboundWorkDueNow(runtime.fixture);

        expect(await readOutcome(runtime)).toEqual({
            delivered: ['first', 'replacing'],
            completedThrough: 3,
            unfinishedRows: [],
            controlRows: 0,
            resyncs: 0
        });
    });

    // Each newer message replaces the one before it: the last slot waits past both deleted ones.
    it('delivers the newest of three held messages of the key once the gap closes', async () => {
        const runtime = createRuntime('ws', 'memory');
        await runtime.admit(toLatestWins('oldest', 2));
        await runtime.admit(toLatestWins('older', 3));
        await runtime.admit(toLatestWins('newest', 4));
        await runtime.admit(createInboundTestMessage({ msgId: 'first', seq: 1 }));

        await runInboundWorkDueNow(runtime.fixture);

        expect(await readOutcome(runtime)).toEqual({
            delivered: ['first', 'newest'],
            completedThrough: 4,
            unfinishedRows: [],
            controlRows: 0,
            resyncs: 0
        });
    });

    // A held message of no key sits between the replaced and the replacing one: it waited on the replaced one.
    it('delivers a held message of another key that waited on the replaced one, before the newer message', async () => {
        const runtime = createRuntime('ws', 'memory');
        await runtime.admit(toLatestWins('replaced', 2));
        await runtime.admit(createInboundTestMessage({ msgId: 'between', seq: 3 }));
        await runtime.admit(toLatestWins('replacing', 4));
        await runtime.admit(createInboundTestMessage({ msgId: 'first', seq: 1 }));

        await runInboundWorkDueNow(runtime.fixture);

        expect(await readOutcome(runtime)).toEqual({
            delivered: ['first', 'between', 'replacing'],
            completedThrough: 4,
            unfinishedRows: [],
            controlRows: 0,
            resyncs: 0
        });
    });

    // The newer message waits on what the replaced one waited on, a gap that is still open after the first copy.
    it('keeps the newer message for the gap the replaced one still waited on, and delivers it when that closes', async () => {
        const runtime = createRuntime('ws', 'memory');
        await runtime.admit(toLatestWins('replaced', 3));
        await runtime.admit(toLatestWins('replacing', 4));
        await runtime.admit(createInboundTestMessage({ msgId: 'first', seq: 1 }));
        await runInboundWorkDueNow(runtime.fixture);
        expect((await readOutcome(runtime)).delivered).toEqual(['first']);

        await runtime.admit(createInboundTestMessage({ msgId: 'second', seq: 2 }));
        await runInboundWorkDueNow(runtime.fixture);

        expect(await readOutcome(runtime)).toEqual({
            delivered: ['first', 'second', 'replacing'],
            completedThrough: 4,
            unfinishedRows: [],
            controlRows: 0,
            resyncs: 0
        });
    });

    // The two messages of the key are not adjacent and the copy between them arrives after the newer one: nothing that
    // waits on the older slot is known when the newer message is admitted, so it does not replace it.
    it.each(CASES)(
        'delivers both messages of the key when the copy between them arrives after the newer one ($carrier, $storage)',
        async ({ carrier, storage }) => {
            const runtime = createRuntime(carrier, storage);
            await runtime.admit(toLatestWins('older', 2));
            await runtime.admit(toLatestWins('newer', 4));
            await runtime.admit(createInboundTestMessage({ msgId: 'first', seq: 1 }));
            await runInboundWorkDueNow(runtime.fixture);
            expect((await readOutcome(runtime)).delivered).toEqual(['first', 'older']);

            await runtime.admit(createInboundTestMessage({ msgId: 'third', seq: 3 }));
            await runInboundWorkDueNow(runtime.fixture);

            expect(await readOutcome(runtime)).toEqual({
                delivered: ['first', 'older', 'third', 'newer'],
                completedThrough: 4,
                unfinishedRows: [],
                controlRows: 0,
                resyncs: 0
            });
        }
    );

    it('delivers both messages of the key when the copy between them arrives after the newer one, before the gap closes', async () => {
        const runtime = createRuntime('ws', 'memory');
        await runtime.admit(toLatestWins('older', 2));
        await runtime.admit(toLatestWins('newer', 4));
        await runtime.admit(createInboundTestMessage({ msgId: 'third', seq: 3 }));
        await runtime.admit(createInboundTestMessage({ msgId: 'first', seq: 1 }));

        await runInboundWorkDueNow(runtime.fixture);

        expect(await readOutcome(runtime)).toEqual({
            delivered: ['first', 'older', 'third', 'newer'],
            completedThrough: 4,
            unfinishedRows: [],
            controlRows: 0,
            resyncs: 0
        });
    });

    it('delivers both messages of the key when the copy between them arrives before a second gap closes', async () => {
        const runtime = createRuntime('ws', 'memory');
        await runtime.admit(toLatestWins('older', 3));
        await runtime.admit(toLatestWins('newer', 5));
        await runtime.admit(createInboundTestMessage({ msgId: 'fourth', seq: 4 }));
        await runtime.admit(createInboundTestMessage({ msgId: 'first', seq: 1 }));
        await runtime.admit(createInboundTestMessage({ msgId: 'second', seq: 2 }));

        await runInboundWorkDueNow(runtime.fixture);

        expect(await readOutcome(runtime)).toEqual({
            delivered: ['first', 'second', 'older', 'fourth', 'newer'],
            completedThrough: 5,
            unfinishedRows: [],
            controlRows: 0,
            resyncs: 0
        });
    });

    // One commit deletes two held slots of the key: the newer message waits past both, down to the first copy.
    it('delivers the newer message past two held slots of the key that one admission replaces', async () => {
        const runtime = createRuntime('ws', 'memory');
        await runtime.admit(toLatestWins('third', 3));
        await runtime.admit(toLatestWins('second', 2));
        await runtime.admit(toLatestWins('fourth', 4));
        await runtime.admit(createInboundTestMessage({ msgId: 'first', seq: 1 }));

        await runInboundWorkDueNow(runtime.fixture);

        expect(await readOutcome(runtime)).toEqual({
            delivered: ['first', 'fourth'],
            completedThrough: 4,
            unfinishedRows: [],
            controlRows: 0,
            resyncs: 0
        });
    });
});

/** A slot whose delivery row is already written is not held: a newer message of its key does not replace it. */
describe('a message of a supersedence key whose delivery row is already written', () => {
    it('delivers a message admitted in order that a held newer message of its key follows before it is dispatched', async () => {
        const runtime = createRuntime('ws', 'memory');
        await runtime.admit(createInboundTestMessage({ msgId: 'first', seq: 1 }));
        await runInboundWorkDueNow(runtime.fixture);
        await runtime.admit(toLatestWins('older', 2));
        await runtime.admit(toLatestWins('newer', 4));
        await runInboundWorkDueNow(runtime.fixture);
        expect((await readOutcome(runtime)).delivered).toEqual(['first', 'older']);

        await runtime.admit(createInboundTestMessage({ msgId: 'third', seq: 3 }));
        await runInboundWorkDueNow(runtime.fixture);

        expect(await readOutcome(runtime)).toEqual({
            delivered: ['first', 'older', 'third', 'newer'],
            completedThrough: 4,
            unfinishedRows: [],
            controlRows: 0,
            resyncs: 0
        });
    });

    it('delivers a released message that a held newer message of its key follows before the release runs', async () => {
        const runtime = createRuntime('ws', 'memory');
        await runtime.admit(toLatestWins('older', 2));
        await runtime.admit(createInboundTestMessage({ msgId: 'between', seq: 3 }));
        await runtime.admit(createInboundTestMessage({ msgId: 'first', seq: 1 }));
        await runtime.admit(toLatestWins('newer', 5));
        await runInboundWorkDueNow(runtime.fixture);
        expect((await readOutcome(runtime)).delivered).toEqual(['first', 'older', 'between']);

        await runtime.admit(createInboundTestMessage({ msgId: 'fourth', seq: 4 }));
        await runInboundWorkDueNow(runtime.fixture);

        expect(await readOutcome(runtime)).toEqual({
            delivered: ['first', 'older', 'between', 'fourth', 'newer'],
            completedThrough: 5,
            unfinishedRows: [],
            controlRows: 0,
            resyncs: 0
        });
    });
});

/** A copy whose record names, for this receiver, the sequence its sender sent it before this one. */
function toRecordedCopy(msgId: string, seq: number, priorSeq: number, supersedenceKey?: string): ALMessage {
    const message = createInboundTestMessage({ msgId, seq, supersedenceKey });
    return { ...message, ordering: { ...message.ordering!, priorSeqByRecipient: { [INBOUND_TEST_SELF_PEER_ID]: priorSeq } } };
}

type RecordedArrival = readonly [msgId: string, seq: number, priorSeq: number, supersedenceKey?: string];

/**
 * A track whose record skips sequences for this receiver: the replaced message waited on a prior below the sequence
 * just under it, so the copy that closes the gap reaches the deleted sequence only through the newer message's slot,
 * which was rewritten to wait on that prior.
 */
describe('a held message a newer message of its key replaced, on a track whose record skips sequences for this receiver', () => {
    it.each(
        [
            {
                name: 'the newer message waited on the replaced one',
                arrivals: [['first', 1, 0], ['replaced', 5, 3, 'feed'], ['replacing', 7, 5, 'feed'], ['third', 3, 1]],
                delivered: ['first', 'third', 'replacing'],
                lastContiguousSeq: 7
            },
            {
                name: 'a message of no key waited on the replaced one',
                arrivals: [['first', 1, 0], ['replaced', 5, 3, 'feed'], ['sixth', 6, 5], ['replacing', 8, 6, 'feed'], ['third', 3, 1]],
                delivered: ['first', 'third', 'sixth', 'replacing'],
                lastContiguousSeq: 8
            },
            {
                name: 'the replaced message waited on the gap-closing copy',
                arrivals: [['first', 1, 0], ['replaced', 4, 2, 'feed'], ['replacing', 6, 4, 'feed'], ['second', 2, 1]],
                delivered: ['first', 'second', 'replacing'],
                lastContiguousSeq: 6
            }
        ] satisfies readonly { name: string; arrivals: readonly RecordedArrival[]; delivered: string[]; lastContiguousSeq: number; }[]
    )(
        'moves the track past the deleted sequence when the gap closes: $name',
        async ({ arrivals, delivered, lastContiguousSeq }) => {
            const runtime = createRuntime('ws', 'memory');
            for (const [msgId, seq, priorSeq, supersedenceKey] of arrivals) {
                await runtime.admit(toRecordedCopy(msgId, seq, priorSeq, supersedenceKey));
            }

            expect((await runtime.fixture.stores.admissionStore.readOrderingSnapshot(TRACK_KEY, Date.now()))?.lastContiguousSeq)
                .toBe(lastContiguousSeq);

            await runInboundWorkDueNow(runtime.fixture);
            expect(await readOutcome(runtime)).toEqual({
                delivered,
                completedThrough: lastContiguousSeq,
                unfinishedRows: [],
                controlRows: 0,
                resyncs: 0
            });

            await runtime.admit(toRecordedCopy('next', lastContiguousSeq + 2, lastContiguousSeq));
            await runInboundWorkDueNow(runtime.fixture);
            expect((await readOutcome(runtime)).delivered).toEqual([...delivered, 'next']);
        }
    );
});
