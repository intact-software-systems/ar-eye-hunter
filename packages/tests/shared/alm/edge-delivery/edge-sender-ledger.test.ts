import { describe, expect, it, vi } from 'vitest';

import {
    EDGE_DELIVERY_DEFAULT_POLICY,
    type EdgeDeliverySenderPolicy
} from '@shared/alm/edge-delivery/edge-delivery-policy.ts';
import { EdgeSenderLedger } from '@shared/alm/edge-delivery/edge-sender-ledger.ts';

const START_MS = 10_000;
const ROOM = ['ann', 'bob', 'cat'];
/** No hold, so that a copy waits its resend wait alone, which has room here to double. */
const POLICY: EdgeDeliverySenderPolicy = {
    ...EDGE_DELIVERY_DEFAULT_POLICY.sender,
    resendWait: { initialMs: 2_000, minMs: 500, maxMs: 4_000 },
    standstillMs: 4_000,
    confirmationHoldMs: 0
};

/** What a page that is later than 2 s for a send does as shipped. */
const SHIPPED_WAITS = {
    resendWait: EDGE_DELIVERY_DEFAULT_POLICY.sender.resendWait,
    standstillMs: EDGE_DELIVERY_DEFAULT_POLICY.sender.standstillMs
};

function createLedger(policy: Partial<EdgeDeliverySenderPolicy> = {}): EdgeSenderLedger<string> {
    let streams = 0;
    let frames = 0;
    return new EdgeSenderLedger({
        policy: { ...POLICY, ...policy },
        newStreamId: () => `stream-${streams += 1}`,
        newFrameId: () => `frame-${frames += 1}`
    });
}

function toSend(msgId: string, send: Partial<EdgeSenderLedger.Send<string>> = {}): EdgeSenderLedger.Send<string> {
    return {
        msgId,
        message: msgId,
        streamKey: 'room',
        audience: ROOM,
        byteLength: 100,
        endAfterMs: 8_000,
        isSaved: false,
        expiresAtMs: START_MS + 30_000,
        hasFallback: false,
        ...send
    };
}

function toStatement(
    ranges: EdgeSenderLedger.Statement['ranges'],
    statement: Partial<EdgeSenderLedger.Statement> = {}
): EdgeSenderLedger.Statement {
    return {
        stream: 'stream-1',
        ranges,
        latest: { position: ranges.at(-1)?.[1] ?? 1, copyNumber: 1, heldMs: 0 },
        asksThrough: undefined,
        ...statement
    };
}

/** Opens a send that the carrier takes at once. */
function open(
    ledger: EdgeSenderLedger<string>,
    send: EdgeSenderLedger.Send<string>,
    nowMs: number
): ReturnType<EdgeSenderLedger<string>['openSend']> {
    const opened = ledger.openSend(send, nowMs);
    ledger.acceptAdmission(send.msgId);
    ledger.acceptDeparture({ msgId: send.msgId, number: 1 }, nowMs);
    return opened;
}

/** Opens a send to `recipient` alone, which confirms its first copy `roundTripMs` later. */
function measure(ledger: EdgeSenderLedger<string>, recipient: string, { sentAtMs, roundTripMs }: { sentAtMs: number; roundTripMs: number; }): void {
    const { stream, position } = open(ledger, toSend(`${recipient}-${sentAtMs}`, { audience: [recipient], expiresAtMs: Infinity }), sentAtMs).right!;
    ledger.acceptStatement(recipient, toStatement([[position, position]], { stream }), sentAtMs + roundTripMs);
}

/** How long the ledger would wait now for a confirmation of `recipient`. */
function readWaitMs(ledger: EdgeSenderLedger<string>, recipient: string, nowMs: number): number {
    open(ledger, toSend('probe', { audience: [recipient], expiresAtMs: Infinity }), nowMs);
    const waitMs = ledger.getEarliestDueAtMs()! - nowMs;
    ledger.withdrawSend('probe');
    return waitMs;
}

const everybodyIsPresent = () => undefined;

