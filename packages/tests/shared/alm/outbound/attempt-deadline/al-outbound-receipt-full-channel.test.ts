import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundMessageRuntime,
    ALOutboundPreparedSendResult,
    ALOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import {
    createOutboundMessage,
    enqueueOutboundOrThrow
} from '../../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../../outbound-test-payload.ts';
import {
    advanceOutboundClockTo,
    createOutboundTimelineRuntime,
    createReopenableOutboundTestStores,
    readPendingOutboundWorkPayloads,
    reloadOutboundTimelinePage,
    toOutboundTerminalFacts,
    toOutboundTimelineReceiptTracking,
    toOutboundTimelineRepairPlan,
    type OutboundTimelineSender,
    type OutboundTimelineStoreKind,
    type ReopenableOutboundTestStores
} from '../outbound-timeline-test-fixture.ts';

import { toTestALAckPayload } from '../../../../al-control-test-payloads.ts';

const START_MS = Date.UTC(2026, 11, 28, 12);
const NAMESPACE = 'outbound-receipt-full-channel';
const STORES: readonly OutboundTimelineStoreKind[] = ['memory', 'indexeddb'];
const PEER_IDS = ['peer-1', 'peer-2'];
const RECEIPT_TRACKING = toOutboundTimelineReceiptTracking(PEER_IDS);

/** One message to two players over channels of their own; a copy for a player whose channel is full is `not-ready`. */
interface TwoChannelFixture {
    runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    stores: ALOutboundRuntimeStores<OutboundTestPayload>;
    settlements: ALDeliverySettlement[];
    readonly reopenable: ReopenableOutboundTestStores;
    readonly message: ALMessage;
    readonly transport: TwoChannelTransport;
}

/** Each copy a channel took, with its player and when, after the start. */
interface TwoChannelTransport {
    readonly frames: (readonly [string, number])[];
    fullPeerIds: readonly string[];
    closedPeerIds: readonly string[];
    /** The next hops each player is reached through now; a player's own channel where it names none. */
    hopsByPlayer: Readonly<Record<string, readonly string[]>>;
}

