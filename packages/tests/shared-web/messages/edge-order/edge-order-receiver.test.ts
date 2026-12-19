import { describe, expect, it } from 'vitest';

import {
    EDGE_ORDER_RECEIVER_DEFAULT_LIMITS,
    type EdgeOrderReceiverLimits
} from '@shared-web/browser/messages/edge-order/edge-order-receiver-limits.ts';
import { EdgeOrderReceiver } from '@shared-web/browser/messages/edge-order/edge-order-receiver.ts';
import { EdgeOrderSender } from '@shared-web/browser/messages/edge-order/edge-order-sender.ts';
import type { EdgeOrderStamp } from '@shared-web/browser/messages/edge-order/edge-order-stamp.ts';
import {
    EDGE_ORDER_DEFAULT_STREAM_WAITS,
    type EdgeOrderStreamWaits
} from '@shared-web/browser/messages/edge-order/edge-order-stream-waits.ts';
import type { RallarMessageOrderGap } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { createManualTimers, type ManualTimers } from '../../../shared/resilience/manual-timers.ts';

const START_MS = 1_000;
/** A sender whose acknowledged sends are over at once: these tests are about the receiver. */
const NO_SETTLE_MS = 0;
const ROOM: GroupRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
/** The channel, sender and room of every arrival, unless a test names another. */
const ORIGIN = { topicId: 'room.moves', typeId: 'game.move', senderId: 'p', roomRef: ROOM };
const FAR_DEADLINE_MS = 31_000;

interface ReceiverFixture {
    readonly timers: ManualTimers;
    readonly receiver: EdgeOrderReceiver<string>;
    /** The waits every arrival states for its channel, unless a test names others. */
    readonly waits: EdgeOrderStreamWaits;
    readonly handedOver: string[];
    readonly handedOverAtMs: number[];
    /** The instant each hand-over was decided for, as the receiver states it. */
    readonly handedOverDecidedAtMs: number[];
    readonly gaps: RallarMessageOrderGap[];
    /** The instant each gap was decided for, as the receiver states it. */
    readonly gapsDecidedAtMs: number[];
    /** Run inside the hand-over port, so a test can act as an application that reacts in the same turn. */
    readonly handOverListeners: Array<(message: string) => void>;
    /** How far the receiver's clock runs ahead of its timers: a page busy with a long task fires a timer this late. */
    readonly timerLag: { ms: number; };
    /** How far each read of the receiver's clock moves it on: the clock does not stand still within a call. */
    readonly clockStepPerRead: { ms: number; };
    /** How many times each timer runs when it fires: a timer that fires twice must change nothing. */
    readonly timerRuns: { times: number; };
}

function createReceiverFixture(
    limits: Partial<EdgeOrderReceiverLimits> = {},
    waits: Partial<EdgeOrderStreamWaits> = {}
): ReceiverFixture {
    const timers = createManualTimers(START_MS);
    const handedOver: string[] = [];
    const handedOverAtMs: number[] = [];
    const gaps: RallarMessageOrderGap[] = [];
    const gapsDecidedAtMs: number[] = [];
    const handOverListeners: Array<(message: string) => void> = [];
    const handedOverDecidedAtMs: number[] = [];
    const timerLag = { ms: 0 };
    const clockStepPerRead = { ms: 0 };
    const timerRuns = { times: 1 };
    const schedule = (run: () => void | Promise<void>, delayMs: number): () => void =>
        timers.schedule(async () => {
            for (let time = 0; time < timerRuns.times; time += 1) {
                await run();
            }
        }, delayMs);
    const receiver = new EdgeOrderReceiver<string>({ ...EDGE_ORDER_RECEIVER_DEFAULT_LIMITS, ...limits }, {
        timers: {
            nowMs: () => {
                timerLag.ms += clockStepPerRead.ms;
                return timers.nowMs() + timerLag.ms;
            },
            schedule
        },
        handOver: (message, _origin, decidedAtMs) => {
            handedOver.push(message);
            handedOverAtMs.push(timers.nowMs());
            handedOverDecidedAtMs.push(decidedAtMs);
            for (const listener of handOverListeners) {
                listener(message);
            }
        },
        reportGap: (gap, decidedAtMs) => {
            gaps.push(gap);
            gapsDecidedAtMs.push(decidedAtMs);
        }
    });
    return {
        timers,
        receiver,
        waits: { ...EDGE_ORDER_DEFAULT_STREAM_WAITS, ...waits },
        handedOver,
        handedOverAtMs,
        handedOverDecidedAtMs,
        gaps,
        gapsDecidedAtMs,
        handOverListeners,
        timerLag,
        clockStepPerRead,
        timerRuns
    };
}

/** A stamp of stream A whose sender has nothing earlier open, unless the test states what is. */
function stamp(position: number, statement: Partial<Omit<EdgeOrderStamp, 'position'>> = {}): EdgeOrderStamp {
    return {
        stream: 'A',
        position,
        lowestOpenPosition: position,
        earlierCanArriveUntilMs: undefined,
        holes: [],
        ...statement
    };
}

/** The stamp a sender page gives its next send, which stays open until `expiresAtMs`. */
function stampNextSend(sender: EdgeOrderSender, retried: boolean, expiresAtMs = FAR_DEADLINE_MS): EdgeOrderStamp {
    const position = sender.openSend(retried, undefined);
    const edgeOrderStamp = sender.stampSend(position, START_MS, undefined);
    sender.observeSend(position, { expiresAtMs, getEnd: () => 'open' });
    return edgeOrderStamp;
}

/** A stamp whose sender still has the send at `lowestOpenPosition` open, retried until `untilMs`. */
function stampBehind(position: number, lowestOpenPosition: number, untilMs = FAR_DEADLINE_MS): EdgeOrderStamp {
    return stamp(position, { lowestOpenPosition, earlierCanArriveUntilMs: untilMs });
}

function accept(
    fixture: ReceiverFixture,
    edgeOrderStamp: EdgeOrderStamp,
    arrival: Partial<Omit<EdgeOrderReceiver.Arrival<string>, 'stamp'>> = {}
): EdgeOrderReceiver.Outcome {
    return fixture.receiver.accept({
        origin: ORIGIN,
        stamp: edgeOrderStamp,
        waits: fixture.waits,
        expiresAtMs: FAR_DEADLINE_MS,
        byteLength: 1,
        message: `m${edgeOrderStamp.position}`,
        ...arrival
    });
}

/**
 * At a stream cap of 2: stream A has handed over 1 and holds 3, waiting for 2 until 5 000; stream B has handed over
 * 1. With `heldMore`, A holds 4 as well and B holds its 3, waiting for 2 until 9 000.
 */
function startTwoStreamsAtCap(heldMore: boolean): ReceiverFixture {
    const fixture = createReceiverFixture({ maxStreams: 2 });
    accept(fixture, stamp(1, { stream: 'A' }), { message: 'a1' });
    accept(fixture, stampBehind(3, 2, 5_000), { message: 'a3' });
    if (heldMore) {
        accept(fixture, stampBehind(4, 2, 5_000), { message: 'a4' });
    }
    accept(fixture, stamp(1, { stream: 'B' }), { message: 'b1' });
    if (heldMore) {
        accept(fixture, stamp(3, { stream: 'B', lowestOpenPosition: 2, earlierCanArriveUntilMs: 9_000 }), {
            message: 'b3'
        });
    }
    return fixture;
}

