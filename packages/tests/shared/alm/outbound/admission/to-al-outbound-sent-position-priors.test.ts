import { describe, expect, it } from 'vitest';

import { toALOutboundSentPositionPriors } from '@shared/alm/outbound/admission/to-al-outbound-sent-position-priors.ts';

const NOW_MS = 1_000;

/** No row for any of `count` recipients. */
function noRows(count: number): readonly undefined[] {
    return Array.from({ length: count }, () => undefined);
}

/** A floor waiting on the reports of `seqs`, each live until `expiresAtMs`. */
function waitingOn(seqs: readonly number[], expiresAtMs = 9_000) {
    return { pendingReportSeqs: seqs.map((seq) => ({ seq, expiresAtMs })) };
}

describe('the priors one recording admission reads', () => {
    it('reads each recipient at its own position, 0 for one never sent the track', () => {
        expect(toALOutboundSentPositionPriors({
            recipientPeerIds: ['b', 'c'],
            positions: [{ seq: 4 }, undefined],
            sharedPositions: noRows(2),
            roomFloor: undefined,
            nowMs: NOW_MS
        })).toEqual({ b: 4, c: 0 });
    });

    it('reads every recipient no lower than the highest sequence still waiting on its report, and keeps one ahead of it', () => {
        expect(toALOutboundSentPositionPriors({
            recipientPeerIds: ['b', 'c', 'd'],
            positions: [{ seq: 1 }, undefined, { seq: 5 }],
            sharedPositions: [undefined, { seq: 3 }, undefined],
            roomFloor: waitingOn([2, 3]),
            nowMs: NOW_MS
        })).toEqual({ b: 3, c: 3, d: 5 });
    });

    it('stops reading a wait whose message expired: the server sends that sequence nobody any more', () => {
        expect(toALOutboundSentPositionPriors({
            recipientPeerIds: ['b'],
            positions: [{ seq: 1 }],
            sharedPositions: noRows(1),
            roomFloor: waitingOn([3], NOW_MS),
            nowMs: NOW_MS
        })).toEqual({ b: 1 });
    });

    it('reads the recipients a report named at their shared rows, and the rest at their own, once nothing waits', () => {
        expect(toALOutboundSentPositionPriors({
            recipientPeerIds: ['a', 'b', 'c'],
            positions: noRows(3),
            sharedPositions: [{ seq: 3 }, { seq: 3 }, undefined],
            roomFloor: waitingOn([]),
            nowMs: NOW_MS
        })).toEqual({ a: 3, b: 3, c: 0 });
    });

    it('keeps an own row higher than the reported sequence', () => {
        expect(toALOutboundSentPositionPriors({
            recipientPeerIds: ['a', 'b'],
            positions: [{ seq: 5 }, { seq: 1 }],
            sharedPositions: [{ seq: 3 }, { seq: 3 }],
            roomFloor: waitingOn([]),
            nowMs: NOW_MS
        })).toEqual({ a: 5, b: 3 });
    });
});