describe('a receipted send while one player\'s channel is full', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(START_MS);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it.each(STORES)(
        'on %s, is not given up while the copy waits, and leaves once as the channel takes it, long after the other player confirmed',
        async (store) => {
            const fixture = await createTwoChannelFixture(store, ['peer-2']);
            await advanceTo(fixture, 100);
            await confirm(fixture, 'peer-1');
            await advanceTo(fixture, 20_000);
            expect(framesTo(fixture, 'peer-1')).toHaveLength(1);
            expect(framesTo(fixture, 'peer-2')).toEqual([]);
            expect(terminalFactsOf(fixture)).toEqual([]);
            expect(await readAttempts(fixture)).toBe(0);
            expect(await readQueuedPeerIds(fixture)).toEqual(['peer-2']);

            fixture.transport.fullPeerIds = [];
            await advanceTo(fixture, 20_100);
            expect(framesTo(fixture, 'peer-2')).toHaveLength(1);
            await confirm(fixture, 'peer-2');
            await advanceTo(fixture, 60_000);
            expect(framesTo(fixture, 'peer-2')).toHaveLength(1);
            expect(terminalFactsOf(fixture)).toEqual([['acknowledgement', 'complete']]);
        }
    );

    it.each(STORES)(
        'on %s, a player that does not answer is retried on its budget, and its spent budget does not end the message for the one whose copy waits',
        async (store) => {
            const fixture = await createTwoChannelFixture(store, ['peer-2']);
            await advanceTo(fixture, 15_000);
            expect(framesTo(fixture, 'peer-1')).toHaveLength(4);
            expect(await readAttempts(fixture)).toBe(3);
            expect(await readQueuedPeerIds(fixture)).toEqual(['peer-2']);
            expect(terminalFactsOf(fixture)).toEqual([]);

            fixture.transport.fullPeerIds = [];
            await advanceTo(fixture, 30_000);
            expect(framesTo(fixture, 'peer-1')).toHaveLength(4);
            expect(framesTo(fixture, 'peer-2')).toHaveLength(1);
            expect(terminalFactsOf(fixture)).toEqual([['receipt-exhausted', 'budget']]);
        }
    );

    it.each(STORES)(
        'on %s, a retry that waits for a full channel is not charged, and no second retry is queued behind it',
        async (store) => {
            const fixture = await createTwoChannelFixture(store, []);
            await advanceTo(fixture, 100);
            await confirm(fixture, 'peer-1');
            fixture.transport.fullPeerIds = ['peer-2'];
            await advanceTo(fixture, 20_000);
            expect(framesTo(fixture, 'peer-2')).toHaveLength(1);
            expect(await readAttempts(fixture)).toBe(1);
            expect(await readQueuedPeerIds(fixture)).toEqual(['peer-2']);
            expect(terminalFactsOf(fixture)).toEqual([]);
        }
    );

    it.each(STORES)(
        'on %s, the wait for a player\'s answer runs from when its copy left, not from the message\'s last deadline',
        async (store) => {
            const fixture = await createTwoChannelFixture(store, ['peer-2']);
            await advanceTo(fixture, 100);
            await confirm(fixture, 'peer-1');
            await advanceTo(fixture, 3_700);
            fixture.transport.fullPeerIds = [];
            await advanceTo(fixture, 3_900);
            const [[, leftAtMs]] = framesTo(fixture, 'peer-2');
            await advanceTo(fixture, leftAtMs! + 1_900);
            expect(framesTo(fixture, 'peer-2')).toHaveLength(1);
            await advanceTo(fixture, leftAtMs! + 2_200);
            expect(framesTo(fixture, 'peer-2')).toHaveLength(2);
        }
    );

    it.each(STORES)(
        'on %s, a channel that stays full keeps nothing past the message\'s deadline, across a reload',
        async (store) => {
            const fixture = await createTwoChannelFixture(store, ['peer-2']);
            await advanceTo(fixture, 100);
            await confirm(fixture, 'peer-1');
            await advanceTo(fixture, 9_000);
            await reloadOutboundTimelinePage(fixture, toSender(fixture.transport));
            await advanceTo(fixture, 59_000);
            expect(await readQueuedPeerIds(fixture)).toEqual(['peer-2']);
            await advanceTo(fixture, 61_000);
            fixture.transport.fullPeerIds = [];
            await advanceTo(fixture, 70_000);
            expect(framesTo(fixture, 'peer-2')).toEqual([]);
            expect(await readQueuedPeerIds(fixture)).toEqual([]);
            expect(terminalFactsOf(fixture)).toEqual([]);
        }
    );

    it.each(STORES)(
        'on %s, a copy whose channel closed keeps nothing waiting: the player is retried and charged as before',
        async (store) => {
            const fixture = await createTwoChannelFixture(store, ['peer-2']);
            await advanceTo(fixture, 100);
            await confirm(fixture, 'peer-1');
            await advanceTo(fixture, 5_000);
            expect(await readAttempts(fixture)).toBe(0);
            fixture.transport.closedPeerIds = ['peer-2'];
            await advanceTo(fixture, 15_000);
            expect(terminalFactsOf(fixture)).toEqual([['receipt-exhausted', 'budget']]);
        }
    );

    it.each(STORES)(
        'on %s, a second player whose channel is closed charges nothing while no copy at all has left',
        async (store) => {
            const fixture = await createTwoChannelFixture(store, PEER_IDS);
            fixture.transport.closedPeerIds = ['peer-2'];
            await advanceTo(fixture, 9_000);
            expect(framesTo(fixture, 'peer-1')).toEqual([]);
            expect(await readAttempts(fixture)).toBe(0);
            fixture.transport.fullPeerIds = ['peer-2'];
            await advanceTo(fixture, 9_100);
            expect(framesTo(fixture, 'peer-1')).toHaveLength(1);
            await advanceTo(fixture, 13_500);
            expect(framesTo(fixture, 'peer-1').length).toBeGreaterThan(1);
        }
    );

    it.each(STORES)(
        'on %s, a copy at a full hop does not hold back the retry over a hop the player is now reached through too',
        async (store) => {
            const fixture = await createTwoChannelFixture(store, ['peer-2']);
            await advanceTo(fixture, 100);
            await confirm(fixture, 'peer-1');
            await advanceTo(fixture, 5_000);
            fixture.transport.hopsByPlayer = { 'peer-2': ['peer-2', 'relay'] };
            await advanceTo(fixture, 7_100);
            expect(framesTo(fixture, 'relay')).toHaveLength(1);
            expect(await readQueuedPeerIds(fixture)).toEqual(['peer-2']);
        }
    );

    it.each(STORES)(
        'on %s, a retry for one player sends nothing to another whose copy left a moment ago',
        async (store) => {
            const fixture = await createTwoChannelFixture(store, ['peer-2']);
            await advanceTo(fixture, 3_850);
            fixture.transport.fullPeerIds = [];
            await advanceTo(fixture, 4_500);
            expect(framesTo(fixture, 'peer-1').map(([, atMs]) => atMs)).toHaveLength(3);
            expect(framesTo(fixture, 'peer-2')).toHaveLength(1);
        }
    );
});

