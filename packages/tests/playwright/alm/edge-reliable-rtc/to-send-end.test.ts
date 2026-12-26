import { describe, expect, it } from 'vitest';

import { createInitialALDeliveryLifecycle, type ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { computeALDeliveryLifecycle } from '@shared/alm/delivery/compute-al-delivery-lifecycle.ts';

import { toHandOver, toSendEnd } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/to-send-end.ts';
import { createTrialSend } from './edge-trial-run-fixture.ts';

const SETTLED = { msgId: 'm', carrier: 'rtc', traceId: 'trace' } as const;
const RECEIPT = {
    ...SETTLED,
    kind: 'acknowledgement',
    mode: 'receiver',
    confirmedHopPeerIds: [],
    unconfirmedHopPeerIds: [],
    expectedRecipientPeerIds: ['b'],
    confirmedRecipientPeerIds: ['b'],
    unconfirmedRecipientPeerIds: [],
    refusedRecipientPeerIds: [],
    outsideAudienceRecipientPeerIds: [],
    complete: true
} as const;
const FAILED: ALDeliverySettlement = {
    ...SETTLED,
    kind: 'receipt-exhausted',
    atMs: 8_000,
    mode: 'receiver',
    confirmedPeerIds: [],
    refusedPeerIds: [],
    unconfirmedPeerIds: ['b'],
    outsideAudiencePeerIds: [],
    detail: 'The receipt ran out.',
    cause: 'budget'
};

describe('the end of a message under today\'s receipt', () => {
    it('is the time of the first end, and a receipt after it changes neither time nor state', () => {
        expect(readEnds([FAILED, { ...RECEIPT, atMs: 8_900 }])).toEqual([
            { state: 'failed', endedAtMs: 8_000 },
            { state: 'failed', endedAtMs: 8_000 }
        ]);
    });

    it('is not reached by a message the carrier only sent', () => {
        const sent: ALDeliverySettlement = {
            ...SETTLED,
            kind: 'attempt-settled',
            atMs: 10,
            attemptId: 'attempt-1',
            outcome: 'sent',
            submissionAttempted: true,
            detail: undefined,
            willRetry: false
        };

        expect(readEnds([sent, { ...RECEIPT, atMs: 40 }])).toEqual([
            { state: 'transport-accepted', endedAtMs: undefined },
            { state: 'acknowledged', endedAtMs: 40 }
        ]);
    });
});

/** What the page records after each settlement of a message that asked for a `receiver` receipt. */
function readEnds(settlements: readonly ALDeliverySettlement[]) {
    let lifecycle = createLifecycle();
    let record = createTrialSend({ state: 'open', endedAtMs: undefined });
    return settlements.map((settlement) => {
        lifecycle = computeALDeliveryLifecycle(lifecycle, settlement);
        const end = toSendEnd(record, lifecycle, settlement.atMs);
        record = { ...record, ...end };
        return end;
    });
}

function createLifecycle() {
    return createInitialALDeliveryLifecycle({
        msgId: 'm',
        typeId: 'edge.trial.data.v1',
        ackMode: 'receiver',
        receiptAlgo: 'receiver',
        expiresAtMs: 30_000,
        submittedAtMs: 0
    });
}

describe('the hand-over of a message to the server', () => {
    it('is the end of an admitted RTC leg', () => {
        const fallback: ALDeliverySettlement = {
            ...SETTLED,
            kind: 'carrier-fallback',
            atMs: 4_000,
            to: 'ws',
            reason: 'receipt-exhausted',
            detail: 'The receipt ran out.'
        };

        expect(toHandOver(createTrialSend(), computeALDeliveryLifecycle(createLifecycle(), fallback)))
            .toEqual({ atMs: 4_000, reason: 'receipt-exhausted', unconfirmed: ['b', 'c'] });
    });

    it('is none for a message RTC still carries', () => {
        expect(toHandOver(createTrialSend(), createLifecycle())).toBeUndefined();
    });
});
