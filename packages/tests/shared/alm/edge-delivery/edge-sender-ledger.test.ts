import { describe, expect, it, vi } from 'vitest';

import {
    EDGE_DELIVERY_DEFAULT_POLICY,
    type EdgeDeliverySenderPolicy
} from '@shared/alm/edge-delivery/edge-delivery-policy.ts';
import { EdgeSenderLedger } from '@shared/alm/edge-delivery/edge-sender-ledger.ts';

const START_MS = 10_000;
const ROOM = ['ann', 'bob', 'cat'];
/** No hold, so that a copy waits its resend wait alone. */
const POLICY: EdgeDeliverySenderPolicy = { ...EDGE_DELIVERY_DEFAULT_POLICY.sender, confirmationHoldMs: 0 };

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
        latest: { position: ranges.at(-1)?.[1] ?? 1, heldMs: 0 },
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
    return opened;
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
            endsAtMs: START_MS + 8_000
        }]);
        expect(last).toEqual([{
            msgId: 'm1',
            message: 'm1',
            confirmed: ROOM,
            missing: [],
            openFrameIds: ['frame-1'],
            hasFallback: false,
            isSaved: false,
            endsAtMs: START_MS + 8_000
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
        expect(ledger.getEarliestDueAtMs()).toBe(START_MS + 3_500);
    });

    it('ends its part 8 s after the send and names who did not confirm, in time for a fallback carrier', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1'), START_MS);
        ledger.acceptStatement('bob', toStatement([[1, 1]]), START_MS + 20);
        const ends = [500, 1_500, 3_500, 7_500, 7_999].flatMap((afterMs) => ledger.takeDueWork(everybodyIsPresent, START_MS + afterMs).unconfirmed);

        expect(ends).toEqual([]);
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 8_000).unconfirmed).toEqual([
            {
                msgId: 'm1',
                message: 'm1',
                confirmed: ['bob'],
                missing: ['ann', 'cat'],
                openFrameIds: ['frame-5'],
                hasFallback: false,
                isSaved: false,
                endsAtMs: START_MS + 8_000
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
        expect(ledger.getEarliestDueAtMs()).toBe(START_MS + 760);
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
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 500).copies)
            .toMatchObject([{ frameId: 'frame-3', recipients: ['bob'], replacedFrameIds: ['frame-1'] }]);
        expect(ledger.readReceipt('m1')!.openFrameIds).toEqual(['frame-2', 'frame-3']);
    });

    it('answers those who ask for a gap with one shared copy, each once', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1'), START_MS);
        open(ledger, toSend('m2'), START_MS + 100);

        ledger.acceptStatement('ann', toStatement([[2, 2]], { asksThrough: 2 }), START_MS + 200);
        ledger.acceptStatement('bob', toStatement([[2, 2]], { asksThrough: 2 }), START_MS + 220);
        const answer = ledger.takeDueWork(everybodyIsPresent, START_MS + 250).copies;
        expect(answer).toMatchObject([{ msgId: 'm1', number: 2, recipients: ['ann', 'bob'] }]);

        ledger.acceptStatement('ann', toStatement([[2, 2]], { asksThrough: 2 }), START_MS + 260);
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 499).copies).toEqual([]);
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

        ledger.takeDueWork(readRoomSessionIds, START_MS + 500);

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

        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 300).copies).toEqual([]);
    });

    it('waits as long as the measured round trip says, without the time a confirmation was held', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['ann'] }), START_MS);
        ledger.acceptStatement(
            'ann',
            toStatement([[1, 1]], { latest: { position: 1, heldMs: 2_000 } }),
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

    it('measures a recipient by the one copy that went to it, whatever copies went to others', () => {
        const ledger = createLedger({ resendWait: { initialMs: 1_000, minMs: 100, maxMs: 10_000 } });
        open(ledger, toSend('m1'), START_MS);
        ledger.acceptRefusal('m1', 1, START_MS);
        ledger.takeDueWork(() => new Set(['ann', 'bob']), START_MS + 250);

        ledger.acceptStatement('ann', toStatement([[1, 1]]), START_MS + 650);
        ledger.acceptStatement('bob', toStatement([[1, 1]]), START_MS + 650);
        ledger.acceptStatement('cat', toStatement([[1, 1]]), START_MS + 700);
        open(ledger, toSend('m2', { audience: ['ann'] }), START_MS + 1_000);

        // 400 ms from its own copy, and four times half of it.
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 1_000 + 1_199).copies).toEqual([]);
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 1_000 + 1_200).copies).toMatchObject([{ msgId: 'm2' }]);
    });

    it('never waits longer than 2 s for a confirmation', () => {
        const ledger = createLedger();
        open(ledger, toSend('m1', { audience: ['ann'] }), START_MS);
        const copies = [500, 1_500, 3_500, 5_500, 7_500].flatMap((afterMs) => ledger.takeDueWork(everybodyIsPresent, START_MS + afterMs).copies);

        expect(copies.map(({ number }) => number)).toEqual([2, 3, 4, 5, 6]);
    });

    it('opens a send of the page before this one for those alone who had not confirmed, past its own bounds', () => {
        const ledger = createLedger({ maxOpenMessages: 1 });
        open(ledger, toSend('m1'), START_MS);

        const copy = ledger.resumeSend(toSend('before', { endAfterMs: 3_000 }), ['ann', 'cat'], START_MS);

        expect(copy).toMatchObject({ msgId: 'before', position: 2, recipients: ['bob'] });
        expect(ledger.takeDueWork(everybodyIsPresent, START_MS + 500).copies).toMatchObject([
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
