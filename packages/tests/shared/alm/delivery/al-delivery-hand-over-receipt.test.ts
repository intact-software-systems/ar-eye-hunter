import {
    createInitialALDeliveryLifecycle,
    type ALDeliveryLifecycle,
    type ALDeliverySettlement
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { computeALDeliveryLifecycle } from '@shared/alm/delivery/compute-al-delivery-lifecycle.ts';
import { describe, expect, it } from 'vitest';

const MSG_ID = 'msg-1';
const TRACE_ID = 'trace-handed-over';
const AT_MS = 2_000;

describe('the receipt of a message handed over for its missing recipients (D1440)', () => {
    const toHandedOver = () =>
        [
            toReceiverReceipt(['b', 'c'], false),
            {
                kind: 'carrier-fallback' as const,
                msgId: MSG_ID,
                traceId: TRACE_ID,
                carrier: 'rtc' as const,
                atMs: AT_MS,
                to: 'ws' as const,
                reason: 'receipt-exhausted' as const,
                detail: 'RTC receipt ended'
            }
        ].reduce(computeALDeliveryLifecycle, createQueuedLifecycle());
    const toServerReceipt = (confirmed: readonly string[], expected: readonly string[]) => ({
        ...toReceiverReceipt([], confirmed.length === expected.length),
        carrier: 'ws' as const,
        expectedRecipientPeerIds: expected,
        confirmedRecipientPeerIds: confirmed,
        unconfirmedRecipientPeerIds: expected.filter((peerId) => !confirmed.includes(peerId))
    });
    const toServerLegEnd = (unconfirmed: readonly string[]) => ({
        kind: 'receipt-exhausted' as const,
        msgId: MSG_ID,
        traceId: TRACE_ID,
        carrier: 'ws' as const,
        atMs: AT_MS,
        mode: 'receiver' as const,
        cause: 'budget' as const,
        confirmedPeerIds: [],
        unconfirmedPeerIds: unconfirmed,
        refusedPeerIds: [],
        outsideAudiencePeerIds: [],
        refusals: [],
        detail: 'ended'
    });

    it('joins what RTC and the server each confirmed, over every receipt of the server', () => {
        const admitted = computeALDeliveryLifecycle(toHandedOver(), toServerReceipt([], ['d']));
        const complete = computeALDeliveryLifecycle(admitted, toServerReceipt(['d'], ['d']));

        expect(admitted.state).toBe('queued');
        expect(admitted.evidence).toMatchObject({
            expectedRecipientPeerIds: ['b', 'c', 'd'],
            confirmedRecipientPeerIds: ['b', 'c'],
            unconfirmedRecipientPeerIds: ['d']
        });
        expect(complete.state).toBe('acknowledged');
        expect(complete.evidence).toMatchObject({
            expectedRecipientPeerIds: ['b', 'c', 'd'],
            confirmedRecipientPeerIds: ['b', 'c', 'd'],
            unconfirmedRecipientPeerIds: []
        });
    });

    it('lists the recipients RTC confirmed first, whatever their place in the frozen audience', () => {
        const handedOver = { ...toHandedOver() };
        const admitted = computeALDeliveryLifecycle(
            { ...handedOver, evidence: { ...handedOver.evidence, confirmedRecipientPeerIds: ['c', 'd'], unconfirmedRecipientPeerIds: ['b'] } },
            toServerReceipt([], ['b'])
        );

        expect(admitted.evidence.expectedRecipientPeerIds).toEqual(['c', 'd', 'b']);
    });

    it('takes the word of the server alone when the server answers for the whole room', () => {
        const admitted = computeALDeliveryLifecycle(toHandedOver(), toServerReceipt([], ['b', 'c', 'd']));

        expect(admitted.evidence).toMatchObject({
            expectedRecipientPeerIds: ['b', 'c', 'd'],
            confirmedRecipientPeerIds: [],
            unconfirmedRecipientPeerIds: ['b', 'c', 'd']
        });
    });

    it('joins no next hops, which a hop receipt lists where a recipient receipt lists recipients', () => {
        const serverHop = {
            ...toServerReceipt(['server'], ['server']),
            mode: 'hop' as const,
            confirmedHopPeerIds: ['server'],
            unconfirmedHopPeerIds: []
        };

        expect(computeALDeliveryLifecycle(toHandedOver(), serverHop).evidence).toMatchObject({
            confirmedHopPeerIds: ['server'],
            expectedRecipientPeerIds: ['server'],
            confirmedRecipientPeerIds: ['server']
        });
    });

    it('keeps the RTC confirmations when the WS leg ends its receipt unconfirmed', () => {
        const ended = computeALDeliveryLifecycle(toHandedOver(), toServerLegEnd(['d']));

        expect(ended.state).toBe('failed');
        expect(ended.evidence).toMatchObject({
            expectedRecipientPeerIds: ['b', 'c', 'd'],
            confirmedRecipientPeerIds: ['b', 'c'],
            unconfirmedRecipientPeerIds: ['d']
        });
    });

    it('keeps naming the missing recipient when the server never answered, whose end names nobody', () => {
        const ended = computeALDeliveryLifecycle(toHandedOver(), toServerLegEnd([]));

        expect(ended.state).toBe('failed');
        expect(ended.evidence).toMatchObject({
            expectedRecipientPeerIds: ['b', 'c', 'd'],
            confirmedRecipientPeerIds: ['b', 'c'],
            unconfirmedRecipientPeerIds: ['d']
        });
    });

    it('states the receipt that was asked for when neither RTC nor the server heard from anybody', () => {
        const { receiptMode, ...unanswered } = toHandedOver().evidence;
        const ended = computeALDeliveryLifecycle(
            { ...toHandedOver(), evidence: { ...unanswered, receiptMode: undefined, confirmedRecipientPeerIds: [], expectedRecipientPeerIds: [] } },
            toServerLegEnd([])
        );

        expect(receiptMode).toBe('receiver');
        expect(ended).toMatchObject({ state: 'failed', evidence: { receiptMode: 'receiver' } });
    });
});

function createQueuedLifecycle(): ALDeliveryLifecycle {
    const opened = createInitialALDeliveryLifecycle({
        msgId: MSG_ID,
        typeId: 'chat.private-text.v1',
        ackMode: 'receiver',
        receiptAlgo: 'receiver',
        expiresAtMs: undefined,
        submittedAtMs: 1_000
    });
    return computeALDeliveryLifecycle(opened, {
        kind: 'admission',
        msgId: MSG_ID,
        carrier: 'rtc',
        atMs: AT_MS,
        verdict: { kind: 'admitted', durable: true, queuedAttempts: 1 },
        trackedReceiptAlgo: 'receiver',
        traceId: TRACE_ID
    });
}

/** What RTC states of a receipt over the frozen audience b, c and d. */
function toReceiverReceipt(
    confirmed: readonly string[],
    complete: boolean
): Extract<ALDeliverySettlement, Readonly<{ kind: 'acknowledgement'; }>> {
    const unconfirmed = ['b', 'c', 'd'].filter((peerId) => !confirmed.includes(peerId));
    return {
        kind: 'acknowledgement',
        msgId: MSG_ID,
        carrier: 'rtc',
        atMs: AT_MS,
        mode: 'receiver',
        confirmedHopPeerIds: confirmed,
        unconfirmedHopPeerIds: unconfirmed,
        expectedRecipientPeerIds: ['b', 'c', 'd'],
        confirmedRecipientPeerIds: confirmed,
        unconfirmedRecipientPeerIds: unconfirmed,
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        complete,
        traceId: TRACE_ID
    };
}
