import { describe, expect, it } from 'vitest';

import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import {
    EDGE_DELIVERY_DEFAULT_POLICY,
    type EdgeDeliveryReceiverPolicy
} from '@shared/alm/edge-delivery/edge-delivery-policy.ts';
import { EdgeReceiverLedger } from '@shared/alm/edge-delivery/edge-receiver-ledger.ts';

const START_MS = 10_000;

function createLedger(policy: Partial<EdgeDeliveryReceiverPolicy> = {}): EdgeReceiverLedger {
    return new EdgeReceiverLedger({
        policy: { ...EDGE_DELIVERY_DEFAULT_POLICY.receiver, confirmationHoldMs: 200, ...policy },
        random: () => 0
    });
}

function toCopy(position: number, copy: Partial<EdgeReceiverLedger.Copy> = {}): EdgeReceiverLedger.Copy {
    return {
        roomKey: 'room',
        senderId: 'ann',
        stream: 's',
        position,
        number: 1,
        lowestOpenPosition: 1,
        takesEveryWay: false,
        ...copy
    };
}

describe('the receiver ledger of edge delivery', () => {
    it('confirms the first arrival at once, so a page that closes right after it has confirmed', () => {
        const ledger = createLedger();
        ledger.acceptCopy(toCopy(1), START_MS);

        expect(ledger.getEarliestDueAtMs()).toBe(START_MS);
        expect(ledger.takeDueConfirmations(START_MS + 3)).toEqual([{
            roomKey: 'room',
            statements: [{
                senderId: 'ann',
                stream: 's',
                ranges: [[1, 1]],
                latest: { position: 1, copyNumber: 1, heldMs: 3 },
                asksThrough: undefined
            }],
            takesOtherWay: false
        }]);
        expect(ledger.getEarliestDueAtMs()).toBeUndefined();
    });

    it('holds nothing for a while once the page is about to go, and holds again when it stayed', () => {
        const ledger = createLedger();
        ledger.acceptCopy(toCopy(1), START_MS);
        ledger.takeDueConfirmations(START_MS);
        ledger.acceptCopy(toCopy(2), START_MS + 10);
        expect(ledger.takeHeldConfirmations(START_MS + 20, START_MS + 120)).toHaveLength(1);

        ledger.acceptCopy(toCopy(3), START_MS + 30);
        expect(ledger.takeDueConfirmations(START_MS + 30)).toHaveLength(1);

        ledger.acceptCopy(toCopy(4), START_MS + 120);
        expect(ledger.getEarliestDueAtMs()).toBe(START_MS + 230);
    });

    it('answers all that arrives within the hold after a confirmation in one frame, each sender for itself', () => {
        const ledger = createLedger();
        ledger.acceptCopy(toCopy(1), START_MS);
        ledger.takeDueConfirmations(START_MS);
        ledger.acceptCopy(toCopy(2), START_MS + 50);
        ledger.acceptCopy(toCopy(3), START_MS + 60);
        ledger.acceptCopy(toCopy(7, { senderId: 'bob', stream: 'b' }), START_MS + 70);

        expect(ledger.takeDueConfirmations(START_MS + 199)).toEqual([]);
        const [confirmation] = ledger.takeDueConfirmations(START_MS + 200);
        expect(confirmation!.statements).toMatchObject([
            { senderId: 'ann', ranges: [[1, 3]], latest: { position: 3, heldMs: 140 } },
            { senderId: 'bob', ranges: [[7, 7]], latest: { position: 7, heldMs: 130 } }
        ]);
    });

    it('answers on the other way too only the sender whose copy came every way', () => {
        const ledger = createLedger();
        ledger.acceptCopy(toCopy(1), START_MS);
        ledger.acceptCopy(toCopy(7, { senderId: 'bob', stream: 'b', takesEveryWay: true }), START_MS);

        expect(ledger.takeDueConfirmations(START_MS)).toMatchObject([
            { statements: [{ senderId: 'ann' }], takesOtherWay: false },
            { statements: [{ senderId: 'bob' }], takesOtherWay: true }
        ]);
    });

    it('answers a repeat as it does a first copy, and the other way too when that came every way', () => {
        const ledger = createLedger();
        ledger.acceptCopy(toCopy(1), START_MS);
        ledger.takeDueConfirmations(START_MS);

        ledger.acceptCopy(toCopy(1, { takesEveryWay: true }), START_MS + 50);
        ledger.acceptCopy(toCopy(2), START_MS + 60);

        expect(ledger.takeDueConfirmations(START_MS + 199)).toEqual([]);
        expect(ledger.takeDueConfirmations(START_MS + 200)).toMatchObject([{ statements: [{ ranges: [[1, 2]] }], takesOtherWay: true }]);
        ledger.acceptCopy(toCopy(3), START_MS + 300);
        expect(ledger.takeDueConfirmations(START_MS + 400)).toMatchObject([{ takesOtherWay: false }]);
    });

    it('names the copy that came last, also when that is an older one of the message', () => {
        const ledger = createLedger();
        ledger.acceptCopy(toCopy(1, { number: 2 }), START_MS);
        ledger.acceptCopy(toCopy(1, { number: 1 }), START_MS + 10);

        expect(ledger.takeDueConfirmations(START_MS + 30)).toMatchObject([
            { statements: [{ latest: { position: 1, copyNumber: 1, heldMs: 20 } }] }
        ]);
    });

    it('asks for a gap once it outlasts reordering, and not when the missing copy came meanwhile', () => {
        const ledger = createLedger({ confirmationHoldMs: 5_000 });
        ledger.acceptCopy(toCopy(1), START_MS);
        ledger.takeDueConfirmations(START_MS);
        ledger.acceptCopy(toCopy(3), START_MS + 10);
        ledger.acceptCopy(toCopy(2), START_MS + 60);
        expect(ledger.takeDueConfirmations(START_MS + 400)).toEqual([]);

        ledger.acceptCopy(toCopy(5), START_MS + 500);

        expect(ledger.takeDueConfirmations(START_MS + 599)).toEqual([]);
        expect(ledger.takeDueConfirmations(START_MS + 600)).toMatchObject([
            { statements: [{ ranges: [[1, 3], [5, 5]], asksThrough: 5 }] }
        ]);
        expect(ledger.takeDueConfirmations(START_MS + 1_000)).toEqual([]);
    });

    it('goes on asking for an old gap, such as a cancelled message leaves, and not for what only comes late after it', () => {
        const ledger = createLedger();
        [1, 3].forEach((position) => ledger.acceptCopy(toCopy(position), START_MS));
        ledger.takeDueConfirmations(START_MS + 100);
        ledger.acceptCopy(toCopy(5), START_MS + 1_000);

        expect(ledger.takeDueConfirmations(START_MS + 1_000)).toMatchObject([
            { statements: [{ ranges: [[1, 1], [3, 3], [5, 5]], asksThrough: 3 }] }
        ]);
    });

    it('leaves a gap to the timer of the sender where the page does not ask', () => {
        const ledger = createLedger({ gapAsk: undefined });
        ledger.acceptCopy(toCopy(1), START_MS);
        ledger.acceptCopy(toCopy(3), START_MS);

        expect(ledger.takeDueConfirmations(START_MS + 1_000)).toMatchObject([
            { statements: [{ ranges: [[1, 1], [3, 3]], asksThrough: undefined }] }
        ]);
        expect(ledger.getEarliestDueAtMs()).toBeUndefined();
    });

    it('asks neither for what came before its first message nor for what its sender no longer waits for', () => {
        const ledger = createLedger();
        ledger.acceptCopy(toCopy(5), START_MS);
        ledger.takeDueConfirmations(START_MS);
        ledger.acceptCopy(toCopy(8, { lowestOpenPosition: 8 }), START_MS + 10);

        expect(ledger.takeDueConfirmations(START_MS + 1_000)).toMatchObject([
            { statements: [{ ranges: [[8, 8]], asksThrough: undefined }] }
        ]);
    });

    it('gives up at once what it holds of the second message of a burst, to a page that is about to go', () => {
        const ledger = createLedger({ confirmationHoldMs: 2_000 });
        ledger.acceptCopy(toCopy(1), START_MS);
        expect(ledger.takeDueConfirmations(START_MS)).toMatchObject([{ statements: [{ ranges: [[1, 1]] }] }]);
        ledger.acceptCopy(toCopy(2), START_MS + 50);
        expect(ledger.takeDueConfirmations(START_MS + 60)).toEqual([]);

        expect(ledger.takeHeldConfirmations(START_MS + 60, START_MS + 310)).toMatchObject([
            { statements: [{ senderId: 'ann', ranges: [[1, 2]], latest: { position: 2, heldMs: 10 } }] }
        ]);
        expect(ledger.takeHeldConfirmations(START_MS + 70, START_MS + 320)).toEqual([]);
        expect(ledger.getEarliestDueAtMs()).toBeUndefined();
    });

    it('keeps the newest ranges of a stream that never joins up, as many as one statement may name', () => {
        const ledger = createLedger({ gapAsk: undefined });
        const positions = Array.from({ length: 1_000 }, (_, index) => 2 * index + 1);
        positions.forEach((position) => ledger.acceptCopy(toCopy(position), START_MS));

        const [confirmation] = ledger.takeDueConfirmations(START_MS);
        expect(confirmation!.statements[0]!.ranges)
            .toEqual(positions.slice(-AL_MESSAGE_RESOURCE_LIMITS.repairRanges).map((position) => [position, position]));
    });

    it('keeps the streams heard last when there are more than its bound', () => {
        const ledger = createLedger({ maxStreams: 2 });
        ledger.acceptCopy(toCopy(1), START_MS);
        ledger.acceptCopy(toCopy(1, { senderId: 'bob' }), START_MS);
        ledger.acceptCopy(toCopy(2), START_MS);
        ledger.acceptCopy(toCopy(1, { senderId: 'cat' }), START_MS);

        const [confirmation] = ledger.takeDueConfirmations(START_MS);
        expect(confirmation!.statements.map(({ senderId }) => senderId)).toEqual(['ann', 'cat']);
    });
});
