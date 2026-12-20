import '../../../setup-browser-indexeddb.ts';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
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

function createRuntime(
    carrier: ALDeliveryCarrier,
    storage: InboundTestStorage,
    orderingObserver: ALOrderingObserver = 'addressed',
    canDispatchMessage?: (msg: ALMessage) => boolean,
    onOrderingSkip?: (skip: ALInboundOrderingSkip) => void
): SupersededHoldRuntime {
    const name = `inbound-superseded-held-${carrier}-${storage}`;
    const resyncs: ALInboundResyncRequired[] = [];
    const fixture = createInboundTestRuntime({
        carrier,
        orderingObserver,
        canDispatchMessage,
        onOrderingSkip,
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
        completedThrough: (await fixture.stores.admissionStore.readOrderedDelivery(TRACK_KEY, Number.MAX_SAFE_INTEGER, 'every-track'))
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
    // A regression case for an in-order slot; the released case below is the one only the delivery-row filter keeps.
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

/**
 * Comparison case 111: the copy that closes the gap releases the held message of the key, and the newer message of the
 * key arrives in order before that release is dispatched. The release's plan drops the held message as superseded; a
 * session tells its app it skipped it, and the WS server, which tells no app, delivers the rest.
 */
describe('a released held message a newer in-order message of its key supersedes before its delivery', () => {
    it.each(
        [
            { observer: 'addressed', told: [{ fromSeq: 3, throughSeq: 3, reason: 'held-message-replaced' }] },
            { observer: 'every-track', told: [] }
        ] satisfies readonly { observer: ALOrderingObserver; told: readonly Pick<ALInboundOrderingSkip, 'fromSeq' | 'throughSeq' | 'reason'>[]; }[]
    )('delivers 1, 2 and 4, and the $observer observer tells $told.length skips', async ({ observer, told }) => {
        const skips: Pick<ALInboundOrderingSkip, 'fromSeq' | 'throughSeq' | 'reason'>[] = [];
        const runtime = createRuntime('ws', 'memory', observer, undefined, (skip) => {
            skips.push({ fromSeq: skip.fromSeq, throughSeq: skip.throughSeq, reason: skip.reason });
        });
        const toCopy = COPY_BY_OBSERVER[observer];
        await runtime.admit(toCopy('first', 1, 0));
        await runInboundWorkDueNow(runtime.fixture);
        await runtime.admit(toCopy('replaced', 3, 2, SUPERSEDENCE_KEY));
        await runInboundWorkDueNow(runtime.fixture);
        expect((await readOutcome(runtime)).delivered).toEqual(['first']);

        await runtime.admit(toCopy('second', 2, 1));
        await runtime.admit(toCopy('replacing', 4, 3, SUPERSEDENCE_KEY));
        await runInboundWorkDueNow(runtime.fixture);

        expect(await readOutcome(runtime)).toEqual({
            delivered: ['first', 'second', 'replacing'],
            completedThrough: 4,
            unfinishedRows: [],
            controlRows: 0,
            resyncs: 0
        });
        expect(skips).toEqual(told);
    });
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

/** The copy as its observer reads its prior: the record's prior at a session, the carrier prior at the WS server. */
const COPY_BY_OBSERVER: Readonly<Record<ALOrderingObserver, typeof toRecordedCopy>> = {
    addressed: toRecordedCopy,
    'every-track': toWsLegCopy
};

type RecordedArrival = readonly [msgId: string, seq: number, priorSeq: number, supersedenceKey?: string];

/** The arrivals whose buffered slot the track still stores. */
async function readStoredMsgIds(runtime: SupersededHoldRuntime, arrivals: readonly RecordedArrival[]): Promise<string[]> {
    const stored: string[] = [];
    for (const [msgId, seq] of arrivals) {
        const slot = await runtime.fixture.stores.admissionStore.readBufferedRelease({ trackKey: TRACK_KEY, seq, nowMs: Date.now() });
        if (slot !== undefined) {
            stored.push(msgId);
        }
    }
    return stored;
}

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
                observer: 'addressed',
                arrivals: [['first', 1, 0], ['replaced', 5, 3, 'feed'], ['replacing', 7, 5, 'feed'], ['third', 3, 1]],
                delivered: ['first', 'third', 'replacing'],
                lastContiguousSeq: 7,
                letGo: []
            },
            {
                name: 'a message of no key waited on the replaced one',
                observer: 'addressed',
                arrivals: [['first', 1, 0], ['replaced', 5, 3, 'feed'], ['sixth', 6, 5], ['replacing', 8, 6, 'feed'], ['third', 3, 1]],
                delivered: ['first', 'third', 'sixth', 'replacing'],
                lastContiguousSeq: 8,
                letGo: []
            },
            {
                name: 'the replaced message waited on the gap-closing copy',
                observer: 'addressed',
                arrivals: [['first', 1, 0], ['replaced', 4, 2, 'feed'], ['replacing', 6, 4, 'feed'], ['second', 2, 1]],
                delivered: ['first', 'second', 'replacing'],
                lastContiguousSeq: 6,
                letGo: []
            },
            // Two WS-leg copies, 4 and 5, name one carrier prior.
            // The gap-closing copy carries the position through 4 and onto the deleted 5 by the next-sequence rule, so
            // the newer message is released at the prior its record names, not the one its rewrite set.
            {
                name: 'a stored copy below the deleted sequence carries the position onto it, at the WS server',
                observer: 'every-track',
                arrivals: [['first', 1, 0], ['replaced', 5, 3, 'feed'], ['fourth', 4, 3], ['replacing', 7, 5, 'feed'], ['third', 3, 1]],
                delivered: ['first', 'third', 'fourth', 'replacing'],
                lastContiguousSeq: 7,
                letGo: []
            },
            {
                name: 'that stored copy arrives after the newer message, at the WS server',
                observer: 'every-track',
                arrivals: [['first', 1, 0], ['replaced', 5, 3, 'feed'], ['replacing', 7, 5, 'feed'], ['fourth', 4, 3], ['third', 3, 1]],
                delivered: ['first', 'third', 'fourth', 'replacing'],
                lastContiguousSeq: 7,
                letGo: []
            },
            {
                name: 'the newer message waited on the replaced one, at the WS server',
                observer: 'every-track',
                arrivals: [['first', 1, 0], ['replaced', 5, 3, 'feed'], ['replacing', 7, 5, 'feed'], ['third', 3, 1]],
                delivered: ['first', 'third', 'replacing'],
                lastContiguousSeq: 7,
                letGo: []
            },
            // A chain of deleted slots whose lowest is the sequence just above the gap-closing copy: the next-sequence
            // rule carries the position onto that lowest one, which is neither the top deleted sequence the newest
            // message's record names nor the prior its rewrite set.
            {
                name: 'two deleted slots, the lower just above the gap-closing copy',
                observer: 'addressed',
                arrivals: [['first', 1, 0], ['third', 3, 2, 'feed'], ['fifth', 5, 3, 'feed'], ['sixth', 6, 5, 'feed'], ['second', 2, 1]],
                delivered: ['first', 'second', 'sixth'],
                lastContiguousSeq: 6,
                letGo: []
            },
            {
                name: 'two deleted slots, the lower just above the gap-closing copy, at the WS server',
                observer: 'every-track',
                arrivals: [['first', 1, 0], ['fourth', 4, 3, 'feed'], ['sixth', 6, 4, 'feed'], ['eighth', 8, 6, 'feed'], ['third', 3, 1]],
                delivered: ['first', 'third', 'eighth'],
                lastContiguousSeq: 8,
                letGo: []
            },
            {
                name: 'the older deleted message arrived after the newer deleted one, a stored copy just below it',
                observer: 'addressed',
                arrivals: [
                    ['first', 1, 0],
                    ['tenth', 10, 7, 'feed'],
                    ['seventh', 7, 6, 'feed'],
                    ['eleventh', 11, 10, 'feed'],
                    ['sixth', 6, 5],
                    ['fifth', 5, 1]
                ],
                delivered: ['first', 'fifth', 'sixth', 'eleventh'],
                lastContiguousSeq: 11,
                letGo: []
            },
            {
                name: 'a message of no key waited on the upper deleted slot',
                observer: 'addressed',
                arrivals: [
                    ['first', 1, 0],
                    ['fourth', 4, 3, 'feed'],
                    ['sixth', 6, 4, 'feed'],
                    ['seventh', 7, 6],
                    ['ninth', 9, 7, 'feed'],
                    ['third', 3, 1]
                ],
                delivered: ['first', 'third', 'seventh', 'ninth'],
                lastContiguousSeq: 9,
                letGo: []
            },
            // Each of two commits deleted a slot the earlier rewrite already waited past: three deleted sequences.
            {
                name: 'three deleted slots two commits left, an in-order copy reaching the lowest, at the WS server',
                observer: 'every-track',
                arrivals: [
                    ['first', 1, 0],
                    ['seventh', 7, 6, 'feed'],
                    ['third', 3, 1, 'feed'],
                    ['tenth', 10, 9, 'feed'],
                    ['fifth', 5, 3, 'feed'],
                    ['ninth', 9, 7, 'feed'],
                    ['eleventh', 11, 10, 'feed'],
                    ['sixth', 6, 5, 'feed']
                ],
                delivered: ['first', 'third', 'fifth', 'sixth', 'eleventh'],
                lastContiguousSeq: 11,
                letGo: []
            },
            {
                name: 'a message of no key rewritten past two deleted slots, held copies above it, at the WS server',
                observer: 'every-track',
                arrivals: [
                    ['first', 1, 0, 'feed'],
                    ['eighth', 8, 7],
                    ['fourth', 4, 3, 'feed'],
                    ['second', 2, 1, 'feed'],
                    ['seventh', 7, 6],
                    ['sixth', 6, 4, 'feed'],
                    ['tenth', 10, 8, 'feed'],
                    ['third', 3, 2, 'feed']
                ],
                delivered: ['first', 'second', 'third', 'seventh', 'eighth', 'tenth'],
                lastContiguousSeq: 10,
                letGo: []
            },
            {
                name: 'one commit deletes two slots of the key, an omission then reaching the lower',
                observer: 'addressed',
                arrivals: [
                    ['first', 1, 0],
                    ['third', 3, 2],
                    ['tenth', 10, 9, 'feed'],
                    ['eighth', 8, 6, 'feed'],
                    ['sixth', 6, 5, 'feed'],
                    ['second', 2, 1, 'feed'],
                    ['ninth', 9, 8, 'feed'],
                    ['fifth', 5, 3, 'feed']
                ],
                delivered: ['first', 'second', 'third', 'fifth', 'ninth', 'tenth'],
                lastContiguousSeq: 10,
                letGo: []
            },
            // A record that contradicts itself: 6 names 1 for this receiver, yet 3 and 4 were sent to it. The release
            // of 6 steps over the held 3 and 4, which hold no delivery row, so 6 does not wait on them.
            {
                name: 'a slot released above held copies the track lets go of',
                observer: 'addressed',
                arrivals: [['first', 1, 0], ['third', 3, 2], ['fourth', 4, 3], ['sixth', 6, 1]],
                delivered: ['first', 'sixth'],
                lastContiguousSeq: 6,
                letGo: ['third', 'fourth']
            }
        ] satisfies readonly {
            name: string;
            observer: ALOrderingObserver;
            arrivals: readonly RecordedArrival[];
            delivered: string[];
            lastContiguousSeq: number;
            letGo: string[];
        }[]
    )(
        'moves the track past the deleted sequence when the gap closes: $name',
        async ({ observer, arrivals, delivered, lastContiguousSeq, letGo }) => {
            const runtime = createRuntime('ws', 'memory', observer);
            const toCopy = COPY_BY_OBSERVER[observer];
            for (const [msgId, seq, priorSeq, supersedenceKey] of arrivals) {
                await runtime.admit(toCopy(msgId, seq, priorSeq, supersedenceKey));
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
            expect(await readStoredMsgIds(runtime, arrivals)).toEqual(letGo);

            await runtime.admit(toCopy('next', lastContiguousSeq + 2, lastContiguousSeq));
            await runInboundWorkDueNow(runtime.fixture);
            expect((await readOutcome(runtime)).delivered).toEqual([...delivered, 'next']);
        }
    );
});

/** Longer than the delay a delivery handed back for an absent consumer waits before its next claim. */
const HANDED_BACK_DELIVERY_WAIT_MS = 10_000;

/**
 * A rewritten slot is released above a stored copy its rewrite did not wait on: the two name one prior, so the stored
 * copy is not the sequence just below the progress's next. The delivery of the rewritten slot must still follow the
 * stored copy's, also when that one is handed back and runs again later.
 */
describe('a rewritten slot released above a stored copy whose delivery is handed back once', () => {
    describe.each(['addressed', 'every-track'] as const)('observer %s', (observer) => {
        it.each(
            [
                {
                    name: 'the stored copy and the replaced message name one prior',
                    arrivals: [['first', 1, 0], ['replaced', 6, 3, 'feed'], ['fifth', 5, 3], ['replacing', 8, 6, 'feed'], ['third', 3, 1]],
                    handedBack: 'fifth',
                    delivered: ['first', 'third', 'fifth', 'replacing'],
                    completedThrough: 8
                },
                {
                    name: 'a chain of two replaced messages above the stored copy',
                    arrivals: [
                        ['first', 1, 0],
                        ['fifth', 5, 3],
                        ['sixth', 6, 3, 'feed'],
                        ['eighth', 8, 6, 'feed'],
                        ['tenth', 10, 8, 'feed'],
                        ['third', 3, 1]
                    ],
                    handedBack: 'fifth',
                    delivered: ['first', 'third', 'fifth', 'tenth'],
                    completedThrough: 10
                },
                {
                    name: 'the stored copy is the sequence just above the gap-closing copy',
                    arrivals: [['first', 1, 0], ['replaced', 5, 3, 'feed'], ['fourth', 4, 3], ['replacing', 7, 5, 'feed'], ['third', 3, 1]],
                    handedBack: 'fourth',
                    delivered: ['first', 'third', 'fourth', 'replacing'],
                    completedThrough: 7
                },
                {
                    name: 'no message is replaced and each copy names the one before it',
                    arrivals: [['first', 1, 0], ['fifth', 5, 3], ['seventh', 7, 5], ['third', 3, 1]],
                    handedBack: 'fifth',
                    delivered: ['first', 'third', 'fifth', 'seventh'],
                    completedThrough: 7
                }
            ] satisfies readonly {
                name: string;
                arrivals: readonly RecordedArrival[];
                handedBack: string;
                delivered: string[];
                completedThrough: number;
            }[]
        )('delivers the stored copy before the slot above it: $name', async ({ arrivals, handedBack, delivered, completedThrough }) => {
            vi.useFakeTimers({ toFake: ['Date'] });
            onTestFinished(() => {
                vi.useRealTimers();
            });
            let consumerPresent = false;
            const runtime = createRuntime('ws', 'memory', observer, (msg) => consumerPresent || msg.id.msgId !== handedBack);
            const toCopy = COPY_BY_OBSERVER[observer];
            for (const [msgId, seq, priorSeq, supersedenceKey] of arrivals) {
                await runtime.admit(toCopy(msgId, seq, priorSeq, supersedenceKey));
            }
            await runInboundWorkDueNow(runtime.fixture);
            expect((await readOutcome(runtime)).delivered).toEqual(delivered.slice(0, delivered.indexOf(handedBack)));

            consumerPresent = true;
            vi.setSystemTime(Date.now() + HANDED_BACK_DELIVERY_WAIT_MS);
            await runInboundWorkDueNow(runtime.fixture);

            expect(await readOutcome(runtime)).toEqual({
                delivered,
                completedThrough,
                unfinishedRows: [],
                controlRows: 0,
                resyncs: 0
            });
        });
    });
});
