import { describe, expect, it } from 'vitest';

import type { ALReceiptMode } from '@shared/al-contracts/al-policy.ts';
import {
    isALOutboundEndedForDispatch,
    isALOutboundReceiptlessRetriedForward
} from '@shared/alm/outbound/message-end/is-al-outbound-ended-for-dispatch.ts';

type EndedDispatchInput = Parameters<typeof isALOutboundEndedForDispatch>[0];

interface DispatchFacts {
    readonly ended: boolean;
    readonly mode: ALReceiptMode;
    readonly retriedForward: boolean;
    readonly receiptOpen: boolean;
}

/** The facts the two predicates read of a dispatch; every other field of the read is irrelevant to them. */
function toDispatchInput(facts: DispatchFacts): EndedDispatchInput {
    return {
        read: {
            storedMessage: { ended: facts.ended },
            pendingAck: facts.receiptOpen ? { msgId: 'forwarded' } : undefined,
            plan: { ackTracking: { mode: facts.mode }, preparedMessages: [{}] }
        },
        options: facts.retriedForward ? { retriedForward: true } : {}
    } as unknown as EndedDispatchInput;
}

const RELAY_RETRY: DispatchFacts = { ended: true, mode: 'receiver', retriedForward: true, receiptOpen: false };

describe('the end of a message refusing a dispatch (D1126)', () => {
    it.each(['receiver', 'leader'] as const)('lets a relay\'s retried forward of an ended %s-receipted message through', (mode) => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, mode }))).toBe(false);
    });

    it.each(['hop', 'subtree'] as const)('pin: refuses a relay\'s retried forward of an ended %s-receipted message', (mode) => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, mode }))).toBe(true);
    });

    it('pin: refuses the origin\'s own resend of an ended message, which no retried forward marks', () => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, retriedForward: false }))).toBe(true);
    });
});

describe('a relay\'s retried forward that sends its copy only (D1126)', () => {
    it('writes no receipt when no receipt row is open for it', () => {
        expect(isALOutboundReceiptlessRetriedForward(toDispatchInput(RELAY_RETRY))).toBe(true);
    });

    it('pin: keeps the receipt row the relay\'s forward still holds open', () => {
        expect(isALOutboundReceiptlessRetriedForward(toDispatchInput({ ...RELAY_RETRY, ended: false, receiptOpen: true })))
            .toBe(false);
    });

    it('pin: leaves every other dispatch\'s receipt to its tracking', () => {
        expect(isALOutboundReceiptlessRetriedForward(toDispatchInput({ ...RELAY_RETRY, retriedForward: false }))).toBe(false);
    });
});