async function createTwoChannelFixture(
    store: OutboundTimelineStoreKind,
    fullPeerIds: readonly string[]
): Promise<TwoChannelFixture> {
    const reopenable = createReopenableOutboundTestStores(store, NAMESPACE);
    const transport: TwoChannelTransport = { frames: [], fullPeerIds, closedPeerIds: [], hopsByPlayer: {} };
    const settlements: ALDeliverySettlement[] = [];
    const fixture: TwoChannelFixture = {
        runtime: createOutboundTimelineRuntime(reopenable.stores, settlements, toSender(transport)),
        stores: reopenable.stores,
        settlements,
        reopenable,
        message: createOutboundMessage('to-two-players', { ttlMs: 60_000 }),
        transport
    };
    await enqueueOutboundOrThrow(fixture.runtime, fixture.message);
    return fixture;
}

/** Plans one copy for each player still owed, and says whom each copy serves, as the RTC planner does. */
function toSender(transport: TwoChannelTransport): OutboundTimelineSender {
    return {
        planOutgoingMessage: (msg) => ({
            ...toCopies(transport, msg, 'first-send', PEER_IDS),
            ackTracking: RECEIPT_TRACKING,
            repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 4 }
        }),
        planRepairMessage: async (msg, request) => ({
            ...toOutboundTimelineRepairPlan({ msg, request, tracking: RECEIPT_TRACKING, copy: {} }),
            ...toCopies(transport, msg, 'receipt-retry', PEER_IDS.filter((peerId) => !request.confirmedPeerIds.includes(peerId)))
        }),
        hopChannels: {
            toHopPeerId: ({ toPeerId }) => toPeerId,
            isChannelOpen: (peerId) => !transport.closedPeerIds.includes(peerId)
        },
        sendPreparedMessage: async (prepared): Promise<ALOutboundPreparedSendResult> => {
            if (transport.fullPeerIds.includes(prepared.toPeerId!)) {
                return { status: 'not-ready', submissionAttempted: false, retryAfterMs: 50 };
            }
            transport.frames.push([prepared.toPeerId!, Date.now() - START_MS]);
            return { status: 'sent', submissionAttempted: true };
        }
    };
}

function toCopies(
    { hopsByPlayer }: TwoChannelTransport,
    msg: ALMessage,
    cause: string,
    peerIds: readonly string[]
): ALOutboundDispatchPlan<OutboundTestPayload> {
    const hops = peerIds.flatMap((peerId) => (hopsByPlayer[peerId] ?? [peerId]).map((toPeerId) => ({ toPeerId, peerId })));
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: hops.map(({ toPeerId }) => ({ kind: 'send', msgId: msg.id.msgId, cause, toPeerId })),
        servedRecipientPeerIds: hops.map(({ peerId }) => [peerId])
    };
}

async function confirm(fixture: TwoChannelFixture, peerId: string): Promise<void> {
    const { senderId, msgId } = fixture.message.id;
    const ack = newALAckControlMessage(
        { v: 4, msgId: `ack-${peerId}`, ts: Date.now(), senderId: peerId, traceId: fixture.message.id.traceId },
        toTestALAckPayload({ ackedMsgId: msgId, fromPeerId: peerId, toPeerId: senderId })
    );
    expect(await fixture.runtime.acceptControlMessage(ack, 'peer')).toEqual({ kind: 'committed' });
}

async function advanceTo(fixture: TwoChannelFixture, ms: number): Promise<void> {
    await advanceOutboundClockTo(fixture, START_MS + ms);
}

function framesTo(fixture: TwoChannelFixture, peerId: string): readonly (readonly [string, number])[] {
    return fixture.transport.frames.filter(([toPeerId]) => toPeerId === peerId);
}

function terminalFactsOf(fixture: TwoChannelFixture): readonly (readonly [string, string])[] {
    return toOutboundTerminalFacts(fixture.settlements, fixture.message.id.msgId);
}

async function readAttempts(fixture: TwoChannelFixture): Promise<number | undefined> {
    const { senderId, msgId } = fixture.message.id;
    return (await fixture.stores.admissionStore.readReceiptState({ originPeerId: senderId, msgId }))?.attempts;
}

/** The players a copy still waits for, one entry for each copy. */
async function readQueuedPeerIds(fixture: TwoChannelFixture): Promise<readonly string[]> {
    return (await readPendingOutboundWorkPayloads(fixture.stores, fixture.message.id.msgId))
        .flatMap((payload) => payload.kind === 'send-prepared' ? [payload.prepared.toPeerId!] : []);
}