/** Stream A has handed over 1; 2, 4 and 6 are lost; 3, 5 and 7 each end the wait just before their own deadlines. */
function startThreeLostMoves(): ReceiverFixture {
    const fixture = createReceiverFixture();
    accept(fixture, stamp(1));
    accept(fixture, stampBehind(3, 2, 90_000), { expiresAtMs: 4_000 });
    accept(fixture, stampBehind(5, 2, 90_000), { expiresAtMs: 6_000 });
    accept(fixture, stampBehind(7, 2, 90_000), { expiresAtMs: 8_000 });
    return fixture;
}

describe('EdgeOrderReceiver: order', () => {
    it('hands in-order arrivals over at once', () => {
        const fixture = createReceiverFixture();

        expect(accept(fixture, stamp(1))).toBe('handed-over');
        expect(accept(fixture, stampBehind(2, 1))).toBe('handed-over');

        expect(fixture.handedOver).toEqual(['m1', 'm2']);
        expect(fixture.receiver.getCounts().heldMessages).toBe(0);
        expect(fixture.timers.pendingCount()).toBe(0);
    });

    it('holds a message that is ahead and hands the pair over in send order when the earlier one arrives', () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));

        expect(accept(fixture, stampBehind(3, 2))).toBe('held');
        expect(fixture.handedOver).toEqual(['m1']);
        expect(fixture.receiver.getCounts().heldMessages).toBe(1);

        expect(accept(fixture, stampBehind(2, 2))).toBe('handed-over');
        expect(fixture.handedOver).toEqual(['m1', 'm2', 'm3']);
        expect(fixture.gaps).toEqual([]);
        // The wake armed for the hole is cancelled with it.
        expect(fixture.timers.pendingCount()).toBe(0);
    });

    it('keeps two senders that use the same stream id apart', () => {
        const fixture = createReceiverFixture();

        accept(fixture, stamp(1), { message: 'p1' });
        accept(fixture, stamp(1), { origin: { ...ORIGIN, senderId: 'q' }, message: 'q1' });

        expect(fixture.handedOver).toEqual(['p1', 'q1']);
        expect(fixture.receiver.getCounts().streams).toBe(2);
    });

    it.each<[string, GroupRef]>([
        ['another room', { ...ROOM, groupId: 'other-room' }],
        ['a room of the same id in another workspace', { ...ROOM, workspaceId: 'other-workspace' }]
    ])('keeps one stream id of one sender in %s apart, and names each stream\'s own room in its gaps', (_room, otherRoom) => {
        const fixture = createReceiverFixture();

        accept(fixture, stamp(1), { message: 'here1' });
        accept(fixture, stamp(1), { origin: { ...ORIGIN, roomRef: otherRoom }, message: 'there1' });
        accept(fixture, stamp(3), { origin: { ...ORIGIN, roomRef: otherRoom }, message: 'there3' });

        expect(fixture.handedOver).toEqual(['here1', 'there1', 'there3']);
        expect(fixture.receiver.getCounts().streams).toBe(2);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, roomRef: otherRoom, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'ended-at-sender' }
        ]);
    });

    it('treats a new stream from the same sender, as a reload makes one, as its own order beside the old one', () => {
        const fixture = createReceiverFixture();
        const beforeReload = new EdgeOrderSender('A', NO_SETTLE_MS);
        const afterReload = new EdgeOrderSender('B', NO_SETTLE_MS);

        accept(fixture, stampNextSend(beforeReload, true), { message: 'a1' });
        // Send 2 of the old stream is still on its way when the new page's first message arrives.
        const delayed = stampNextSend(beforeReload, true);
        accept(fixture, stampNextSend(beforeReload, true), { message: 'a3' });
        accept(fixture, stampNextSend(afterReload, true), { message: 'b1' });
        accept(fixture, delayed, { message: 'a2' });

        expect(fixture.handedOver).toEqual(['a1', 'b1', 'a2', 'a3']);
        expect(fixture.receiver.getCounts().streams).toBe(2);
        expect(fixture.gaps).toEqual([]);
    });
});

describe('EdgeOrderReceiver: the gap rule', () => {
    it('waits for a missing message until its sender says it can no longer arrive, then skips and reports', async () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        // Send 2 is lost for good. It was retried until 5 000, and message 3 says so.
        accept(fixture, stampBehind(3, 2, 5_000));

        await fixture.timers.advanceTo(4_999);
        expect(fixture.handedOver).toEqual(['m1']);

        await fixture.timers.advanceTo(5_000);
        expect(fixture.handedOver).toEqual(['m1', 'm3']);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'cannot-arrive' }
        ]);

        // A copy of 2 that arrives after all is dropped: handing it over now would break the order.
        expect(accept(fixture, stampBehind(2, 1, 4_000))).toBe('late');
        expect(fixture.handedOver).toEqual(['m1', 'm3']);
        expect(fixture.receiver.getCounts().lateMessages).toBe(1);
    });

    it('hands over what arrives and goes on waiting for the rest of the hole', async () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(4, 2, 5_000));

        await fixture.timers.advanceTo(2_000);
        accept(fixture, stampBehind(2, 2));
        expect(fixture.handedOver).toEqual(['m1', 'm2']);

        await fixture.timers.advanceTo(5_000);
        expect(fixture.handedOver).toEqual(['m1', 'm2', 'm4']);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 3, toPosition: 3, reason: 'cannot-arrive' }
        ]);
    });

    it('never waits for a send nothing retries: the newest is handed over and the late one is dropped', () => {
        const fixture = createReceiverFixture();
        const sender = new EdgeOrderSender('A', NO_SETTLE_MS);
        // Three sends in one turn: each later stamp says no receiver waits for the ones before it.
        const first = stampNextSend(sender, false, 3_000);
        const second = stampNextSend(sender, false, 3_000);
        const third = stampNextSend(sender, false, 3_000);

        accept(fixture, first);
        expect(accept(fixture, third)).toBe('handed-over');

        expect(fixture.handedOver).toEqual(['m1', 'm3']);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'ended-at-sender' }
        ]);
        expect(fixture.timers.pendingCount()).toBe(0);
        expect(accept(fixture, second)).toBe('late');
    });

    it('releases a held message before its own deadline, however long the missing one could still arrive', async () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(3, 2, 90_000), { expiresAtMs: 4_000 });

        await fixture.timers.advanceTo(3_000);
        expect(fixture.handedOver).toEqual(['m1']);

        await fixture.timers.advanceTo(4_000);
        expect(fixture.handedOver).toEqual(['m1', 'm3']);
        expect(fixture.handedOverAtMs[1]).toBeLessThan(4_000);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'held-message-deadline' }
        ]);
    });

    it('releases everything up to a held message whose deadline comes first, in order', async () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(3, 2, 90_000), { expiresAtMs: 60_000 });
        // Message 5 lives shorter than message 3 before it; it cannot be handed over ahead of 3.
        accept(fixture, stampBehind(5, 2, 90_000), { expiresAtMs: 4_000 });

        await fixture.timers.advanceTo(4_000);

        expect(fixture.handedOver).toEqual(['m1', 'm3', 'm5']);
        expect(fixture.handedOverAtMs[2]).toBeLessThan(4_000);
        expect(fixture.gaps.map((gap) => [gap.fromPosition, gap.toPosition, gap.reason])).toEqual([
            [2, 2, 'held-message-deadline'],
            [4, 4, 'held-message-deadline']
        ]);
    });

    it('holds no message longer than the cap its channel sets', async () => {
        const fixture = createReceiverFixture({}, { orderGapWaitMs: 300 });
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(3, 2));

        await fixture.timers.advanceTo(START_MS + 299);
        expect(fixture.handedOver).toEqual(['m1']);

        await fixture.timers.advanceTo(START_MS + 300);
        expect(fixture.handedOver).toEqual(['m1', 'm3']);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'channel-wait-cap' }
        ]);
    });

    it('lets each stream wait as its own channel says, and a stream follow the waits of its latest arrival', async () => {
        const fixture = createReceiverFixture();
        const capped = { ...fixture.waits, orderGapWaitMs: 300 };
        const otherChannel = { ...ORIGIN, typeId: 'game.chat' };
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(3, 2));
        accept(fixture, stamp(1), { origin: otherChannel, waits: capped, message: 'chat1' });
        accept(fixture, stampBehind(3, 2), { origin: otherChannel, waits: capped, message: 'chat3' });

        await fixture.timers.advanceTo(START_MS + 300);
        // Only the capped channel's stream gave its missing message up.
        expect(fixture.handedOver).toEqual(['m1', 'chat1', 'chat3']);

        // The uncapped stream's channel is declared again with a cap: its next arrival brings it.
        accept(fixture, stampBehind(4, 2), { waits: capped });
        expect(fixture.handedOver).toEqual(['m1', 'chat1', 'chat3', 'm3', 'm4']);
        expect(fixture.gaps.map((gap) => [gap.typeId, gap.fromPosition, gap.reason])).toEqual([
            ['game.chat', 2, 'channel-wait-cap'],
            ['game.move', 2, 'channel-wait-cap']
        ]);
    });

    it('closes a hole at once when a later message says the missing send has ended', () => {
        const fixture = createReceiverFixture();
        const sender = new EdgeOrderSender('A', NO_SETTLE_MS);
        let earlierSendsEnded = false;
        const stampOpenSend = (): EdgeOrderStamp => {
            const position = sender.openSend(true, undefined);
            const edgeOrderStamp = sender.stampSend(position, START_MS, undefined);
            sender.observeSend(position, {
                expiresAtMs: FAR_DEADLINE_MS,
                getEnd: () => earlierSendsEnded ? 'delivered' : 'open'
            });
            return edgeOrderStamp;
        };
        const first = stampOpenSend();
        stampOpenSend();
        const third = stampOpenSend();
        accept(fixture, first);
        expect(accept(fixture, third)).toBe('held');

        // Send 2 was cancelled; sends 1 and 3 were acknowledged. Send 4 is stamped with nothing earlier open.
        earlierSendsEnded = true;
        accept(fixture, stampOpenSend());

        expect(fixture.handedOver).toEqual(['m1', 'm3', 'm4']);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'ended-at-sender' }
        ]);
        expect(fixture.timers.pendingCount()).toBe(0);
    });

    it('closes only the part of a hole the sender says has ended and goes on waiting for the rest', () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(4, 2));

        // Message 5 says send 2 has ended and send 3 is still open.
        expect(accept(fixture, stampBehind(5, 3))).toBe('held');
        expect(fixture.handedOver).toEqual(['m1']);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'ended-at-sender' }
        ]);

        accept(fixture, stampBehind(3, 2));
        expect(fixture.handedOver).toEqual(['m1', 'm3', 'm4', 'm5']);
    });
});

