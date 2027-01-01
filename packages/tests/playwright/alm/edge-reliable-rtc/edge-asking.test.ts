import { describe, expect, it } from 'vitest';

import {
    EdgeReceiverStreams,
    type EdgeFrameStamp
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/ledger/edge-receiver-streams.ts';
import {
    EdgeSenderStream,
    type EdgeResend,
    type EdgeSenderPolicy
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/ledger/edge-sender-stream.ts';

const SLOW_MS = 2_000;
const FAST_MS = 50;
const GAP_WAIT_MS = 100;
const JOIN_MS = 50;
const STAYS = new Map([['b', '1/1'], ['c', '1/1'], ['d', '1/1']]);
const SEND = { payload: 'hello', audience: ['b', 'c'], ttlMs: 30_000 };
const POLICY: EdgeSenderPolicy = {
    wait: { initialMs: 500, minMs: 500, maxMs: 8_000 },
    maxResends: 1,
    maxOpenMessages: 256,
    refusedRetryMs: 250,
    handOverAfterMs: 8_000,
    lastTryAfterMs: undefined,
    asking: { slowConfirmationMs: SLOW_MS, joinMs: JOIN_MS }
};

function createReceiver(random = () => 0): EdgeReceiverStreams {
    return new EdgeReceiverStreams({
        ackDelayMs: FAST_MS,
        forgetAfterMs: 60_000,
        gapWaitMs: GAP_WAIT_MS,
        asking: { slowConfirmationMs: SLOW_MS, gapRandomMs: 100, random }
    });
}

/** With positions 1, 2 and so on open since time 0. */
function createSender(openMessages: number, policy = POLICY): EdgeSenderStream<string> {
    const sender = new EdgeSenderStream<string>(policy);
    Array.from({ length: openMessages }, () => sender.openMessage(SEND, STAYS, 0));
    return sender;
}

function toStamp(position: number, parts: Partial<EdgeFrameStamp> = {}): EdgeFrameStamp {
    return { senderId: 'a', stream: 's', position, lowestOpenPosition: 1, isResend: false, ...parts };
}

function toSent(resends: readonly EdgeResend<string>[]) {
    return resends.map(({ message: { position }, recipients }) => [position, ...recipients]);
}

describe('a receiver that asks', () => {
    it('holds the confirmation of a first copy, and says how long it held it', () => {
        const receiver = createReceiver();
        receiver.acceptFrame(toStamp(1), undefined, 0);
        receiver.acceptFrame(toStamp(2), undefined, 1_500);

        expect(receiver.takeDueConfirmations(SLOW_MS - 1)).toEqual([]);
        expect(receiver.takeDueConfirmations(SLOW_MS)).toEqual([
            { senderId: 'a', stream: 's', ranges: [[1, 2]], latest: { position: 2, heldMs: 500 } }
        ]);
    });

    it('confirms a repeat soon, and leaves the other senders to the slow confirmation', () => {
        const receiver = createReceiver();
        receiver.acceptFrame(toStamp(1, { senderId: 'z' }), undefined, 0);
        receiver.acceptFrame(toStamp(1, { isResend: true }), undefined, 0);

        expect(receiver.takeDueConfirmations(FAST_MS).map(({ senderId }) => senderId)).toEqual(['a']);
        expect(receiver.takeDueConfirmations(SLOW_MS).map(({ senderId }) => senderId)).toEqual(['z']);
    });

    it('asks for a gap once, after the wait for reordering, in the statement that confirms the rest', () => {
        const receiver = createReceiver();
        receiver.acceptFrame(toStamp(1), undefined, 0);
        receiver.acceptFrame(toStamp(3), undefined, 1_000);

        expect(receiver.takeDueAsks(1_000 + GAP_WAIT_MS - 1)).toEqual([]);
        expect(receiver.takeDueAsks(1_000 + GAP_WAIT_MS)).toMatchObject([{ ranges: [[1, 1], [3, 3]], asks: true }]);
        expect(receiver.takeDueConfirmations(SLOW_MS)).toEqual([]);

        receiver.acceptFrame(toStamp(4), undefined, 3_000);
        expect(receiver.takeDueAsks(10_000)).toEqual([]);
    });

    it('says in each later confirmation that it still misses it, as the ask may be lost', () => {
        const receiver = createReceiver();
        receiver.acceptFrame(toStamp(1), undefined, 0);
        receiver.acceptFrame(toStamp(3), undefined, 0);
        receiver.takeDueAsks(GAP_WAIT_MS);
        receiver.acceptFrame(toStamp(4), undefined, 1_000);
        expect(receiver.takeDueConfirmations(SLOW_MS)).toMatchObject([{ ranges: [[1, 1], [3, 4]], asks: true }]);

        receiver.acceptFrame(toStamp(2, { isResend: true }), undefined, 3_000);
        expect(receiver.takeDueConfirmations(3_000 + FAST_MS)[0]).not.toHaveProperty('asks');
    });

    it('does not ask when the missing position was only late', () => {
        const receiver = createReceiver();
        receiver.acceptFrame(toStamp(1), undefined, 0);
        receiver.acceptFrame(toStamp(3), undefined, 1_000);
        receiver.acceptFrame(toStamp(2), undefined, 1_050);

        expect(receiver.takeDueAsks(10_000)).toEqual([]);
    });

    it('waits a random part longer, so the pages behind one lost link do not ask at one moment', () => {
        const receiver = createReceiver(() => 0.5);
        receiver.acceptFrame(toStamp(1), undefined, 0);
        receiver.acceptFrame(toStamp(3), undefined, 0);

        expect(receiver.readEarliestDueAtMs()).toBe(GAP_WAIT_MS + 50);
    });

    it('does not ask for what was sent before its first message, as before it joined', () => {
        const receiver = createReceiver();
        receiver.acceptFrame(toStamp(7, { lowestOpenPosition: 3 }), undefined, 0);
        receiver.acceptFrame(toStamp(8, { lowestOpenPosition: 3 }), undefined, 100);

        expect(receiver.takeDueAsks(10_000)).toEqual([]);
    });
});

describe('a sender that is asked', () => {
    it('sends the missing position again at once, and to whoever asked alone', () => {
        const sender = createSender(3);
        sender.acceptConfirmation('b', { ranges: [[1, 1], [3, 3]], asks: true }, 200);

        expect(sender.takeDueWork(STAYS, 200 + JOIN_MS - 1).resends).toEqual([]);
        expect(toSent(sender.takeDueWork(STAYS, 200 + JOIN_MS).resends)).toEqual([[2, 'b']]);
    });

    it('answers all who lost it with one copy', () => {
        const sender = createSender(2);
        sender.acceptConfirmation('b', { ranges: [[2, 2]], asks: true }, 200);
        sender.acceptConfirmation('c', { ranges: [[2, 2]], asks: true }, 230);

        expect(toSent(sender.takeDueWork(STAYS, 250).resends)).toEqual([[1, 'b', 'c']]);
    });

    it('sends nothing for a position that did not name who asks', () => {
        const sender = createSender(0);
        sender.openMessage(SEND, STAYS, 0);
        sender.openMessage({ ...SEND, audience: ['b'] }, STAYS, 0);
        sender.openMessage(SEND, STAYS, 0);
        sender.acceptConfirmation('c', { ranges: [[1, 1], [3, 3]], asks: true }, 200);

        expect(sender.takeDueWork(STAYS, 1_000).resends).toEqual([]);
    });

    it('takes no position above the last one stated for missing, whose copy is still under way', () => {
        const sender = createSender(4);
        sender.acceptConfirmation('b', { ranges: [[1, 1], [3, 3]], asks: true }, 200);

        expect(toSent(sender.takeDueWork(STAYS, 250).resends)).toEqual([[2, 'b']]);
    });

    it('leaves a message to the server once the server has it', () => {
        const sender = createSender(2, { ...POLICY, maxResends: 0 });
        sender.takeDueWork(STAYS, SLOW_MS + 500);
        sender.acceptConfirmation('b', { ranges: [[2, 2]], asks: true }, SLOW_MS + 510);

        expect(sender.takeDueWork(STAYS, SLOW_MS + 600).resends).toEqual([]);
    });

    it('answers again soon when RTC refused the answer', () => {
        const sender = createSender(2);
        sender.acceptConfirmation('b', { ranges: [[2, 2]], asks: true }, 200);
        const [answer] = sender.takeDueWork(STAYS, 250).resends;
        sender.acceptAnswerRefusal(answer!, 260);

        expect(toSent(sender.takeDueWork(STAYS, 260 + 250).resends)).toEqual([[1, 'b']]);
    });

    it('answers the same recipient once, and leaves the rest to the timer', () => {
        const sender = createSender(2);
        sender.acceptConfirmation('b', { ranges: [[2, 2]], asks: true }, 200);
        sender.takeDueWork(STAYS, 250);
        sender.acceptConfirmation('b', { ranges: [[2, 2]], asks: true }, 900);

        expect(sender.takeDueWork(STAYS, 1_000).resends).toEqual([]);
        expect(toSent(sender.takeDueWork(STAYS, SLOW_MS + 500).resends)).toContainEqual([1, 'b', 'c']);
    });

    it('does not let the timer repeat an answer that is still under way', () => {
        const sender = createSender(2);
        sender.acceptConfirmation('b', { ranges: [[2, 2]], asks: true }, 2_300);
        sender.takeDueWork(STAYS, 2_350);

        expect(toSent(sender.takeDueWork(STAYS, SLOW_MS + 500).resends)).toEqual([[1, 'c'], [2, 'c']]);
    });

    it('waits for the answer alone when nobody else is missing', () => {
        const sender = createSender(2);
        sender.acceptConfirmation('c', { ranges: [[1, 2]] }, 100);
        const latest = { position: 2, heldMs: 2_200 };
        sender.acceptConfirmation('b', { ranges: [[2, 2]], asks: true, latest }, 2_300);
        sender.takeDueWork(STAYS, 2_350);

        expect(sender.takeDueWork(STAYS, SLOW_MS + 500).resends).toEqual([]);
        expect(toSent(sender.takeDueWork(STAYS, 2_850).resends)).toEqual([[1, 'b']]);
    });

    it('does not answer an ask that crossed the copy of the timer', () => {
        const sender = createSender(2);
        sender.takeDueWork(STAYS, SLOW_MS + 500);
        sender.acceptConfirmation('b', { ranges: [[2, 2]], asks: true }, SLOW_MS + 510);

        expect(sender.takeDueWork(STAYS, SLOW_MS + 600).resends).toEqual([]);
    });
});

describe('the wait of a sender whose receivers confirm slowly', () => {
    it('counts the slow confirmation in for a first copy, and not for a repeat, which is confirmed soon', () => {
        const sender = createSender(1);

        expect(sender.readEarliestDueAtMs()).toBe(SLOW_MS + 500);
        sender.takeDueWork(STAYS, SLOW_MS + 500);
        expect(sender.readEarliestDueAtMs()).toBe(SLOW_MS + 500 + 1_000);
    });

    it('measures the round trip without the time that the confirmation was held', () => {
        const sender = createSender(1, { ...POLICY, wait: { initialMs: 500, minMs: 1, maxMs: 8_000 } });
        sender.acceptConfirmation('b', { ranges: [[1, 1]], latest: { position: 1, heldMs: 2_000 } }, 2_100);
        const next = sender.openMessage({ ...SEND, audience: ['b'] }, STAYS, 5_000);

        expect(next?.waitMs).toBe(300);
    });

    it('measures the last arrival alone, since the others were held for a time that nobody states', () => {
        const sender = createSender(0, { ...POLICY, wait: { initialMs: 500, minMs: 1, maxMs: 8_000 } });
        sender.openMessage(SEND, STAYS, 0);
        sender.openMessage(SEND, STAYS, 1_900);
        sender.acceptConfirmation('b', { ranges: [[1, 2]], latest: { position: 2, heldMs: 100 } }, 2_100);
        const next = sender.openMessage({ ...SEND, audience: ['b'] }, STAYS, 5_000);

        expect(next?.waitMs).toBe(300);
    });

    it('sends a lost last message again, which shows nobody a gap', () => {
        const sender = createSender(3);
        sender.acceptConfirmation('b', { ranges: [[1, 3]] }, SLOW_MS);
        sender.acceptConfirmation('c', { ranges: [[1, 2]] }, SLOW_MS);

        expect(toSent(sender.takeDueWork(STAYS, SLOW_MS + 500).resends)).toEqual([[3, 'c']]);
    });
});
