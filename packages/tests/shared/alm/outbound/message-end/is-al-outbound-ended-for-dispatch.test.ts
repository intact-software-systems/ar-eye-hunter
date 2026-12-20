import { describe, expect, it } from 'vitest';

import type { ALReceiptMode } from '@shared/al-contracts/al-policy.ts';
import {
    isALOutboundEndedForDispatch,
    isALOutboundPastEndRetriedForward,
    type ALOutboundEndedDispatchInput
} from '@shared/alm/outbound/message-end/is-al-outbound-ended-for-dispatch.ts';

interface DispatchFacts {
    readonly ended: boolean;
    /** The dispatch's receipt mode; `null` for a dispatch that states no receipt. */
    readonly mode: ALReceiptMode | null;
    readonly retriedForward: boolean;
    /** The child hops the relay's stored forward record expected when it first forwarded the message. */
    readonly forwardedHopPeerIds: readonly string[];
    /** The hops this dispatch sends its copies through. */
    readonly retriedHopPeerIds: readonly string[];
}

function toDispatchInput(facts: DispatchFacts): ALOutboundEndedDispatchInput {
    return {
        read: {
            storedMessage: { ended: facts.ended, policy: { ackTracking: { nextHopPeerIds: facts.forwardedHopPeerIds } } },
            plan: facts.mode === null ? {} : { ackTracking: { mode: facts.mode, nextHopPeerIds: facts.retriedHopPeerIds } }
        },
        options: facts.retriedForward ? { retriedForward: true } : {}
    };
}

/** `b` forwarded to `c` and its receipt ended; a newer layout placed `u` below it, and the parent's resend reaches `b` again. */
const RELAY_RETRY: DispatchFacts = {
    ended: true,
    mode: 'receiver',
    retriedForward: true,
    forwardedHopPeerIds: ['c'],
    retriedHopPeerIds: ['u']
};

/** Every case below changes one fact of `RELAY_RETRY`, whose message ended. */
const REFUSED_CHANGES: readonly (readonly [string, Partial<DispatchFacts>])[] = [
    ['to a hop its ended forward record already expected (D686)', { retriedHopPeerIds: ['c'] }],
    ['to a late-placed hop and a hop the ended record expected, whole', { retriedHopPeerIds: ['c', 'u'] }],
    ['that sends no copy', { retriedHopPeerIds: [] }],
    ['under a hop receipt', { mode: 'hop' }],
    ['under a subtree receipt', { mode: 'subtree' }],
    ['that states no receipt', { mode: null }],
    ['the origin resends, which no retried forward marks', { retriedForward: false }]
];

describe('the end of a message refusing a dispatch (D1126)', () => {
    it.each(['receiver', 'leader'] as const)('lets a relay\'s retried forward of an ended %s-receipted message through to a late-placed hop', (mode) => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, mode }))).toBe(false);
    });

    it.each(REFUSED_CHANGES)('pin: refuses the dispatch of an ended message %s', (_name, change) => {
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...RELAY_RETRY, ...change }))).toBe(true);
    });

    it('pin: refuses nothing for a message that has not ended, even through a hop the record expected', () => {
        const throughExpectedHop: DispatchFacts = { ...RELAY_RETRY, retriedHopPeerIds: ['c'] };
        expect(isALOutboundEndedForDispatch(toDispatchInput(throughExpectedHop))).toBe(true);
        expect(isALOutboundEndedForDispatch(toDispatchInput({ ...throughExpectedHop, ended: false }))).toBe(false);
    });
});

describe('a relay\'s retried forward past its message\'s end (D1126)', () => {
    it.each(['receiver', 'leader'] as const)('sends the copy only for an ended %s-receipted message to a late-placed hop', (mode) => {
        expect(isALOutboundPastEndRetriedForward(toDispatchInput({ ...RELAY_RETRY, mode }))).toBe(true);
    });

    it.each(REFUSED_CHANGES)('pin: is not the dispatch of an ended message %s, which its end refuses', (_name, change) => {
        expect(isALOutboundPastEndRetriedForward(toDispatchInput({ ...RELAY_RETRY, ...change }))).toBe(false);
    });

    it('pin: leaves the receipt of a retried forward of a message that has not ended to its tracking', () => {
        expect(isALOutboundPastEndRetriedForward(toDispatchInput({ ...RELAY_RETRY, ended: false }))).toBe(false);
    });
});