describe('EdgeOrderReceiver: holes a stamp states', () => {
    /** A stamp whose sender still has send 1 open and states the holes above it. */
    const stampWithHoles = (position: number, holes: EdgeOrderStamp['holes']): EdgeOrderStamp =>
        stamp(position, { lowestOpenPosition: 1, earlierCanArriveUntilMs: FAR_DEADLINE_MS, holes });

    it('closes a hole between open sends at once when a later message states it', () => {
        const fixture = createReceiverFixture();
        accept(fixture, stampWithHoles(1, []));

        // Send 1 is still open at the sender, so the lowest open position says nothing of send 2: the hole does.
        expect(accept(fixture, stampWithHoles(3, [[2, 2]]))).toBe('handed-over');

        expect(fixture.handedOver).toEqual(['m1', 'm3']);
        expect(fixture.gaps).toEqual([{ ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'ended-at-sender' }]);
        expect(fixture.timers.pendingCount()).toBe(0);
    });

    it('goes on waiting for an open position between two holes', () => {
        const fixture = createReceiverFixture();
        accept(fixture, stampWithHoles(1, []));

        expect(accept(fixture, stampWithHoles(6, [[2, 2], [4, 5]]))).toBe('held');
        expect(fixture.handedOver).toEqual(['m1']);

        accept(fixture, stampWithHoles(3, [[2, 2]]));
        expect(fixture.handedOver).toEqual(['m1', 'm3', 'm6']);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'ended-at-sender' },
            { ...ORIGIN, stream: 'A', fromPosition: 4, toPosition: 5, reason: 'ended-at-sender' }
        ]);
    });

    it('closes a hole that the stamp of any message it holds states', () => {
        const fixture = createReceiverFixture();
        accept(fixture, stampWithHoles(1, []));
        // Message 4 was stamped while sends 2 and 3 were open; message 5 after both were refused.
        expect(accept(fixture, stampWithHoles(4, []))).toBe('held');

        expect(accept(fixture, stampWithHoles(5, [[2, 3]]))).toBe('handed-over');

        expect(fixture.handedOver).toEqual(['m1', 'm4', 'm5']);
        expect(fixture.gaps).toEqual([{ ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 3, reason: 'ended-at-sender' }]);
    });

    it('hands over a message it holds although a later stamp calls its position a hole', () => {
        const fixture = createReceiverFixture();
        accept(fixture, stampWithHoles(1, []));
        expect(accept(fixture, stampWithHoles(3, []))).toBe('held');

        // Send 3 was cancelled after a copy of it had arrived here: the copy is not given up.
        accept(fixture, stampWithHoles(4, [[2, 3]]));

        expect(fixture.handedOver).toEqual(['m1', 'm3', 'm4']);
        expect(fixture.gaps).toEqual([{ ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'ended-at-sender' }]);
    });

    it('drops the late copy of a position it passed as a hole', () => {
        const fixture = createReceiverFixture();
        accept(fixture, stampWithHoles(1, []));
        accept(fixture, stampWithHoles(3, [[2, 2]]));

        expect(accept(fixture, stampWithHoles(2, []))).toBe('late');
        expect(fixture.handedOver).toEqual(['m1', 'm3']);
    });
});

describe('EdgeOrderReceiver: deadlines and dropped holds', () => {
    it('drops an arrival that is already past its deadline and goes on with the next position', () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));

        expect(accept(fixture, stampBehind(2, 2), { expiresAtMs: START_MS })).toBe('expired');
        expect(accept(fixture, stampBehind(3, 3))).toBe('handed-over');

        expect(fixture.handedOver).toEqual(['m1', 'm3']);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'held-message-expired' }
        ]);
    });

    it('drops every held message on request, cancels their timers and keeps each stream where it stands', async () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(3, 2, 5_000));
        accept(fixture, stamp(2, { stream: 'B', lowestOpenPosition: 1, earlierCanArriveUntilMs: 5_000 }), {
            message: 'b2'
        });

        expect(fixture.receiver.dropHeldMessages()).toBe(2);

        expect(fixture.timers.pendingCount()).toBe(0);
        expect(fixture.receiver.getCounts()).toMatchObject({ streams: 2, heldMessages: 0, droppedMessages: 2 });
        await fixture.timers.advanceTo(6_000);
        expect(fixture.handedOver).toEqual(['m1']);
        // Stream A still stands at 2: a copy of 1 is late, and 2 is handed over when it comes.
        expect(accept(fixture, stamp(1))).toBe('late');
        expect(accept(fixture, stampBehind(2, 2))).toBe('handed-over');
        expect(fixture.gaps).toEqual([]);
    });

    it('settles every due wake on request, as on-time timers would have, so only what they left held is dropped', async () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(3, 2, 5_000));
        accept(fixture, stamp(1, { stream: 'B' }), { message: 'b1' });
        accept(fixture, stamp(3, { stream: 'B', lowestOpenPosition: 2, earlierCanArriveUntilMs: 20_000 }), {
            message: 'b3'
        });
        // At 5 500 stream A's wake for 5 000 is due and has not run; stream B's is not due.
        fixture.timerLag.ms = 1_000;
        await fixture.timers.advanceTo(4_500);

        fixture.receiver.settleDueWakes(5_500);

        expect(fixture.handedOver).toEqual(['m1', 'b1', 'm3']);
        expect(fixture.handedOverDecidedAtMs).toEqual([START_MS, START_MS, 5_000]);
        expect(fixture.gaps.map((gap) => [gap.stream, gap.fromPosition, gap.reason])).toEqual([['A', 2, 'cannot-arrive']]);
        expect(fixture.receiver.dropHeldMessages()).toBe(1);
        expect(fixture.timers.pendingCount()).toBe(0);
    });
});

