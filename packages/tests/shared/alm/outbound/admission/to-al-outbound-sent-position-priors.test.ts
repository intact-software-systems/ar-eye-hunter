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
            shared: { positions: noRows(2), roomFloor: undefined, droppedPositions: {} },
            nowMs: NOW_MS
        })).toEqual({ b: 4, c: 0 });
    });

    it('reads every recipient no lower than the highest sequence still waiting on its report, and keeps one ahead of it', () => {
        expect(toALOutboundSentPositionPriors({
            recipientPeerIds: ['b', 'c', 'd'],
            positions: [{ seq: 1 }, undefined, { seq: 5 }],
            shared: { positions: [undefined, { seq: 3 }, undefined], roomFloor: waitingOn([2, 3]), droppedPositions: {} },
            nowMs: NOW_MS
        })).toEqual({ b: 3, c: 3, d: 5 });
    });

    it('stops reading a wait whose message expired: the server sends that sequence nobody any more', () => {
        expect(toALOutboundSentPositionPriors({
            recipientPeerIds: ['b'],
            positions: [{ seq: 1 }],
            shared: { positions: noRows(1), roomFloor: waitingOn([3], NOW_MS), droppedPositions: {} },
            nowMs: NOW_MS
        })).toEqual({ b: 1 });
    });

    it('reads the recipients a report named at their shared rows, and the rest at their own, once nothing waits', () => {
        expect(toALOutboundSentPositionPriors({
            recipientPeerIds: ['a', 'b', 'c'],
            positions: noRows(3),
            shared: { positions: [{ seq: 3 }, { seq: 3 }, undefined], roomFloor: waitingOn([]), droppedPositions: {} },
            nowMs: NOW_MS
        })).toEqual({ a: 3, b: 3, c: 0 });
    });

    it('keeps an own row higher than the reported sequence', () => {
        expect(toALOutboundSentPositionPriors({
            recipientPeerIds: ['a', 'b'],
            positions: [{ seq: 5 }, { seq: 1 }],
            shared: { positions: [{ seq: 3 }, { seq: 3 }], roomFloor: waitingOn([]), droppedPositions: {} },
            nowMs: NOW_MS
        })).toEqual({ a: 5, b: 3 });
    });

    it('reads a pair that shares no head at its own rows alone', () => {
        expect(toALOutboundSentPositionPriors({
            recipientPeerIds: ['b', 'c'],
            positions: [{ seq: 4 }, undefined],
            shared: undefined,
            nowMs: NOW_MS
        })).toEqual({ b: 4, c: 0 });
    });

    it('reads an own row below each handed-over sequence a report said the server did not send the recipient', () => {
        expect(toALOutboundSentPositionPriors({
            recipientPeerIds: ['b', 'd'],
            positions: [{ seq: 3 }, { seq: 3 }],
            shared: {
                positions: [{ seq: 3 }, { seq: 2 }],
                roomFloor: waitingOn([]),
                droppedPositions: { d: new Map([[3, 2], [2, 1]]) }
            },
            nowMs: NOW_MS
        })).toEqual({ b: 3, d: 2 });
    });
});
