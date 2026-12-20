import { describe, expect, it } from 'vitest';

import type { ALReceiptMode } from '@shared/al-contracts/al-policy.ts';
import {
    isALOutboundEndedForDispatch,
    isALOutboundReceiptlessRetriedForward,
    type ALOutboundEndedDispatchInput
} from '@shared/alm/outbound/message-end/is-al-outbound-ended-for-dispatch.ts';

interface DispatchFacts {
    readonly ended: boolean;
    readonly mode: ALReceiptMode;
    readonly retriedForward: boolean;
    readonly receiptOpen: boolean;
    /** The child hops the relay's stored forward record expected when it first forwarded the message. */
    readonly forwardedHopPeerIds: readonly string[];
    /** The hops this dispatch sends its copies through. */
    readonly retriedHopPeerIds: readonly string[];
}

function toDispatchInput(facts: DispatchFacts): ALOutboundEndedDispatchInput<string> {
    return {
        read: {
            storedMessage: { ended: facts.ended, policy: { ackTracking: { nextHopPeerIds: facts.forwardedHopPeerIds } } },
            pendingAck: facts.receiptOpen ? { msgId: 'forwarded' } : undefined,
            plan: {
                ackTracking: { mode: facts.mode, nextHopPeerIds: facts.retriedHopPeerIds },
                preparedMessages: facts.retriedHopPeerIds.map((peerId) => `copy to ${peerId}`)
            }
        },
        options: facts.retriedForward ? { retriedForward: true } : {}
    };
}

/** `b` forwarded to `c`; a newer layout placed `u` below it, and the parent's resend reaches `b` again. */
const RELAY_RETRY: DispatchFacts = {
    ended: true,
    mode: 'receiver',
    retriedForward: true,
    receiptOpen: false,
    forwardedHopPeerIds: ['c'],
    retriedHopPeerIds: ['u']
};

describe('the end of a message refusing a dispatch (D1126)', () => {
    it.each(['receiver', 'leader'] as const)('lets a relay\'s retried forward of an ended %s-receipted message through to a late-placed hop', (mode) => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, mode }))).toBe(false);
    });

    it('pin: refuses a relay\'s retried forward to a hop its ended forward record already expected (D686)', () => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, retriedHopPeerIds: ['c'] }))).toBe(true);
    });

    it('pin: refuses a retried forward to a late-placed hop and a hop the ended record expected, whole', () => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, retriedHopPeerIds: ['c', 'u'] }))).toBe(true);
    });

    it('pin: refuses a retried forward that sends no copy', () => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, retriedHopPeerIds: [] }))).toBe(true);
    });

    it.each(['hop', 'subtree'] as const)('pin: refuses a relay\'s retried forward of an ended %s-receipted message', (mode) => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, mode }))).toBe(true);
    });

    it('pin: refuses the origin\'s own resend of an ended message, which no retried forward marks', () => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, retriedForward: false }))).toBe(true);
    });

    it('pin: refuses nothing for a message that has not ended', () => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, ended: false, retriedHopPeerIds: ['c'] })))
            .toBe(false);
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

    it.each(['hop', 'subtree'] as const)(
        'pin: leaves the receipt of a %s-receipted retried forward with no receipt row open to its tracking',
        (mode) => {
            expect(isALOutboundReceiptlessRetriedForward(toDispatchInput({ ...RELAY_RETRY, ended: false, mode }))).toBe(false);
        }
    );

    it('pin: leaves an unreceipted retried forward to its tracking', () => {
        const unreceipted = toDispatchInput({ ...RELAY_RETRY, ended: false });
        const input = { ...unreceipted, read: { ...unreceipted.read, plan: { ...unreceipted.read.plan, ackTracking: undefined } } };
        expect(isALOutboundReceiptlessRetriedForward(input)).toBe(false);
    });

    it.each(['receiver', 'leader'] as const)(
        'pin: leaves the receipt of a %s-receipted retried forward of a message that has not ended to its tracking',
        (mode) => {
            expect(isALOutboundReceiptlessRetriedForward(toDispatchInput({ ...RELAY_RETRY, ended: false, mode }))).toBe(false);
        }
    );
});