describe('the sender ledger of edge delivery', () => {
    it('numbers the sends of one audience in one stream and those of another audience in their own', () => {
        const ledger = createLedger();

        const copies = [
            open(ledger, toSend('m1'), START_MS),
            open(ledger, toSend('to-ann', { streamKey: 'ann', audience: ['ann'] }), START_MS),
            open(ledger, toSend('m2'), START_MS)
        ].map((opened) => opened.right!);

        expect(copies.map(({ stream, position }) => [stream, position])).toEqual([
            ['stream-1', 1],
            ['stream-2', 1],
            ['stream-1', 2]
        ]);
    });

    it('names after each statement who confirmed and who is missing, and ends with the last', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1'), START_MS);

        const first = ledger.acceptStatement('bob', toStatement([[1, 1]]), START_MS + 20);
        ledger.acceptStatement('ann', toStatement([[1, 1]]), START_MS + 30);
        const last = ledger.acceptStatement('cat', toStatement([[1, 1]]), START_MS + 40);

        expect(first).toEqual([{
            msgId: 'm1',
            message: 'm1',
            confirmed: ['bob'],
            missing: ['ann', 'cat'],
            openFrameIds: ['frame-1'],
            hasFallback: false,
            isSaved: false,
            endsAtMs: START_MS + 8_000,
            endAfterMs: 8_000
        }]);
        expect(last).toEqual([{
            msgId: 'm1',
            message: 'm1',
            confirmed: ROOM,
            missing: [],
            openFrameIds: ['frame-1'],
            hasFallback: false,
            isSaved: false,
            endsAtMs: START_MS + 8_000,
            endAfterMs: 8_000
        }]);
        expect(ledger.readReceipt('m1')).toBeUndefined();
        expect(ledger.getEarliestDueAtMs()).toBeUndefined();
    });

    it('takes nothing for a confirmation from a session outside the audience or of another stream', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1'), START_MS);

        expect(ledger.acceptStatement('eve', toStatement([[1, 1]]), START_MS + 20)).toEqual([]);
        expect(ledger.acceptStatement('ann', toStatement([[1, 1]], { stream: 'older' }), START_MS + 20)).toEqual([]);
        expect(ledger.readReceipt('m1')?.missing).toEqual(ROOM);
    });

    it('sends again only to who is missing and in the room, and doubles the wait after each miss', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1'), START_MS);
        ledger.acceptStatement('ann', toStatement([[1, 1]]), START_MS + 20);

        expect(ledger.getEarliestDueAtMs()).toBe(START_MS + 500);
        const second = ledger.takeDueWork(() => new Set(['bob']), START_MS + 500);
        expect(second.copies).toMatchObject([{ msgId: 'm1', number: 2, position: 1, recipients: ['bob'] }]);
        expect(ledger.getEarliestDueAtMs()).toBe(START_MS + 1_500);
        const third = ledger.takeDueWork(everybodyIsPresent, START_MS + 1_500);
        expect(third.copies).toMatchObject([{ number: 3, recipients: ['bob', 'cat'] }]);
    });

    it('ends its part 8 s after the send and names who did not confirm, in time for a fallback carrier', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1'), START_MS);
        ledger.acceptStatement('bob', toStatement([[1, 1]]), START_MS + 20);
        const ends = [2_000, 6_000, 7_999].flatMap((afterMs) => ledger.takeDueWork(everybodyIsPresent, START_MS + afterMs).unconfirmed);

        expect(ends).toEqual([]);
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 8_000).unconfirmed).toEqual([
            {
                msgId: 'm1',
                message: 'm1',
                confirmed: ['bob'],
                missing: ['ann', 'cat'],
                openFrameIds: ['frame-3'],
                hasFallback: false,
                isSaved: false,
                endsAtMs: START_MS + 8_000,
                endAfterMs: 8_000
            }
        ]);
        expect(ledger.readReceipt('m1')).toBeUndefined();
    });

    it('forgets a send at its own deadline without an end of its own, which every observer reads by itself', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { expiresAtMs: START_MS + 2_000 }), START_MS);

        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 2_000)).toMatchObject({ copies: [], unconfirmed: [], expired: [{ msgId: 'm1' }] });
        expect(ledger.readReceipt('m1')).toBeUndefined();
    });

    it('offers a refused copy again soon, and takes no notice of the refusal of an older copy', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1'), START_MS);
        ledger.acceptRefusal('m1', 1, START_MS + 10);

        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 260).copies).toMatchObject([{ number: 2 }]);
        ledger.acceptRefusal('m1', 1, START_MS + 270);
        expect(ledger.getEarliestDueAtMs()).toBe(START_MS + 2_260);
    });

    it.each([1, 2])('answers an ask after %i next hops refused the first copy, which counts as one that never left', (refusals) => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['ann'] }), START_MS);
        Array.from({ length: refusals }, () => ledger.acceptRefusal('m1', 1, START_MS));
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 250).copies).toMatchObject([{ number: 2 }]);

        ledger.acceptStatement('ann', toStatement([[2, 2]], { asksThrough: 2 }), START_MS + 300);

        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 350).copies).toMatchObject([{ number: 3 }]);
    });

    it('replaces an older copy only once every recipient that still owes it is named in a newer one', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['ann', 'bob'] }), START_MS);
        ledger.acceptStatement('ann', toStatement([[2, 2]], { asksThrough: 2 }), START_MS + 100);

        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 150).copies)
            .toMatchObject([{ frameId: 'frame-2', recipients: ['ann'], replacedFrameIds: [] }]);
        expect(ledger.readReceipt('m1')!.openFrameIds).toEqual(['frame-1', 'frame-2']);
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 2_000).copies)
            .toMatchObject([{ frameId: 'frame-3', recipients: ['bob'], replacedFrameIds: ['frame-1'] }]);
        expect(ledger.readReceipt('m1')!.openFrameIds).toEqual(['frame-2', 'frame-3']);
    });

    it('answers those who ask for a gap with one shared copy, each once', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['ann', 'bob'] }), START_MS);
        open(ledger, toSend('m2', { audience: ['ann', 'bob'] }), START_MS + 100);

        ledger.acceptStatement('ann', toStatement([[2, 2]], { asksThrough: 2 }), START_MS + 200);
        ledger.acceptStatement('bob', toStatement([[2, 2]], { asksThrough: 2 }), START_MS + 220);
        const answer = ledger.takeDueWork(everybodyIsPresent, START_MS + 250).copies;
        expect(answer).toMatchObject([{ msgId: 'm1', number: 2, recipients: ['ann', 'bob'] }]);

        ledger.acceptStatement('ann', toStatement([[2, 2]], { asksThrough: 2 }), START_MS + 260);
        // The next is the timer's: m2 was confirmed after 100 ms, so the shortest wait after the copy.
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 749).copies).toEqual([]);
    });

    it('sends the third copy that leaves for a recipient every way, whatever copies others got, and no other', () => {
        const ledger = createLedger({ resendWait: { initialMs: 1_000, minMs: 1_000, maxMs: 1_000 } });
        open(ledger, toSend('m1', { audience: ['ann', 'bob'] }), START_MS);
        ledger.acceptStatement('bob', toStatement([[2, 2]], { asksThrough: 2 }), START_MS + 200);
        const copies = [250, 1_000, 1_250, 2_000, 2_250, 3_000, 3_250]
            .flatMap((afterMs) => ledger.takeDueWork(everybodyIsPresent, START_MS + afterMs).copies);

        expect(copies.map(({ recipients, takesEveryWay }) => [recipients.join(), takesEveryWay])).toEqual([
            ['bob', false],
            ['ann', false],
            ['bob', true],
            ['ann', true],
            ['bob', false],
            ['ann', false],
            ['bob', false]
        ]);
    });

    it('asks once for a message who is in the room, however many recipients are due, and for none that is not due', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1'), START_MS);
        open(ledger, toSend('m2'), START_MS + 300);
        const readRoomSessionIds = vi.fn(() => new Set(ROOM));

        ledger.takeDueWork(readRoomSessionIds, START_MS + 2_000);

        expect(readRoomSessionIds.mock.calls).toEqual([['m1']]);
    });

    it('sends nothing for a copy that is missing above what the recipient asks for, as it may only come late', () => {
        const ledger = createLedger();
        ['m1', 'm2', 'm3', 'm4'].forEach((msgId) => open(ledger, toSend(msgId), START_MS));
        ledger.closeSend('m1');

        ledger.acceptStatement('ann', toStatement([[2, 2], [4, 4]], { asksThrough: 2 }), START_MS + 100);

        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 499).copies).toEqual([]);
    });

    it('sends nothing for a gap that did not name the asker', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['bob'] }), START_MS);
        open(ledger, toSend('m2'), START_MS);

        ledger.acceptStatement('ann', toStatement([[2, 2]], { asksThrough: 2 }), START_MS + 200);

        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 499).copies).toEqual([]);
    });

    it('waits as long as the measured round trip says, without the time a confirmation was held', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['ann'] }), START_MS);
        ledger.acceptStatement(
            'ann',
            toStatement([[1, 1]], { latest: { position: 1, copyNumber: 1, heldMs: 2_000 } }),
            START_MS + 2_400
        );
        open(ledger, toSend('m2', { audience: ['ann'] }), START_MS + 3_000);

        // 400 ms and four times half of it.
        expect(ledger.getEarliestDueAtMs()).toBe(START_MS + 3_000 + 1_200);
    });

    it('states the lowest position that is still open, past those another carrier took over', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1'), START_MS);
        expect(open(ledger, toSend('m2'), START_MS).right!.lowestOpenPosition).toBe(1);

        ledger.closeSend('m1');

        expect(open(ledger, toSend('m3'), START_MS).right!.lowestOpenPosition).toBe(2);
    });

    it('gives the position of a send that the carrier did not take to the next, unless a later one is out', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1'), START_MS);
        open(ledger, toSend('m2'), START_MS);

        ledger.withdrawSend('m2');
        expect(ledger.readReceipt('m2')).toBeUndefined();
        expect(open(ledger, toSend('m3'), START_MS).right!.position).toBe(2);

        ledger.withdrawSend('m1');
        expect(open(ledger, toSend('m4'), START_MS).right!.position).toBe(3);
    });

    it('measures the round trip of the copy that a confirmation names, also of one before the last', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['ann', 'bob'] }), START_MS);
        ledger.takeDueWork(everybodyIsPresent, START_MS + 2_000);

        ledger.acceptStatement('ann', toStatement([[1, 1]], { latest: { position: 1, copyNumber: 1, heldMs: 0 } }), START_MS + 2_100);
        ledger.acceptStatement('bob', toStatement([[1, 1]], { latest: { position: 1, copyNumber: 2, heldMs: 0 } }), START_MS + 2_300);

        // 2,100 ms and four times half of it, past the longest wait; 300 ms and four times half of it.
        expect(readWaitMs(ledger, 'ann', START_MS + 3_000)).toBe(4_000);
        expect(readWaitMs(ledger, 'bob', START_MS + 3_000)).toBe(900);
    });

    it.each([0, 3, 1.5, -1])('learns nothing from a confirmation that names copy %d of a message that went twice', (copyNumber) => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['ann'] }), START_MS);
        ledger.takeDueWork(everybodyIsPresent, START_MS + 2_000);

        const receipts = ledger.acceptStatement('ann', toStatement([[1, 1]], { latest: { position: 1, copyNumber, heldMs: 0 } }), START_MS + 2_100);

        expect(receipts).toMatchObject([{ confirmed: ['ann'], missing: [] }]);
        expect(readWaitMs(ledger, 'bob', START_MS + 3_000)).toBe(2_000);
    });

    it('learns nothing from a confirmation that was held longer than its copy is out', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['ann'] }), START_MS);

        ledger.acceptStatement('ann', toStatement([[1, 1]], { latest: { position: 1, copyNumber: 1, heldMs: 500 } }), START_MS + 400);

        expect(readWaitMs(ledger, 'ann', START_MS + 1_000)).toBe(2_000);
    });

    it('waits for a newcomer as the round trips to the others say, and 2 s before the page measured any', () => {
        const ledger = createLedger();
        expect(readWaitMs(ledger, 'dan', START_MS)).toBe(2_000);

        measure(ledger, 'ann', { sentAtMs: START_MS, roundTripMs: 20 });
        measure(ledger, 'bob', { sentAtMs: START_MS + 1_000, roundTripMs: 30 });

        expect(readWaitMs(ledger, 'dan', START_MS + 2_000)).toBe(500);
    });

    it('waits for a newcomer that missed a copy as long as its miss or the others say, whichever is longer', () => {
        const ledger = createLedger({ resendWait: { initialMs: 1_000, minMs: 500, maxMs: 4_000 } });
        open(ledger, toSend('m1', { audience: ['dan'] }), START_MS);
        ledger.takeDueWork(everybodyIsPresent, START_MS + 1_000);
        ledger.closeSend('m1');

        measure(ledger, 'ann', { sentAtMs: START_MS + 1_000, roundTripMs: 20 });
        expect(readWaitMs(ledger, 'dan', START_MS + 2_000)).toBe(1_000);

        measure(ledger, 'ann', { sentAtMs: START_MS + 3_000, roundTripMs: 2_000 });
        expect(readWaitMs(ledger, 'dan', START_MS + 6_000)).toBeGreaterThan(2_000);
    });

    it('waits shortly again once a slow network is fast, for the recipients it knows and for a newcomer', () => {
        const ledger = createLedger();
        for (let index = 0; index < 20; index += 1) {
            measure(ledger, 'ann', { sentAtMs: START_MS + index * 1_000, roundTripMs: 3_000 });
        }
        const fastFromMs = START_MS + 30_000;
        expect(readWaitMs(ledger, 'ann', fastFromMs)).toBeGreaterThan(3_000);

        for (let index = 0; index < 31; index += 1) {
            measure(ledger, 'ann', { sentAtMs: fastFromMs + index * 100, roundTripMs: 20 });
        }

        expect(readWaitMs(ledger, 'ann', fastFromMs + 10_000)).toBe(500);
        expect(readWaitMs(ledger, 'dan', fastFromMs + 10_000)).toBe(500);
    });

    it('takes back the longer wait after misses with the confirmation of a later copy', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['ann'] }), START_MS);
        ledger.takeDueWork(everybodyIsPresent, START_MS + 2_000);
        ledger.takeDueWork(everybodyIsPresent, START_MS + 6_000);

        ledger.acceptStatement('ann', toStatement([[1, 1]], { latest: { position: 1, copyNumber: 3, heldMs: 0 } }), START_MS + 6_020);

        expect(readWaitMs(ledger, 'ann', START_MS + 7_000)).toBe(500);
    });

    it('measures a recipient by the copy that went to it, whatever copies went to others', () => {
        const ledger = createLedger({ resendWait: { initialMs: 1_000, minMs: 100, maxMs: 10_000 } });
        open(ledger, toSend('m1'), START_MS);
        ledger.acceptRefusal('m1', 1, START_MS);
        ledger.takeDueWork(() => new Set(['ann', 'bob']), START_MS + 250);

        const latest = { position: 1, copyNumber: 2, heldMs: 0 };
        ledger.acceptStatement('ann', toStatement([[1, 1]], { latest }), START_MS + 650);
        ledger.acceptStatement('bob', toStatement([[1, 1]], { latest }), START_MS + 650);
        ledger.acceptStatement('cat', toStatement([[1, 1]]), START_MS + 700);
        open(ledger, toSend('m2', { audience: ['ann'] }), START_MS + 1_000);

        // 400 ms from its own copy, and four times half of it.
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 1_000 + 1_199).copies).toEqual([]);
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 1_000 + 1_200).copies).toMatchObject([{ msgId: 'm2' }]);
    });

    it('never waits longer than 4 s for a confirmation', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['ann'], endAfterMs: 20_000 }), START_MS);
        const copies = [2_000, 6_000, 10_000, 14_000, 18_000].flatMap((afterMs) => ledger.takeDueWork(everybodyIsPresent, START_MS + afterMs).copies);

        expect(copies.map(({ number }) => number)).toEqual([2, 3, 4, 5, 6]);
    });

    it('sends one more copy, and no second, in the 8 s of a message to a recipient with the longest wait', () => {
        const ledger = createLedger();
        measure(ledger, 'ann', { sentAtMs: START_MS, roundTripMs: 3_000 });
        const sentAtMs = START_MS + 5_000;
        open(ledger, toSend('m1', { audience: ['ann'] }), sentAtMs);
        const due = [3_999, 4_000, 7_999, 8_000].map((afterMs) => ledger.takeDueWork(everybodyIsPresent, sentAtMs + afterMs));

        expect(due.map(({ copies }) => copies.length)).toEqual([0, 1, 0, 0]);
        expect(due.at(-1)!.unconfirmed).toMatchObject([{ msgId: 'm1', missing: ['ann'] }]);
    });

    describe('on the first message of a page, which has measured nothing before', () => {
        it('goes again soon to who is missing once the others confirm quickly', () => {
            const ledger = createLedger();
            open(ledger, toSend('m1'), START_MS);
            ledger.acceptStatement('ann', toStatement([[1, 1]]), START_MS + 60);

            expect(ledger.getEarliestDueAtMs()).toBe(START_MS + 500);
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 500).copies).toMatchObject([{ recipients: ['bob', 'cat'] }]);
        });

        it('offers a copy that the carrier refused again after its own time, whatever the page measures meanwhile', () => {
            const ledger = createLedger();
            open(ledger, toSend('m1', { audience: ['ann'] }), START_MS);
            open(ledger, toSend('m2', { audience: ['bob'] }), START_MS);
            ledger.acceptRefusal('m2', 1, START_MS + 50);
            ledger.acceptStatement('ann', toStatement([[1, 1]]), START_MS + 60);

            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 299).copies).toEqual([]);
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 300).copies).toMatchObject([{ msgId: 'm2', recipients: ['bob'] }]);
        });

        it('waits longer for the others once the first confirmation shows that the network is slow', () => {
            const ledger = createLedger();
            open(ledger, toSend('m1'), START_MS);
            ledger.acceptStatement('ann', toStatement([[1, 1]]), START_MS + 1_100);

            // Three times the one round trip that the page knows.
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 3_299).copies).toEqual([]);
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 3_300).copies).toMatchObject([{ recipients: ['bob', 'cat'] }]);
        });
    });

    describe('while no copy has left the page', () => {
        it('waits for the confirmations from the time the first copy leaves', () => {
            const ledger = createLedger();
            ledger.openSend(toSend('m1', { audience: ['ann'] }), START_MS);
            ledger.acceptAdmission('m1');
            ledger.takeDueWork(everybodyIsPresent, START_MS + 2_000);

            ledger.acceptDeparture({ msgId: 'm1', number: 2 }, START_MS + 5_900);

            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 7_899).copies).toEqual([]);
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 7_900).copies).toMatchObject([{ number: 3 }]);
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 13_899).unconfirmed).toEqual([]);
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 13_900).unconfirmed).toMatchObject([{ missing: ['ann'] }]);
        });

        it('waits for the answer to a later copy from the time that one leaves for its first neighbour', () => {
            const ledger = createLedger();
            open(ledger, toSend('m1', { audience: ['ann'], endAfterMs: 20_000 }), START_MS);
            ledger.takeDueWork(everybodyIsPresent, START_MS + 2_000);

            ledger.acceptDeparture({ msgId: 'm1', number: 2 }, START_MS + 5_900);
            ledger.acceptDeparture({ msgId: 'm1', number: 2 }, START_MS + 7_000);

            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 7_899).copies).toEqual([]);
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 7_900).copies).toMatchObject([{ number: 3 }]);
        });

        it('measures the round trip of a copy that waited for its channel from the time it left', () => {
            const ledger = createLedger();
            ledger.openSend(toSend('m1', { audience: ['ann'] }), START_MS);
            ledger.acceptAdmission('m1');
            ledger.acceptDeparture({ msgId: 'm1', number: 1 }, START_MS + 1_900);
            ledger.acceptStatement('ann', toStatement([[1, 1]]), START_MS + 1_920);

            expect(readWaitMs(ledger, 'ann', START_MS + 3_000)).toBe(500);
        });

        it('keeps what it passes over of a standstill for the time after that', () => {
            const ledger = createLedger(SHIPPED_WAITS);
            ledger.openSend(toSend('m1'), START_MS);
            ledger.acceptAdmission('m1');
            ledger.takeDueWork(everybodyIsPresent, START_MS + 6_000);
            ledger.takeDueWork(everybodyIsPresent, START_MS + 12_000);
            ledger.acceptDeparture({ msgId: 'm1', number: 3 }, START_MS + 12_010);

            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 29_000).unconfirmed).toEqual([]);
        });
    });

    describe('on a page that stood still', () => {
        it('sends nothing at waking, then only to who is still missing, and ends as much later', () => {
            const ledger = createLedger();
            open(ledger, toSend('m1', { endAfterMs: 11_000 }), START_MS);

            const atWaking = ledger.takeDueWork(everybodyIsPresent, START_MS + 20_000);
            ledger.acceptStatement('ann', toStatement([[1, 1]]), START_MS + 20_010);
            ledger.acceptStatement('bob', toStatement([[1, 1]]), START_MS + 20_020);
            const afterAnotherWait = ledger.takeDueWork(everybodyIsPresent, START_MS + 22_000);

            expect(atWaking).toMatchObject({ copies: [], unconfirmed: [] });
            expect(afterAnotherWait.copies.map(({ recipients }) => recipients)).toEqual([['cat']]);
            // It had gone 2 s without an answer before the standstill counts, so 9 of its 11 s are left.
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 28_999).unconfirmed).toEqual([]);
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 29_000).unconfirmed).toMatchObject([{ missing: ['cat'] }]);
        });

        it('hears first what came meanwhile of a message whose time was almost over', () => {
            const ledger = createLedger();
            open(ledger, toSend('m1', { endAfterMs: 2_000 }), START_MS);

            const atWaking = ledger.takeDueWork(everybodyIsPresent, START_MS + 20_000);
            ROOM.forEach((recipient) => ledger.acceptStatement(recipient, toStatement([[1, 1]]), START_MS + 20_010));

            expect(atWaking.unconfirmed).toEqual([]);
            expect(ledger.hasEnded('m1')).toBe(true);
        });

        it('passes over such a time once when another carrier can take the message, and never for a send that goes on after a reload', () => {
            const ledger = createLedger();
            open(ledger, toSend('m1', { hasFallback: true, expiresAtMs: START_MS + 300_000 }), START_MS);
            ledger.resumeSend({ ...toSend('before', { hasFallback: true }), confirmed: [], isTimeRunning: true }, START_MS);
            ledger.resumeSend({ ...toSend('alone'), confirmed: [], isTimeRunning: true }, START_MS);

            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 20_000).unconfirmed.map(({ msgId }) => msgId)).toEqual(['before']);
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 40_000).unconfirmed.map(({ msgId }) => msgId)).toEqual(['m1']);
        });

        it('sends again 2 s after waking to who did not confirm, also to one whose confirmations take long', () => {
            const ledger = createLedger(SHIPPED_WAITS);
            measure(ledger, 'ann', { sentAtMs: START_MS, roundTripMs: 3_000 });
            open(ledger, toSend('m1', { audience: ['ann'], expiresAtMs: START_MS + 70_000 }), START_MS + 10_000);

            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 30_000)).toMatchObject({ copies: [], unconfirmed: [] });
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 32_000)).toMatchObject({ copies: [{ msgId: 'm1' }], unconfirmed: [] });
        });

        it('names a send whose times moved once, also when it stood still twice in a row and is due', () => {
            const ledger = createLedger(SHIPPED_WAITS);
            open(ledger, toSend('m1'), START_MS);

            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 6_000).movedMsgIds).toEqual(['m1']);
            expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 12_000)).toMatchObject({ movedMsgIds: ['m1'], copies: [{ msgId: 'm1' }] });
        });

        it('goes on sending over this carrier alone when every timer is that late', () => {
            const ledger = createLedger();
            open(ledger, toSend('m1', { expiresAtMs: START_MS + 60_000 }), START_MS);

            let copies = 0;
            let nowMs = START_MS;
            while (ledger.getEarliestDueAtMs() !== undefined) {
                nowMs = ledger.getEarliestDueAtMs()! + 5_000;
                const work = ledger.takeDueWork(everybodyIsPresent, nowMs);
                copies += work.copies.length;
                expect(work.unconfirmed).toEqual([]);
            }

            expect(copies).toBeGreaterThan(2);
            expect(nowMs).toBeLessThanOrEqual(START_MS + 65_000);
        });

        it('names who is missing before the message\'s deadline when the page stands still at irregular times', () => {
            const ledger = createLedger(SHIPPED_WAITS);
            open(ledger, toSend('m1', { hasFallback: true }), START_MS);

            let wakesAtMs = START_MS;
            const unconfirmed: EdgeSenderLedger.Receipt<string>[] = [];
            for (const [frozenMs, runsMs] of [[6_000, 1_000], [8_000, 750], [5_250, 1_500]] as const) {
                wakesAtMs += frozenMs;
                for (let nowMs = wakesAtMs; nowMs <= wakesAtMs + runsMs; nowMs += 50) {
                    unconfirmed.push(...ledger.takeDueWork(everybodyIsPresent, nowMs).unconfirmed);
                }
                wakesAtMs += runsMs;
            }

            expect(unconfirmed).toMatchObject([{ msgId: 'm1', missing: ROOM }]);
        });

        it.each([{ lateMs: 3_000 }, { lateMs: 5_000 }])(
            'names who is missing long before the message\'s deadline, after one more copy, when every timer is $lateMs ms late',
            ({ lateMs }) => {
                const ledger = createLedger();
                open(ledger, toSend('m1', { expiresAtMs: START_MS + 300_000, hasFallback: true }), START_MS);

                let copies = 0;
                let nowMs = START_MS;
                let missing: readonly string[] = [];
                while (missing.length === 0 && nowMs < START_MS + 300_000) {
                    nowMs = ledger.getEarliestDueAtMs()! + lateMs;
                    const work = ledger.takeDueWork(everybodyIsPresent, nowMs);
                    copies += work.copies.length;
                    missing = work.unconfirmed.flatMap((receipt) => receipt.missing);
                }

                expect(copies).toBe(1);
                expect(missing).toEqual(ROOM);
                expect(nowMs).toBeLessThan(START_MS + 25_000);
            }
        );
    });

    it('opens a send of the page before this one for those alone who had not confirmed, past its own bounds', () => {
        const ledger = createLedger({ maxOpenMessages: 1 });
        open(ledger, toSend('m1'), START_MS);

        const resumed = { ...toSend('before', { endAfterMs: 3_000 }), confirmed: ['ann', 'cat'], isTimeRunning: true };
        const copy = ledger.resumeSend(resumed, START_MS);

        expect(copy).toMatchObject({ msgId: 'before', position: 2, recipients: ['bob'] });
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 2_000).copies).toMatchObject([
            { msgId: 'm1', recipients: ROOM },
            { msgId: 'before', recipients: ['bob'] }
        ]);
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 3_000).unconfirmed).toMatchObject([
            { msgId: 'before', confirmed: ['ann', 'cat'], missing: ['bob'] }
        ]);
    });

    it('refuses a send past its bound in number or in bytes, and drops nothing that is open', () => {
        const byNumber = createLedger({ maxOpenMessages: 1 });
        open(byNumber, toSend('m1'), START_MS);
        const byBytes = createLedger({ maxOpenBytes: 150 });
        open(byBytes, toSend('m1'), START_MS);

        expect(open(byNumber, toSend('m2'), START_MS).left).toBe('admissions');
        expect(open(byBytes, toSend('m2'), START_MS).left).toBe('bytes');
        expect(byBytes.readReceipt('m1')).toBeDefined();
        byBytes.closeSend('m1');
        expect(open(byBytes, toSend('m2'), START_MS).right).toBeDefined();
    });
});