describe('EdgeOrderReceiver: the entry rule', () => {
    it('starts at once at a first message whose sender says nothing earlier can still arrive', () => {
        const fixture = createReceiverFixture();

        expect(accept(fixture, stamp(57))).toBe('handed-over');
        // Earlier sends are open at the sender, but nothing retries them.
        expect(accept(fixture, stamp(40, { stream: 'B', lowestOpenPosition: 38 }))).toBe('handed-over');
        // Earlier sends were retried, but only until a moment that has passed.
        const expired = stamp(9, { stream: 'C', lowestOpenPosition: 4, earlierCanArriveUntilMs: START_MS });
        expect(accept(fixture, expired)).toBe('handed-over');

        expect(fixture.handedOver).toEqual(['m57', 'm40', 'm9']);
        expect(fixture.gaps).toEqual([]);
    });

    it('waits the entry window for earlier messages and hands them over first when they arrive', () => {
        const fixture = createReceiverFixture();

        // The stream's second message overtook its first.
        expect(accept(fixture, stampBehind(2, 1))).toBe('held');
        accept(fixture, stamp(1));

        expect(fixture.handedOver).toEqual(['m1', 'm2']);
        expect(fixture.timers.pendingCount()).toBe(0);
    });

    it('starts at the lowest message it holds when the entry window ends, with no gap report', async () => {
        const fixture = createReceiverFixture({}, { orderEntryWindowMs: 500 });
        accept(fixture, stampBehind(58, 40));
        accept(fixture, stampBehind(57, 40));
        expect(accept(fixture, stampBehind(57, 40), { message: 'm57-again' })).toBe('duplicate');

        await fixture.timers.advanceTo(START_MS + 499);
        expect(fixture.handedOver).toEqual([]);

        await fixture.timers.advanceTo(START_MS + 500);
        expect(fixture.handedOver).toEqual(['m57', 'm58']);
        expect(fixture.gaps).toEqual([]);

        // A message the receiver entered past is late, like any other below the stream's position.
        expect(accept(fixture, stampBehind(56, 40))).toBe('late');
        expect(fixture.receiver.getCounts().lateMessages).toBe(1);
    });

    it('starts before the entry window ends when a message it holds would pass its own deadline', async () => {
        const fixture = createReceiverFixture({}, { orderEntryWindowMs: 500 });
        accept(fixture, stampBehind(57, 40), { expiresAtMs: START_MS + 200 });

        await fixture.timers.advanceTo(START_MS + 200);

        expect(fixture.handedOver).toEqual(['m57']);
        expect(fixture.handedOverAtMs[0]).toBeLessThan(START_MS + 200);
        expect(fixture.gaps).toEqual([]);
    });

    it('ends the entry window early when a later message says everything before the lowest held has ended', () => {
        const fixture = createReceiverFixture();
        accept(fixture, stampBehind(57, 40));

        accept(fixture, stampBehind(58, 57));

        expect(fixture.handedOver).toEqual(['m57', 'm58']);
        expect(fixture.gaps).toEqual([]);
    });
});

describe('EdgeOrderReceiver: duplicates and bounds', () => {
    it('drops a duplicate of a held message, and treats a copy of one already handed over as late', () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(3, 2));

        expect(accept(fixture, stampBehind(3, 2), { message: 'm3-again' })).toBe('duplicate');
        expect(accept(fixture, stamp(1), { message: 'm1-again' })).toBe('late');

        expect(fixture.receiver.getCounts()).toEqual({
            streams: 1,
            heldMessages: 1,
            lateMessages: 1,
            duplicateMessages: 1,
            expiredMessages: 0,
            droppedMessages: 0,
            evictedStreams: 0
        });
        accept(fixture, stampBehind(2, 2));
        expect(fixture.handedOver).toEqual(['m1', 'm2', 'm3']);
    });

    it('skips forward with a report when a stream holds more messages than its cap', () => {
        const fixture = createReceiverFixture({ maxHeldMessagesPerStream: 4 });
        accept(fixture, stamp(1));
        for (const position of [3, 4, 5, 6]) {
            expect(accept(fixture, stampBehind(position, 2))).toBe('held');
        }

        // The fifth held message passes the cap.
        accept(fixture, stampBehind(7, 2));

        expect(fixture.handedOver).toEqual(['m1', 'm3', 'm4', 'm5', 'm6', 'm7']);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'held-message-cap' }
        ]);
        expect(fixture.receiver.getCounts().heldMessages).toBe(0);
    });

    it('skips forward only as far as the cap needs', () => {
        const fixture = createReceiverFixture({ maxHeldMessagesPerStream: 2 });
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(3, 2));
        accept(fixture, stampBehind(5, 2));

        accept(fixture, stampBehind(7, 2));

        // Message 3 leaves and the stream is back at its cap; the hole at 4 is still waited for.
        expect(fixture.handedOver).toEqual(['m1', 'm3']);
        expect(fixture.receiver.getCounts().heldMessages).toBe(2);
    });

    it('skips forward with a report when a stream holds more bytes than its cap', () => {
        const fixture = createReceiverFixture({ maxHeldBytesPerStream: 100 });
        accept(fixture, stamp(1), { byteLength: 60 });
        expect(accept(fixture, stampBehind(3, 2), { byteLength: 60 })).toBe('held');

        accept(fixture, stampBehind(4, 2), { byteLength: 60 });

        expect(fixture.handedOver).toEqual(['m1', 'm3', 'm4']);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'held-byte-cap' }
        ]);
    });

    it('forgets the idle stream it has heard from least recently when a new one passes the stream cap', async () => {
        const fixture = createReceiverFixture({ maxStreams: 2 });
        accept(fixture, stamp(1, { stream: 'A' }), { message: 'a1' });
        await fixture.timers.advanceTo(2_000);
        accept(fixture, stamp(1, { stream: 'B' }), { message: 'b1' });
        await fixture.timers.advanceTo(3_000);
        accept(fixture, stampBehind(2, 2), { message: 'a2' });

        accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1' });

        // Streams A and C are the two that are known: a copy of a message either handed over is late. So B went.
        expect(fixture.receiver.getCounts().streams).toBe(2);
        expect(accept(fixture, stamp(1, { stream: 'A' }), { message: 'a1-again' })).toBe('late');
        expect(accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1-again' })).toBe('late');
        expect(fixture.receiver.getCounts().streams).toBe(2);
    });

    it('keeps a stream that holds messages while a stream that holds nothing can be forgotten', () => {
        const fixture = createReceiverFixture({ maxStreams: 2 });
        // Stream A was heard from first, but it is waiting for its message 2.
        accept(fixture, stamp(1, { stream: 'A' }), { message: 'a1' });
        accept(fixture, stampBehind(3, 2), { message: 'a3' });
        accept(fixture, stamp(1, { stream: 'B' }), { message: 'b1' });

        accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1' });
        accept(fixture, stampBehind(2, 2), { message: 'a2' });

        expect(fixture.handedOver).toEqual(['a1', 'b1', 'c1', 'a2', 'a3']);
        expect(fixture.gaps).toEqual([]);
    });

    it('hands over, in order and with a report, what a stream holds when it must be forgotten', () => {
        const fixture = createReceiverFixture({ maxStreams: 2 });
        accept(fixture, stamp(1, { stream: 'A' }), { message: 'a1' });
        accept(fixture, stampBehind(3, 2), { message: 'a3' });
        accept(fixture, stamp(1, { stream: 'B' }), { message: 'b1' });
        accept(fixture, stamp(3, { stream: 'B', lowestOpenPosition: 2, earlierCanArriveUntilMs: 5_000 }), {
            message: 'b3'
        });

        // Every stream holds something, so the one heard from least recently goes.
        accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1' });

        expect(fixture.handedOver).toEqual(['a1', 'b1', 'a3', 'c1']);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'stream-cap' }
        ]);
        expect(fixture.receiver.getCounts()).toMatchObject({ streams: 2, heldMessages: 1 });
        // Only stream B's wake is left.
        expect(fixture.timers.pendingCount()).toBe(1);
    });

    it('keeps a new stream whole when the hand-over that makes room for it brings its next message', () => {
        const fixture = createReceiverFixture({ maxStreams: 2 });
        accept(fixture, stamp(1, { stream: 'A' }), { message: 'a1' });
        accept(fixture, stampBehind(3, 2), { message: 'a3' });
        accept(fixture, stamp(1, { stream: 'B' }), { message: 'b1' });
        accept(fixture, stamp(3, { stream: 'B', lowestOpenPosition: 2, earlierCanArriveUntilMs: 5_000 }), {
            message: 'b3'
        });
        // An application that, handed a3, causes stream C's second message to be accepted in the same turn:
        // before the call that carries C's first message has finished.
        fixture.handOverListeners.push((message) => {
            if (message === 'a3') {
                accept(fixture, stamp(2, { stream: 'C', lowestOpenPosition: 1, earlierCanArriveUntilMs: 5_000 }), {
                    message: 'c2'
                });
            }
        });

        accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1' });

        expect(fixture.handedOver).toEqual(['a1', 'b1', 'a3', 'c1', 'c2']);
        expect(fixture.receiver.getCounts()).toMatchObject({ streams: 2, heldMessages: 1 });
    });

    it('defaults to the figures hop order already uses, and a 500 ms entry window', () => {
        expect(EDGE_ORDER_RECEIVER_DEFAULT_LIMITS).toEqual({
            maxHeldMessagesPerStream: 256,
            maxHeldBytesPerStream: 1024 * 1024,
            maxStreams: 256,
            maxEvictedStreams: 256
        });
        expect(EDGE_ORDER_DEFAULT_STREAM_WAITS).toEqual({ orderEntryWindowMs: 500, orderGapWaitMs: undefined });
    });
});

