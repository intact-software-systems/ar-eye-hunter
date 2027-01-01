import { describe, expect, it } from 'vitest';

import { EdgeRoundTrips } from '../../../../../tests/playwright/alm/edge-reliable-rtc/ledger/edge-round-trips.ts';
import {
    EdgeSenderStream,
    type EdgeHandOver,
    type EdgeOpenMessage,
    type EdgeSenderPolicy
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/ledger/edge-sender-stream.ts';

const WAIT = { initialMs: 1_000, minMs: 200, maxMs: 8_000 };
const STAYS = new Map([['b', '1/1'], ['c', '1/1']]);
const SEND = { payload: 'hello', audience: ['b', 'c'], ttlMs: 30_000 };
const POLICY: EdgeSenderPolicy = {
    wait: WAIT,
    maxResends: 2,
    maxOpenMessages: 256,
    refusedRetryMs: 250,
    handOverAfterMs: 8_000,
    lastTryAfterMs: undefined,
    asking: undefined
};

function toNames(messages: readonly EdgeOpenMessage<string>[]): readonly (readonly string[])[] {
    return messages.map(({ owed }) => [...owed]);
}

describe('the wait before a resend', () => {
    it('is the smoothed round trip and four times its variation', () => {
        const roundTrips = new EdgeRoundTrips(WAIT);

        expect(roundTrips.readWaitMs(['b'])).toBe(1_000);
        roundTrips.acceptRoundTrip('b', 400);
        expect(roundTrips.readWaitMs(['b'])).toBe(400 + 4 * 200);
        roundTrips.acceptRoundTrip('b', 400);
        expect(roundTrips.readWaitMs(['b'])).toBe(400 + 4 * 150);
    });

    it('stays inside its bounds', () => {
        const roundTrips = new EdgeRoundTrips(WAIT);
        roundTrips.acceptRoundTrip('b', 1);
        roundTrips.acceptRoundTrip('c', 20_000);

        expect(roundTrips.readWaitMs(['b'])).toBe(200);
        expect(roundTrips.readWaitMs(['c'])).toBe(8_000);
    });

    it('is a whole number of milliseconds, as the shared engine asks', () => {
        const roundTrips = new EdgeRoundTrips(WAIT);
        roundTrips.acceptRoundTrip('b', 401);
        roundTrips.acceptRoundTrip('b', 300);

        expect(roundTrips.readWaitMs(['b']) % 1).toBe(0);
    });

    it('is that of the slowest recipient still missing', () => {
        const roundTrips = new EdgeRoundTrips(WAIT);
        roundTrips.acceptRoundTrip('b', 100);
        roundTrips.acceptRoundTrip('c', 900);

        expect(roundTrips.readWaitMs(['b', 'c'])).toBe(2_700);
        expect(roundTrips.readWaitMs(['b'])).toBe(300);
    });

    it('doubles after each miss, once for messages that waited alike, and stays so until a new measurement', () => {
        const roundTrips = new EdgeRoundTrips(WAIT);
        roundTrips.acceptRoundTrip('b', 100);
        roundTrips.acceptMiss(['b'], 300);
        roundTrips.acceptMiss(['b'], 300);
        expect(roundTrips.readWaitMs(['b'])).toBe(600);
        roundTrips.acceptMiss(['b'], 600);
        expect(roundTrips.readWaitMs(['b'])).toBe(1_200);

        roundTrips.acceptRoundTrip('b', 100);
        expect(roundTrips.readWaitMs(['b'])).toBe(100 + 4 * 37.5);
    });

    it('forgets who is no longer in the room', () => {
        const roundTrips = new EdgeRoundTrips(WAIT);
        roundTrips.acceptRoundTrip('b', 100);
        roundTrips.keepOnly(new Set(['c']));

        expect(roundTrips.readWaitMs(['b'])).toBe(1_000);
    });

    it('starts anew for a player who left and came back', () => {
        const sender = new EdgeSenderStream<string>(POLICY);
        sender.openMessage({ ...SEND, audience: ['b'] }, STAYS, 0);
        sender.acceptConfirmation('b', { ranges: [[1, 1]] }, 200);
        sender.openMessage({ ...SEND, audience: ['c'] }, new Map([['c', '1/1']]), 1_000);

        expect(sender.openMessage({ ...SEND, audience: ['b'] }, STAYS, 2_000)?.waitMs).toBe(1_000);
    });

    it('is never measured on a message that was sent twice', () => {
        const sender = new EdgeSenderStream<string>(POLICY);
        sender.openMessage({ ...SEND, audience: ['b'] }, STAYS, 0);
        sender.takeDueWork(STAYS, 1_000);
        // Ten ms after the second copy, and nobody knows which one it answers.
        sender.acceptConfirmation('b', { ranges: [[1, 1]] }, 1_010);

        expect(sender.openMessage({ ...SEND, audience: ['b'] }, STAYS, 2_000)?.waitMs).toBe(2_000);
    });

    it('is measured on a message sent once', () => {
        const sender = new EdgeSenderStream<string>(POLICY);
        sender.openMessage({ ...SEND, audience: ['b'] }, STAYS, 0);
        sender.acceptConfirmation('b', { ranges: [[1, 1]] }, 200);

        expect(sender.openMessage({ ...SEND, audience: ['b'] }, STAYS, 2_000)?.waitMs).toBe(600);
    });
});

describe('a copy that its carrier refused', () => {
    it('goes to the server at once when it was the first', () => {
        const sender = new EdgeSenderStream<string>(POLICY);
        sender.openMessage(SEND, STAYS, 0);
        sender.acceptRefusal(1, 1, 20);

        expect(sender.readEarliestDueAtMs()).toBe(20);
        const { handOvers } = sender.takeDueWork(STAYS, 20);

        expect(toNames(handOvers)).toEqual([['b', 'c']]);
        expect(handOvers).toMatchObject([{ handOverReason: 'first-copy-refused' }]);
    });

    it('is tried again soon when it was a resend, and counts as none', () => {
        const sender = new EdgeSenderStream<string>({ ...POLICY, maxResends: 1 });
        sender.openMessage(SEND, STAYS, 0);
        expect(sender.takeDueWork(STAYS, 1_000).resends).toMatchObject([{ message: { resends: 1, copies: 2 } }]);
        sender.acceptRefusal(1, 2, 1_010);

        expect(sender.readEarliestDueAtMs()).toBe(1_260);
        expect(sender.takeDueWork(STAYS, 1_260).resends).toMatchObject([
            { message: { resends: 1, copies: 3, waitMs: 2_000 } }
        ]);
        expect(sender.takeDueWork(STAYS, 3_260).handOvers).toHaveLength(1);
    });

    it('is tried again until the hand-over is due, however often it is refused', () => {
        const sender = new EdgeSenderStream<string>(POLICY);
        sender.openMessage(SEND, STAYS, 0);
        let handOvers: readonly EdgeHandOver<string>[] = [];
        for (let atMs = sender.readEarliestDueAtMs()!; handOvers.length === 0; atMs = sender.readEarliestDueAtMs()!) {
            const work = sender.takeDueWork(STAYS, atMs);
            handOvers = work.handOvers;
            work.resends.forEach(({ message: { copies } }) => sender.acceptRefusal(1, copies, atMs));
            expect(atMs).toBeLessThanOrEqual(8_000);
        }

        expect(toNames(handOvers)).toEqual([['b', 'c']]);
        expect(handOvers).toMatchObject([{ handOverReason: 'resend-refused' }]);
    });

    it('does not disturb the copy after it when the refusal comes late', () => {
        const sender = new EdgeSenderStream<string>(POLICY);
        sender.openMessage(SEND, STAYS, 0);
        sender.takeDueWork(STAYS, 1_000);
        sender.acceptRefusal(1, 1, 1_010);

        expect(sender.readEarliestDueAtMs()).toBe(3_000);
    });

    it('is offered to the server once', () => {
        const sender = new EdgeSenderStream<string>(POLICY);
        sender.openMessage(SEND, STAYS, 0);
        sender.acceptRefusal(1, 1, 0);
        expect(sender.takeDueWork(STAYS, 0).handOvers).toHaveLength(1);
        sender.acceptRefusal(1, 1, 100);

        expect(sender.readEarliestDueAtMs()).toBe(30_000);
    });
});

describe('the last moment for a try, without the server', () => {
    const ALONE = { ...POLICY, maxResends: 8, handOverAfterMs: undefined, lastTryAfterMs: 18_000 };

    /** Every time at which a copy goes out again, and the end, of a message that nobody confirms. */
    function runUnconfirmed(policy: EdgeSenderPolicy, refusesAt: (atMs: number) => boolean) {
        const sender = new EdgeSenderStream<string>(policy);
        const resentAtMs: number[] = [];
        sender.openMessage(SEND, STAYS, 0);
        if (refusesAt(0)) {
            sender.acceptRefusal(1, 1, 0);
        }
        for (;;) {
            const atMs = sender.readEarliestDueAtMs()!;
            const { resends, ends: [end] } = sender.takeDueWork(STAYS, atMs);
            if (end !== undefined) {
                return { resentAtMs, endAtMs: atMs, state: end.state };
            }
            resentAtMs.push(atMs);
            resends.filter(() => refusesAt(atMs)).forEach(({ message: { copies } }) => sender.acceptRefusal(1, copies, atMs));
        }
    }

    it('lets the wait that runs then end, and with it the message as failed', () => {
        const nobody = () => false;

        expect(runUnconfirmed(ALONE, nobody)).toEqual({ resentAtMs: [1_000, 3_000, 7_000, 15_000], endAtMs: 23_000, state: 'failed' });
        expect(runUnconfirmed({ ...ALONE, lastTryAfterMs: 15_000 }, nobody).resentAtMs).toEqual([1_000, 3_000, 7_000, 15_000]);
        expect(runUnconfirmed({ ...ALONE, lastTryAfterMs: 14_999 }, nobody)).toMatchObject({ resentAtMs: [1_000, 3_000, 7_000], endAtMs: 15_000 });
    });

    it('holds for the retry of a refused copy too', () => {
        const { resentAtMs, endAtMs, state } = runUnconfirmed(ALONE, () => true);

        expect([resentAtMs.at(-1), endAtMs, state]).toEqual([18_000, 18_250, 'failed']);
    });

    it('does not reach a message that has no such limit', () => {
        const { resentAtMs, state } = runUnconfirmed({ ...ALONE, lastTryAfterMs: undefined }, () => false);

        expect([resentAtMs.at(-1), state]).toEqual([23_000, 'expired']);
    });
});

describe('the hand-over to the server', () => {
    it('names the missing recipients only, after the last resend went unanswered', () => {
        const sender = new EdgeSenderStream<string>(POLICY);
        sender.openMessage(SEND, STAYS, 0);
        sender.acceptConfirmation('b', { ranges: [[1, 1]] }, 100);

        expect(sender.takeDueWork(STAYS, 1_000).resends).toHaveLength(1);
        expect(sender.takeDueWork(STAYS, 3_000).resends).toHaveLength(1);
        const { handOvers, ends } = sender.takeDueWork(STAYS, 7_000);

        expect(toNames(handOvers)).toEqual([['c']]);
        expect(handOvers).toMatchObject([{ handOverReason: 'unanswered' }]);
        expect(ends).toEqual([]);
        expect(sender.readEarliestDueAtMs()).toBe(30_000);
    });

    it('comes at its latest time, though a long wait still runs', () => {
        const sender = new EdgeSenderStream<string>({ ...POLICY, wait: { ...WAIT, initialMs: 5_000 } });
        sender.openMessage(SEND, STAYS, 0);
        sender.takeDueWork(STAYS, 5_000);

        expect(sender.readEarliestDueAtMs()).toBe(8_000);
        expect(sender.takeDueWork(STAYS, 8_000).handOvers).toHaveLength(1);
    });

    it('names again who confirmed and then loaded its page anew, and not who left', () => {
        const audience = ['b', 'c', 'd'];
        const staysAtSend = new Map([...STAYS, ['d', '1/1']]);
        const sender = new EdgeSenderStream<string>(POLICY);
        sender.openMessage({ ...SEND, audience }, staysAtSend, 0);
        sender.acceptConfirmation('b', { ranges: [[1, 1]] }, 100);
        sender.acceptConfirmation('d', { ranges: [[1, 1]] }, 100);
        const staysNow = new Map([['b', '2/1'], ['c', '1/1']]);
        sender.takeDueWork(staysNow, 1_000);
        sender.takeDueWork(staysNow, 3_000);

        expect(toNames(sender.takeDueWork(staysNow, 7_000).handOvers)).toEqual([['b', 'c']]);
    });

    it('ends well by a confirmation from either way, and only when nobody is missing', () => {
        const sender = new EdgeSenderStream<string>(POLICY);
        sender.openMessage(SEND, STAYS, 0);
        sender.acceptRefusal(1, 1, 0);
        sender.takeDueWork(STAYS, 0);

        expect(sender.acceptServerReceipt(1, ['b'])).toEqual([]);
        expect(sender.acceptConfirmation('c', { ranges: [[1, 1]] }, 100)).toEqual([
            { position: 1, state: 'acknowledged', missing: [] }
        ]);
        expect(sender.acceptServerReceipt(1, ['c'])).toEqual([]);
    });

    it('ends expired and names who left before confirming', () => {
        const sender = new EdgeSenderStream<string>(POLICY);
        sender.openMessage(SEND, STAYS, 0);
        sender.acceptRefusal(1, 1, 0);
        sender.takeDueWork(STAYS, 0);
        sender.acceptServerReceipt(1, ['b']);

        expect(sender.takeDueWork(STAYS, 30_000).ends).toEqual([{ position: 1, state: 'expired', missing: ['c'] }]);
    });
});
