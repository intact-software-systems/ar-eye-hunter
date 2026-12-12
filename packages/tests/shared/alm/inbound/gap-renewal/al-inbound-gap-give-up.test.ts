import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALPeerControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type CreateInboundTestRuntimeInput,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';

const START_MS = Date.UTC(2026, 11, 12, 12);
const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };
const STORAGES: readonly InboundTestStorage[] = ['memory', 'indexeddb'];
/** The renewal timers fall due at 1 s, 3 s and 7 s at the fixture's stretch of 1; the last ends the gap. */
const RENEWALS_MS: readonly number[] = [1_000, 3_000, 6_999];
const LAST_TIMER_MS = 7_000;

interface CopyInput {
    readonly ttlMs?: number;
    readonly ack?: 'none' | 'receiver';
}

let fixtureCount = 0;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START_MS);
});

afterEach(() => {
    vi.useRealTimers();
});

// Rule 1 of D1109: at a browser session a gap whose last renewal timer ends unanswered is given up at any position, not
// only on a track that delivered nothing: what is held is delivered in order and the skip is stated.
describe('a session whose ordered track has a gap its sender never fills', () => {
    it.each(STORAGES)('on %s, gives the gap up at its last timer, at 1, delivering 3 and 4, and asks no fourth time', async (storage) => {
        const fixture = createFixture(storage);
        for (const seq of [1, 3, 4]) {
            await admit(fixture, recordedMessage(seq));
        }
        await advanceThrough(fixture, RENEWALS_MS);
        expect(readDelivered(fixture)).toEqual([1]);

        await advanceTo(fixture, LAST_TIMER_MS);

        expect(readDelivered(fixture)).toEqual([1, 3, 4]);
        expect(readGapRequestNumbers(fixture)).toEqual([1, 1, 1, 2, 3]);
        expect(readSkips(fixture)).toEqual([{
            kind: 'ordering-skip',
            workerId: `gap-give-up-${fixtureCount}`,
            trackKey: toALOrderingTrackKey(recordedMessage(1)),
            fromSeq: 2,
            throughSeq: 2,
            reason: 'gave-up',
            carrier: 'ws'
        }]);

        await admit(fixture, recordedMessage(5));
        expect(readDelivered(fixture)).toEqual([1, 3, 4, 5]);
    });

    it('gives up every sequence its record owed it: at 1, the next copy names 3, handed over and lost, as its prior', async () => {
        const fixture = createFixture('memory');
        await admit(fixture, recordedMessage(1));
        await admit(fixture, skippingMessage(4, 3));
        await advanceThrough(fixture, [...RENEWALS_MS, LAST_TIMER_MS]);

        expect(readDelivered(fixture)).toEqual([1, 4]);
        expect(readSkips(fixture)).toMatchObject([{ fromSeq: 2, throughSeq: 3, reason: 'gave-up' }]);
    });

    it('gives up a higher gap once the lower one is given up, without asking for it again', async () => {
        const fixture = createFixture('memory');
        for (const seq of [2, 3, 5]) {
            await admit(fixture, recordedMessage(seq));
        }
        await advanceThrough(fixture, [...RENEWALS_MS, LAST_TIMER_MS]);
        await advanceTo(fixture, LAST_TIMER_MS + 1_000);

        expect(readDelivered(fixture)).toEqual([2, 3, 5]);
        expect(readSkips(fixture)).toMatchObject([
            { fromSeq: 1, throughSeq: 1, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'gave-up' }
        ]);
        expect(readGapRequestNumbers(fixture).filter((number) => number === 4)).toEqual([]);
    });

    it('bounds a stream that keeps arriving behind the gap: at 1, then 3 to 40 at two a second, 2 never comes', async () => {
        const fixture = createFixture('memory');
        await admit(fixture, recordedMessage(1));
        for (let seq = 3; seq <= 40; seq += 1) {
            await advanceTo(fixture, (seq - 3) * 500);
            await admit(fixture, recordedMessage(seq, { ttlMs: 30_000 }));
        }
        await advanceTo(fixture, 20_000);

        expect(readDelivered(fixture)).toEqual([1, ...Array.from({ length: 38 }, (_, index) => index + 3)]);
        expect(readResyncNackCount(fixture)).toBe(0);
    });

    it('delivers nothing past the gap before the delivery below it completed', async () => {
        let firstHeld = true;
        const fixture = createFixture('memory', { canDispatchMessage: (msg) => !firstHeld || msg.ordering?.seq !== 1 });
        await admit(fixture, recordedMessage(1));
        await admit(fixture, recordedMessage(3));
        await advanceThrough(fixture, [...RENEWALS_MS, LAST_TIMER_MS]);
        expect(readDelivered(fixture)).toEqual([]);

        firstHeld = false;
        await advanceTo(fixture, LAST_TIMER_MS + 5_000);

        expect(readDelivered(fixture)).toEqual([1, 3]);
    });

    // The price of the bound (requirement 4): a copy of the given-up message that arrives later, by another route,
    // is dropped as below the track's position, never delivered out of order, and refused as before this session's
    // entry, which ends its receipt upstream.
    it.each(STORAGES)('on %s, drops a copy of the given-up message that arrives after the give-up', async (storage) => {
        const fixture = createFixture(storage);
        for (const seq of [1, 3]) {
            await admit(fixture, recordedMessage(seq));
        }
        await advanceThrough(fixture, [...RENEWALS_MS, LAST_TIMER_MS]);

        await admit(fixture, recordedMessage(2));
        await admit(fixture, recordedMessage(4));

        expect(readDelivered(fixture)).toEqual([1, 3, 4]);
        expect(readNackReasons(fixture, '2')).toEqual(['before-entry']);
    });

    it('sends no receipt for the given-up message and confirms each copy it delivers past it', async () => {
        const fixture = createFixture('memory');
        await admit(fixture, recordedMessage(1, { ack: 'receiver' }));
        await admit(fixture, recordedMessage(3, { ack: 'receiver' }));
        expect(readAckStatuses(fixture)).toEqual([['1', 'delivered']]);

        await advanceThrough(fixture, [...RENEWALS_MS, LAST_TIMER_MS]);

        expect(readAckStatuses(fixture)).toEqual([['1', 'delivered'], ['3', 'delivered']]);
    });

    // A planned omission is not a skip: the record names the position as the prior, so 2 was never meant for this
    // session. The track moves on at once and states `omitted`, never a skip.
    it('states no skip for sequences its record says were never meant for it', async () => {
        const fixture = createFixture('memory');
        await admit(fixture, recordedMessage(1));
        await admit(fixture, skippingMessage(3, 1));
        await advanceThrough(fixture, [...RENEWALS_MS, LAST_TIMER_MS, 20_000]);

        expect(readDelivered(fixture)).toEqual([1, 3]);
        expect(readSkips(fixture)).toEqual([]);
        expect(fixture.diagnostics.filter((event) => event.kind === 'ordering-position')).toMatchObject([
            { status: 'entered', seq: 1 },
            { status: 'omitted', seq: 3 }
        ]);
    });
});