describe('EdgeOrderReceiver: a stream it has not heard from for long', () => {
    it('is still followed: a missing message is waited for, and a late copy stays late', async () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1), { expiresAtMs: 5_000 });
        await fixture.timers.advanceTo(3_600_000);

        // The sender goes on after an hour. Its third message arrives first: this is a gap, not an entry.
        expect(accept(fixture, stampBehind(3, 2, 3_630_000), { expiresAtMs: 3_630_000 })).toBe('held');
        await fixture.timers.advanceTo(3_602_000);
        expect(accept(fixture, stampBehind(2, 2, 3_630_000), { expiresAtMs: 3_630_000 })).toBe('handed-over');

        expect(fixture.handedOver).toEqual(['m1', 'm2', 'm3']);
        expect(accept(fixture, stamp(1), { expiresAtMs: 3_630_000 })).toBe('late');
        expect(fixture.gaps).toEqual([]);
    });
});

describe('EdgeOrderReceiver: a stream the stream cap pushed out', () => {
    it('keeps its position, so a late copy stays late and its next message is handed over at once', () => {
        const fixture = createReceiverFixture({ maxStreams: 2 });
        accept(fixture, stamp(1, { stream: 'A' }), { message: 'a1' });
        accept(fixture, stamp(1, { stream: 'B' }), { message: 'b1' });
        accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1' });
        expect(fixture.receiver.getCounts()).toMatchObject({ streams: 2, evictedStreams: 1 });

        expect(accept(fixture, stamp(1, { stream: 'A' }), { message: 'a1-again' })).toBe('late');
        // Send 1 is still open at the sender: a stream entering here would wait its entry window for it.
        expect(accept(fixture, stamp(2, { stream: 'A', lowestOpenPosition: 1, earlierCanArriveUntilMs: FAR_DEADLINE_MS }), {
            message: 'a2'
        })).toBe('handed-over');

        expect(fixture.handedOver).toEqual(['a1', 'b1', 'c1', 'a2']);
    });

    it('keeps the position a stream reached when what it held was handed over to make room', () => {
        const fixture = createReceiverFixture({ maxStreams: 1 });
        accept(fixture, stamp(1, { stream: 'A' }), { message: 'a1' });
        accept(fixture, stampBehind(3, 2), { message: 'a3' });

        accept(fixture, stamp(1, { stream: 'B' }), { message: 'b1' });

        expect(fixture.handedOver).toEqual(['a1', 'a3', 'b1']);
        expect(accept(fixture, stampBehind(2, 2), { message: 'a2' })).toBe('late');
    });

    it('keeps the position a stream reached at the end of its own release when a hand-over in it pushes it out', async () => {
        const fixture = startTwoStreamsAtCap(true);
        // Handed a3, the application causes stream C's first message to be accepted, which pushes stream A out.
        fixture.handOverListeners.push((message) => {
            if (message === 'a3') {
                accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1' });
            }
        });

        await fixture.timers.advanceTo(5_000);

        // Pushed out, stream A hands over what it holds at once, before C's first message.
        expect(fixture.handedOver).toEqual(['a1', 'b1', 'a3', 'a4', 'c1']);
        expect(accept(fixture, stampBehind(4, 2, 5_000), { message: 'a4-again' })).toBe('late');
        expect(fixture.handedOver).toHaveLength(5);
    });

    it.each([0, 1_000])(
        'drains a stream its own release\'s hand-over pushes out before that listener goes on, with the wake %i ms late',
        async (lateByMs) => {
            const fixture = startTwoStreamsAtCap(true);
            // Handed a3, the application causes stream C's first message, which pushes A out, then a copy of A's 4.
            const copies: EdgeOrderReceiver.Outcome[] = [];
            fixture.handOverListeners.push((message) => {
                if (message === 'a3') {
                    accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1' });
                    copies.push(accept(fixture, stampBehind(4, 2, 5_000), { message: 'a4-copy' }));
                }
            });
            fixture.timerLag.ms = lateByMs;

            await fixture.timers.advanceTo(5_000);

            expect(copies).toEqual(['late']);
            expect(fixture.handedOver).toEqual(['a1', 'b1', 'a3', 'a4', 'c1']);
            // A took its record back for the copy and pushed C out, which held nothing: C alone is recorded.
            expect(fixture.receiver.getCounts()).toMatchObject({ streams: 2, evictedStreams: 1, heldMessages: 1 });
            expect(accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1-copy' })).toBe('late');
            expect(fixture.handedOver).toHaveLength(5);
        }
    );

    it('keeps at most as many records as its limit, the newest: an older stream enters as new when heard again', () => {
        const fixture = createReceiverFixture({ maxStreams: 1, maxEvictedStreams: 1 });
        accept(fixture, stamp(1, { stream: 'A' }), { message: 'a1' });
        accept(fixture, stamp(1, { stream: 'B' }), { message: 'b1' });
        accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1' });

        expect(fixture.receiver.getCounts().evictedStreams).toBe(1);
        expect(accept(fixture, stamp(1, { stream: 'B' }), { message: 'b1-again' })).toBe('late');
        // The stated limit: stream A's record was pushed out, so its late copy is handed over again.
        expect(accept(fixture, stamp(1, { stream: 'A' }), { message: 'a1-again' })).toBe('handed-over');
    });
});

/** The timer only wakes the receiver: a wake that runs late gives the application what an on-time one would, later. */
describe('EdgeOrderReceiver: a release wake that runs late', () => {
    /** The gap wait for missing 4 ends at 5 000; message 5 lives until 5 500. */
    const GAP_END_MS = 5_000;
    const MESSAGE_5_EXPIRES_AT_MS = 5_500;

    /** Stream A has handed over 1 to 3, waits for 4 until 5 000, and holds 5, and 6 when `heldBeyond`. */
    function startGapWait(heldBeyond: boolean): ReceiverFixture {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        accept(fixture, stamp(2));
        accept(fixture, stamp(3));
        accept(fixture, stampBehind(5, 4, GAP_END_MS), { expiresAtMs: MESSAGE_5_EXPIRES_AT_MS });
        if (heldBeyond) {
            accept(fixture, stampBehind(6, 4, GAP_END_MS));
        }
        return fixture;
    }

    async function runGapEnd(lateByMs: number, heldBeyond: boolean): Promise<ReceiverFixture> {
        const fixture = startGapWait(heldBeyond);
        // A page busy with long tasks runs the wake armed for 5 000 this much later.
        fixture.timerLag.ms = lateByMs;
        await fixture.timers.advanceTo(GAP_END_MS);
        return fixture;
    }

    function toOutcome(fixture: ReceiverFixture): Pick<ReceiverFixture, 'handedOver' | 'gaps'> {
        return { handedOver: fixture.handedOver, gaps: fixture.gaps };
    }

    /** Past 5's deadline, 500 ms after the gap ends: the case a decision at the wake's run would get wrong. */
    const PAST_5_DEADLINE_LATE_MS = MESSAGE_5_EXPIRES_AT_MS - GAP_END_MS + 1;

    it.each([
        { lateness: 'past 5\'s deadline', lateByMs: PAST_5_DEADLINE_LATE_MS, heldBeyond: false },
        { lateness: 'past 5\'s deadline', lateByMs: PAST_5_DEADLINE_LATE_MS, heldBeyond: true },
        { lateness: 'a millisecond', lateByMs: 1, heldBeyond: true },
        { lateness: 'a second', lateByMs: 1_000, heldBeyond: true },
        { lateness: 'a minute', lateByMs: 60_000, heldBeyond: true }
    ])(
        'hands over and gives up what an on-time wake would when it runs $lateness late ($lateByMs ms), 6 held behind 5: $heldBeyond',
        async ({ lateByMs, heldBeyond }) => {
            const onTime = await runGapEnd(0, heldBeyond);
            const late = await runGapEnd(lateByMs, heldBeyond);
            const beyond = heldBeyond ? ['m6'] : [];

            // On time, the gap is given up at its end and 5 is handed over inside its lifetime.
            expect(onTime.handedOver).toEqual(['m1', 'm2', 'm3', 'm5', ...beyond]);
            expect(onTime.gaps.map((gap) => [gap.fromPosition, gap.toPosition, gap.reason])).toEqual([
                [4, 4, 'cannot-arrive']
            ]);
            expect(toOutcome(late)).toEqual(toOutcome(onTime));
            expect(late.handedOverDecidedAtMs).toEqual([
                START_MS,
                START_MS,
                START_MS,
                GAP_END_MS,
                ...beyond.map(() => GAP_END_MS)
            ]);
            expect(late.receiver.getCounts()).toMatchObject({ heldMessages: 0, expiredMessages: 0, lateMessages: 0 });
            expect(late.timers.pendingCount()).toBe(0);
        }
    );

    it.each([0, 1, 50])('hands over as on time what a wake ended by 3\'s own deadline releases when it runs %i ms late', async (lateByMs) => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        // Message 2 is lost: the wait for it ends at 3 999, 1 ms before 3's deadline, so 1 ms late is past it.
        accept(fixture, stampBehind(3, 2, 90_000), { expiresAtMs: 4_000 });
        accept(fixture, stampBehind(4, 2, 90_000), { expiresAtMs: 9_000 });
        fixture.timerLag.ms = lateByMs;

        await fixture.timers.advanceTo(4_000);

        expect(fixture.handedOver).toEqual(['m1', 'm3', 'm4']);
        expect(fixture.handedOverDecidedAtMs).toEqual([START_MS, 3_999, 3_999]);
        expect(fixture.gaps).toEqual([
            { ...ORIGIN, stream: 'A', fromPosition: 2, toPosition: 2, reason: 'held-message-deadline' }
        ]);
        expect(fixture.receiver.getCounts()).toMatchObject({ heldMessages: 0, expiredMessages: 0 });
    });

    it('settles the due wake first when an arrival runs before the late timer: the skipped position is late', async () => {
        const fixture = startGapWait(false);
        await fixture.timers.advanceTo(GAP_END_MS - 1);
        // The wake for 5 000 has not run when 4 arrives at 5 400.
        fixture.timerLag.ms = 401;

        expect(accept(fixture, stampBehind(4, 4))).toBe('late');
        expect(fixture.handedOver).toEqual(['m1', 'm2', 'm3', 'm5']);
        expect(fixture.handedOverDecidedAtMs).toEqual([START_MS, START_MS, START_MS, GAP_END_MS]);
        expect(fixture.gaps.map((gap) => [gap.fromPosition, gap.toPosition, gap.reason])).toEqual([
            [4, 4, 'cannot-arrive']
        ]);

        // The late timer runs at last and finds nothing left to do.
        await fixture.timers.advanceTo(GAP_END_MS);
        expect(fixture.handedOver).toEqual(['m1', 'm2', 'm3', 'm5']);
        expect(fixture.gaps).toHaveLength(1);
        expect(fixture.receiver.getCounts()).toMatchObject({ heldMessages: 0, lateMessages: 1 });
    });

    it('hands nothing over twice and reports no gap twice when the late timer runs twice', async () => {
        const onTime = await runGapEnd(0, true);
        const fixture = startGapWait(true);
        fixture.timerRuns.times = 2;
        fixture.timerLag.ms = 600;

        await fixture.timers.advanceTo(GAP_END_MS);

        expect(toOutcome(fixture)).toEqual(toOutcome(onTime));
        expect(fixture.timers.pendingCount()).toBe(0);
    });

    it('settles a wake whose timer never ran when the stream\'s next message arrives', async () => {
        const onTime = await runGapEnd(0, true);
        await onTime.timers.advanceTo(11_000);
        accept(onTime, stampBehind(7, 7));
        const fixture = startGapWait(true);
        // The clock reaches 11 000 and the wake for 5 000 has still not run.
        fixture.timerLag.ms = 10_000;

        expect(accept(fixture, stampBehind(7, 7))).toBe('handed-over');

        expect(toOutcome(fixture)).toEqual(toOutcome(onTime));
        expect(fixture.handedOverDecidedAtMs).toEqual([START_MS, START_MS, START_MS, GAP_END_MS, GAP_END_MS, 11_000]);
    });

    it('decides each of several due wakes at its own planned time, in order', async () => {
        const run = async (lateByMs: number): Promise<ReceiverFixture> => {
            const fixture = startThreeLostMoves();
            fixture.timerLag.ms = lateByMs;
            await fixture.timers.advanceTo(lateByMs === 0 ? 8_000 : 3_999);
            return fixture;
        };
        const onTime = await run(0);
        // The first wake, planned for 3 999, runs at 20 000: past all three deadlines.
        const late = await run(16_001);

        expect(onTime.handedOver).toEqual(['m1', 'm3', 'm5', 'm7']);
        expect(toOutcome(late)).toEqual(toOutcome(onTime));
        expect(late.handedOverDecidedAtMs).toEqual([START_MS, 3_999, 5_999, 7_999]);
        expect(late.gaps.map((gap) => [gap.fromPosition, gap.reason])).toEqual([
            [2, 'held-message-deadline'],
            [4, 'held-message-deadline'],
            [6, 'held-message-deadline']
        ]);
        expect(late.timers.pendingCount()).toBe(0);
    });

    it.each([
        { lateByMs: 0, arrivalAtMs: 5_999 },
        { lateByMs: 16_001, arrivalAtMs: 20_000 }
    ])(
        'goes on from the instant a release $lateByMs ms late has reached when its hand-over brings the stream an arrival',
        async ({ lateByMs, arrivalAtMs }) => {
            const fixture = startThreeLostMoves();
            // Handed 5, the application causes 8 to be accepted, whose stamp says 6 has ended.
            fixture.handOverListeners.push((message) => {
                if (message === 'm5') {
                    accept(fixture, stampBehind(8, 7, 90_000));
                }
            });
            fixture.timerLag.ms = lateByMs;

            // On time the wake for 5 999 hands 5 over at 5 999; late, the wake for 3 999 runs at 20 000 and its
            // release reaches 5 999 before it hands 5 over: what 8 brings is decided from there, not from 3 999.
            await fixture.timers.advanceTo(6_000);

            expect(fixture.handedOver).toEqual(['m1', 'm3', 'm5', 'm7', 'm8']);
            expect(fixture.handedOverDecidedAtMs).toEqual([START_MS, 3_999, 5_999, 5_999, arrivalAtMs]);
            expect(fixture.gaps.map((gap) => [gap.fromPosition, gap.reason])).toEqual([
                [2, 'held-message-deadline'],
                [4, 'held-message-deadline'],
                [6, 'ended-at-sender']
            ]);
            expect(fixture.gapsDecidedAtMs).toEqual([3_999, 5_999, 5_999]);
        }
    );

    it('goes on from the instant an earlier nested release reached when a later one in the same hand-over decides', async () => {
        const fixture = startThreeLostMoves();
        // Handed 3, the application causes 8 to be accepted, and then 10, whose stamp says 9 has ended.
        fixture.handOverListeners.push((message) => {
            if (message === 'm3') {
                accept(fixture, stampBehind(8, 2, 90_000));
                accept(fixture, stampBehind(10, 10, 90_000));
            }
        });
        fixture.timerLag.ms = 16_001;

        // The wake for 3 999 runs at 20 000. 8's release reaches 7 999, where 10's release goes on: gap 9 is
        // decided there, not at the 3 999 the wake's release started from.
        await fixture.timers.advanceTo(4_000);

        expect(fixture.handedOver).toEqual(['m1', 'm3', 'm5', 'm7', 'm8', 'm10']);
        expect(fixture.gaps.map((gap) => [gap.fromPosition, gap.reason])).toEqual([
            [2, 'held-message-deadline'],
            [4, 'held-message-deadline'],
            [6, 'held-message-deadline'],
            [9, 'ended-at-sender']
        ]);
        expect(fixture.gapsDecidedAtMs).toEqual([3_999, 5_999, 7_999, 7_999]);
    });

    it('keeps one wake for a stream whose hand-over brings an arrival that arms one too', () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(3, 2, 5_000));
        // Handed 2, the application causes 5 to be accepted, whose sender still retries 4 until 9 000.
        fixture.handOverListeners.push((message) => {
            if (message === 'm2') {
                accept(fixture, stampBehind(5, 4, 9_000));
            }
        });

        // 2's release hands over 2 and 3; 5's release inside it arms a wake for 9 000, and so does 2's after it.
        accept(fixture, stampBehind(2, 2));

        expect(fixture.handedOver).toEqual(['m1', 'm2', 'm3']);
        expect(fixture.timers.pendingCount()).toBe(1);
    });

    it('waits on when the timer runs before its planned instant, as after the clock stepped back since it was armed', async () => {
        const fixture = startGapWait(false);
        // A refresh moves the receiver's clock 100 ms back after the wake for 5 000 was armed.
        fixture.timerLag.ms = -100;

        await fixture.timers.advanceTo(GAP_END_MS);
        expect(fixture.handedOver).toEqual(['m1', 'm2', 'm3']);
        expect(fixture.gaps).toEqual([]);

        await fixture.timers.advanceTo(GAP_END_MS + 100);
        expect(fixture.handedOver).toEqual(['m1', 'm2', 'm3', 'm5']);
        expect(fixture.gaps.map((gap) => [gap.fromPosition, gap.toPosition, gap.reason])).toEqual([
            [4, 4, 'cannot-arrive']
        ]);
        expect(fixture.handedOverDecidedAtMs.at(-1)).toBe(GAP_END_MS);
    });

    it('still gives up a message past its deadline at the time its turn was planned: here, on arrival', async () => {
        const fixture = startGapWait(false);
        await fixture.timers.advanceTo(GAP_END_MS - 1);
        fixture.timerLag.ms = 401;

        // At 5 400 the wake for 5 000 is due and has not run; 6 arrives already past its deadline of 5 300.
        expect(accept(fixture, stampBehind(6, 4, GAP_END_MS), { expiresAtMs: 5_300 })).toBe('expired');

        expect(fixture.handedOver).toEqual(['m1', 'm2', 'm3', 'm5']);
        expect(fixture.gaps.map((gap) => [gap.fromPosition, gap.toPosition, gap.reason])).toEqual([
            [4, 4, 'cannot-arrive'],
            [6, 6, 'held-message-expired']
        ]);
        expect(fixture.receiver.getCounts()).toMatchObject({ heldMessages: 0, expiredMessages: 1 });
    });

    it('chooses the stream to forget at the stream cap as on-time wakes would have left the streams', async () => {
        const run = async (lateByMs: number): Promise<ReceiverFixture> => {
            const fixture = startTwoStreamsAtCap(false);
            // At 6 000 a new stream arrives; stream A's wake for 5 000 has run on time, or not yet.
            fixture.timerLag.ms = lateByMs;
            await fixture.timers.advanceTo(6_000 - lateByMs);
            accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1' });
            await fixture.timers.advanceTo(6_000);
            return fixture;
        };
        const onTime = await run(0);
        const late = await run(1_500);

        // On time stream A holds nothing at 6 000 and was heard from least recently: it is the one forgotten.
        expect(onTime.handedOver).toEqual(['a1', 'b1', 'a3', 'c1']);
        expect(toOutcome(late)).toEqual(toOutcome(onTime));
        expect(late.gaps.map((gap) => [gap.stream, gap.fromPosition, gap.reason])).toEqual([['A', 2, 'cannot-arrive']]);
        expect(accept(late, stamp(2, { stream: 'B', lowestOpenPosition: 1, earlierCanArriveUntilMs: FAR_DEADLINE_MS }), {
            message: 'b2'
        })).toBe('handed-over');
        expect(late.receiver.getCounts()).toMatchObject({ streams: 2, evictedStreams: 1 });
    });

    it('takes an arrival a hand-over brings to the same stream into the late wake\'s release, decided for when it came', async () => {
        const run = async (lateByMs: number): Promise<{ fixture: ReceiverFixture; nested: EdgeOrderReceiver.Outcome[]; }> => {
            const fixture = createReceiverFixture();
            const nested: EdgeOrderReceiver.Outcome[] = [];
            accept(fixture, stamp(1));
            // Message 2 is lost; 3 and 4 both end the wait for it at 3 999, just before their deadline.
            accept(fixture, stampBehind(3, 2, 90_000), { expiresAtMs: 4_000 });
            accept(fixture, stampBehind(4, 2, 90_000), { expiresAtMs: 4_000 });
            // Handed 3, the application causes 5 to be accepted in the same turn.
            fixture.handOverListeners.push((message) => {
                if (message === 'm3') {
                    nested.push(accept(fixture, stampBehind(5, 2, 90_000)));
                }
            });
            fixture.timerLag.ms = lateByMs;
            await fixture.timers.advanceTo(4_000);
            return { fixture, nested };
        };
        const onTime = await run(0);
        const late = await run(1_000);

        expect(onTime.fixture.handedOver).toEqual(['m1', 'm3', 'm4', 'm5']);
        expect(toOutcome(late.fixture)).toEqual(toOutcome(onTime.fixture));
        // 5's arrival goes on from the instant the late wake's release has reached: it hands 4 and then 5 over at
        // once, and decides 5 for the instant it arrived, 4 999, never before.
        expect(late.nested).toEqual(['handed-over']);
        expect(onTime.nested).toEqual(['handed-over']);
        expect(late.fixture.handedOverDecidedAtMs).toEqual([START_MS, 3_999, 3_999, 4_999]);
        expect(late.fixture.receiver.getCounts()).toMatchObject({ heldMessages: 0, expiredMessages: 0 });
    });

    it('gives up an arrival a hand-over brings past its own deadline, though the late wake decides for before it', async () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        // Message 2 is lost; 3 ends the wait for it at 3 999, just before its deadline.
        accept(fixture, stampBehind(3, 2, 90_000), { expiresAtMs: 4_000 });
        // Handed 3 by the wake planned for 3 999, which runs at 5 000, the application causes 4 to be accepted.
        fixture.handOverListeners.push((message) => {
            if (message === 'm3') {
                accept(fixture, stampBehind(4, 2, 90_000), { expiresAtMs: 4_500 });
            }
        });
        fixture.timerLag.ms = 1_001;

        await fixture.timers.advanceTo(4_000);

        expect(fixture.handedOver).toEqual(['m1', 'm3']);
        expect(fixture.gaps.map((gap) => [gap.fromPosition, gap.reason])).toEqual([
            [2, 'held-message-deadline'],
            [4, 'held-message-expired']
        ]);
        expect(fixture.receiver.getCounts()).toMatchObject({ heldMessages: 0, expiredMessages: 1 });
    });

    it('settles due wakes at the stream cap before it reads the table, so the new stream a hand-over brings is kept whole', async () => {
        const fixture = startTwoStreamsAtCap(false);
        // Handed a3, the application causes stream C's second message to be accepted in the same turn.
        fixture.handOverListeners.push((message) => {
            if (message === 'a3') {
                accept(fixture, stamp(2, { stream: 'C', lowestOpenPosition: 1, earlierCanArriveUntilMs: FAR_DEADLINE_MS }), {
                    message: 'c2'
                });
            }
        });
        // At 6 000 stream C's first message arrives; stream A's wake for 5 000 has not run.
        fixture.timerLag.ms = 1_500;
        await fixture.timers.advanceTo(6_000 - 1_500);

        accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1' });
        await fixture.timers.advanceTo(10_000);

        expect(fixture.handedOver).toEqual(['a1', 'b1', 'a3', 'c1', 'c2']);
        expect(fixture.gaps.map((gap) => [gap.stream, gap.fromPosition, gap.reason])).toEqual([['A', 2, 'cannot-arrive']]);
        // Only stream A, which held nothing once its wake was settled, was pushed out.
        expect(fixture.receiver.getCounts()).toMatchObject({ streams: 2, evictedStreams: 1, heldMessages: 0 });
        expect(accept(fixture, stamp(2, { stream: 'C', lowestOpenPosition: 1 }), { message: 'c2-again' })).toBe('late');
        expect(fixture.handedOver).toHaveLength(5);
        expect(fixture.timers.pendingCount()).toBe(0);
    });

    it('settles the arrival\'s own due wake before it reads the table, when the hand-over brings a new stream at the cap', async () => {
        const fixture = startTwoStreamsAtCap(false);
        // Handed a3, the application causes stream C's first message to be accepted in the same turn.
        fixture.handOverListeners.push((message) => {
            if (message === 'a3') {
                accept(fixture, stamp(1, { stream: 'C' }), { message: 'c1' });
            }
        });
        // At 6 000 stream A's fourth message arrives; its wake for 5 000 has not run.
        fixture.timerLag.ms = 1_500;
        await fixture.timers.advanceTo(6_000 - 1_500);

        // As on time: C pushed A out, which held nothing; A, heard again, takes its record back and pushes B out.
        expect(accept(fixture, stamp(4, { stream: 'A' }), { message: 'a4' })).toBe('handed-over');
        expect(fixture.handedOver).toEqual(['a1', 'b1', 'a3', 'c1', 'a4']);
        expect(fixture.receiver.getCounts()).toMatchObject({ streams: 2, evictedStreams: 1, heldMessages: 0 });
        await fixture.timers.advanceTo(10_000);
        expect(fixture.timers.pendingCount()).toBe(0);
    });

    it('uses a wake up when it runs: a later arrival is decided at its own instant, not at the wake\'s', async () => {
        const fixture = createReceiverFixture();
        accept(fixture, stamp(1));
        accept(fixture, stampBehind(3, 2, 90_000), { expiresAtMs: 4_000 });
        await fixture.timers.advanceTo(10_000);
        expect(fixture.handedOver).toEqual(['m1', 'm3']);

        // At 10 000 message 4 is past its deadline of 5 000, though not at the instant 3 999 the wake ran for.
        expect(accept(fixture, stampBehind(4, 4), { expiresAtMs: 5_000 })).toBe('expired');
        expect(fixture.handedOver).toEqual(['m1', 'm3']);
        // 6 says 5 has ended: the skip is decided at 10 000 as well, where no held message's arrival bounds it.
        expect(accept(fixture, stamp(6))).toBe('handed-over');
        expect(fixture.gaps.map((gap) => [gap.fromPosition, gap.reason])).toEqual([
            [2, 'held-message-deadline'],
            [4, 'held-message-expired'],
            [5, 'ended-at-sender']
        ]);
        expect(fixture.gapsDecidedAtMs).toEqual([3_999, 10_000, 10_000]);
    });
});

describe('EdgeOrderReceiver: one reading of the clock per arrival', () => {
    it('judges an arrival whose deadline the clock reaches during the call once, and says what it did', () => {
        const fixture = createReceiverFixture();
        // Every read of the clock moves it on 1 ms: the arrival's first read is 1 001, a second would be 1 002.
        fixture.clockStepPerRead.ms = 1;

        expect(accept(fixture, stamp(1), { expiresAtMs: START_MS + 2 })).toBe('handed-over');
        expect(fixture.handedOver).toEqual(['m1']);
        expect(fixture.gaps).toEqual([]);
    });
});