function createFixture(
    storage: InboundTestStorage,
    input: Pick<CreateInboundTestRuntimeInput, 'canDispatchMessage'> = {}
): InboundTestRuntime {
    fixtureCount += 1;
    return createInboundTestRuntime({
        carrier: 'ws',
        canDispatchMessage: input.canDispatchMessage,
        stores: createInboundTestStores({
            namespace: `gap-give-up-${fixtureCount}`,
            storage,
            observer: createPassThroughIndexedDbOperationObserver(),
            dbName: `gap-give-up-${fixtureCount}`
        }),
        random: () => 0,
        effectWorkerId: `gap-give-up-${fixtureCount}`
    });
}

async function admit(fixture: InboundTestRuntime, message: ALMessage): Promise<void> {
    await fixture.runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE);
    await runInboundWorkDueNow(fixture);
}

async function advanceTo(fixture: InboundTestRuntime, ms: number): Promise<void> {
    vi.setSystemTime(START_MS + ms);
    await runInboundWorkDueNow(fixture);
}

async function advanceThrough(fixture: InboundTestRuntime, instantsMs: readonly number[]): Promise<void> {
    for (const ms of instantsMs) {
        await advanceTo(fixture, ms);
    }
}

function readDelivered(fixture: InboundTestRuntime): readonly (number | undefined)[] {
    return fixture.deliveredMessages.map((message) => message.ordering?.seq);
}

function readSkips(fixture: InboundTestRuntime): readonly object[] {
    return fixture.diagnostics.filter((event) => event.kind === 'ordering-skip');
}

function readControls(fixture: InboundTestRuntime) {
    return fixture.controlSends.flat().flatMap((msg) => {
        const control = decodeALPeerControlMessage(msg).right;
        return control === undefined ? [] : [control];
    });
}

/** The number of each gap NACK this session sent, in send order. */
function readGapRequestNumbers(fixture: InboundTestRuntime): readonly (number | undefined)[] {
    return readControls(fixture).flatMap((control) => control.type === 'nack' && control.payload.reason === 'gap' ? [control.payload.gapRequestNumber] : []);
}

function readNackReasons(fixture: InboundTestRuntime, msgId: string): readonly string[] {
    return readControls(fixture).flatMap((control) => control.type === 'nack' && control.payload.msgId === msgId ? [control.payload.reason] : []);
}

function readResyncNackCount(fixture: InboundTestRuntime): number {
    return readControls(fixture).filter((control) => control.type === 'nack' && control.payload.reason === 'resync-required')
        .length;
}

/** Each receipt this session sent, as the message it confirms and its status. */
function readAckStatuses(fixture: InboundTestRuntime): readonly (readonly [string, string])[] {
    return readControls(fixture).flatMap((control) => control.type === 'ack' ? [[control.payload.ackedMsgId, control.payload.status] as const] : []);
}

/** The sender's room copy at `seq`, frozen to this session, at least once, as its authority recorded it. */
function recordedMessage(seq: number, input: CopyInput = {}): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: INBOUND_TEST_SENDER_PEER_ID,
        route: { topicId: 'chat', resourceId: String(seq), contextId: 'room' },
        groupRef: ROOM,
        typeId: 'chat.message.v1',
        resource: { text: String(seq) },
        options: { ack: input.ack ?? 'none', reliability: 'at-least-once', ttlMs: input.ttlMs ?? 60_000 }
    });
    const frozen = toALFrozenMulticastMessage(
        { ...message, id: { ...message.id, msgId: String(seq) } },
        { recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID], snapshotVersion: 1 }
    );
    return { ...frozen, ordering: { orderingKey: 'chat', seq, priorSeqByRecipient: {} } };
}

/** A copy whose record names `priorSeq` as the sequence its sender sent this session before it. */
function skippingMessage(seq: number, priorSeq: number): ALMessage {
    const message = recordedMessage(seq);
    return { ...message, ordering: { ...message.ordering!, priorSeqByRecipient: { [INBOUND_TEST_SELF_PEER_ID]: priorSeq } } };
}
