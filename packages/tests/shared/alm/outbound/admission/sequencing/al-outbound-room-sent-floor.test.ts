import { describe, expect, it } from 'vitest';

import {
    AL_OUTBOUND_MAX_PENDING_REPORT_SEQS,
    computeALOutboundRoomSentFloorMint,
    computeALOutboundRoomSentFloorReport,
    decodeALOutboundRoomSentFloorRow,
    toALOutboundHandOverFloorMutation,
    toALOutboundLivePendingReportSeqs,
    toALOutboundRoomSentFloorExpiryMs,
    toALOutboundUnknownAudienceSeq
} from '@shared/alm/outbound/admission/sequencing/al-outbound-room-sent-floor.ts';

const NOW_MS = 1_000;

describe('the room-wide sent floor', () => {
    it('decodes a row of ascending waits, each with its expiry', () => {
        const row = { pendingReportSeqs: [{ seq: 3, expiresAtMs: 9_000 }, { seq: 5, expiresAtMs: 8_000 }] };
        expect(decodeALOutboundRoomSentFloorRow(row)).toEqual(row);
    });

    it.each([
        { label: 'a missing waiting list', value: {} },
        { label: 'a waiting sequence of 0', value: { pendingReportSeqs: [{ seq: 0, expiresAtMs: 1 }] } },
        { label: 'a wait without its expiry', value: { pendingReportSeqs: [{ seq: 2 }] } },
        {
            label: 'waiting sequences out of order',
            value: { pendingReportSeqs: [{ seq: 3, expiresAtMs: 1 }, { seq: 2, expiresAtMs: 1 }] }
        },
        {
            label: 'a repeated waiting sequence',
            value: { pendingReportSeqs: [{ seq: 2, expiresAtMs: 1 }, { seq: 2, expiresAtMs: 1 }] }
        },
        { label: 'more waits than the cap', value: { pendingReportSeqs: toWaits(1, AL_OUTBOUND_MAX_PENDING_REPORT_SEQS + 1) } },
        { label: 'the old row shape', value: { unreceiptedSeq: 2, pendingReceiptSeqs: [3] } }
    ])('refuses $label', ({ value }) => {
        expect(() => decodeALOutboundRoomSentFloorRow(value)).toThrow(TypeError);
    });

    it('adds a send to the waits in order, dropping the waits whose message expired', () => {
        const observed = { pendingReportSeqs: [{ seq: 1, expiresAtMs: NOW_MS }, { seq: 4, expiresAtMs: 9_000 }] };
        expect(computeALOutboundRoomSentFloorMint(observed, { seq: 2, expiresAtMs: 7_000 }, NOW_MS)).toEqual({
            pendingReportSeqs: [{ seq: 2, expiresAtMs: 7_000 }, { seq: 4, expiresAtMs: 9_000 }]
        });
    });

    it('keeps one wait for a sequence the floor already waits on: a hand-over puts it there at its end and its WS admission', () => {
        const observed = { pendingReportSeqs: [{ seq: 2, expiresAtMs: 9_000 }] };
        expect(computeALOutboundRoomSentFloorMint(observed, { seq: 2, expiresAtMs: 9_000 }, NOW_MS)).toEqual(observed);
    });

    it('writes a hand-over\'s sequence on the floor its end read, only while the row still holds that floor', () => {
        const observed = { pendingReportSeqs: [{ seq: 1, expiresAtMs: 9_000 }] };
        expect(toALOutboundHandOverFloorMutation({ trackKey: 'chat:a:0', seq: 2, observed }, 12_000, NOW_MS)).toEqual({
            kind: 'set-room-sent-floor',
            trackKey: 'chat:a:0',
            observed,
            value: { pendingReportSeqs: [{ seq: 1, expiresAtMs: 9_000 }, { seq: 2, expiresAtMs: 12_000 }] },
            expireAtTimestamp: 12_000
        });
    });

    it('drops the oldest wait past the cap, which the highest still covers', () => {
        const full = { pendingReportSeqs: toWaits(1, AL_OUTBOUND_MAX_PENDING_REPORT_SEQS) };
        const next = computeALOutboundRoomSentFloorMint(
            full,
            { seq: AL_OUTBOUND_MAX_PENDING_REPORT_SEQS + 1, expiresAtMs: 9_000 },
            NOW_MS
        );

        expect(next.pendingReportSeqs.map(({ seq }) => seq)).toEqual(toSeqs(2, AL_OUTBOUND_MAX_PENDING_REPORT_SEQS + 1));
        expect(toALOutboundUnknownAudienceSeq(next, NOW_MS)).toBe(AL_OUTBOUND_MAX_PENDING_REPORT_SEQS + 1);
    });

    it('stops waiting on a sequence its report named, and leaves a floor that never waited on it', () => {
        const observed = { pendingReportSeqs: [{ seq: 2, expiresAtMs: 9_000 }, { seq: 3, expiresAtMs: 9_000 }] };
        expect(computeALOutboundRoomSentFloorReport(observed, 3)).toEqual({ pendingReportSeqs: [{ seq: 2, expiresAtMs: 9_000 }] });
        expect(computeALOutboundRoomSentFloorReport(observed, 4)).toBeUndefined();
        expect(computeALOutboundRoomSentFloorReport(undefined, 4)).toBeUndefined();
    });

    it('reads the highest live wait, and none once every wait expired', () => {
        const row = { pendingReportSeqs: [{ seq: 2, expiresAtMs: 9_000 }, { seq: 5, expiresAtMs: 2_000 }] };
        expect(toALOutboundUnknownAudienceSeq(undefined, NOW_MS)).toBe(0);
        expect(toALOutboundUnknownAudienceSeq(row, NOW_MS)).toBe(5);
        expect(toALOutboundUnknownAudienceSeq(row, 2_000)).toBe(2);
        expect(toALOutboundLivePendingReportSeqs(row, 9_000)).toEqual([]);
    });

    it('keeps the row as long as its longest wait', () => {
        const row = { pendingReportSeqs: [{ seq: 2, expiresAtMs: 9_000 }, { seq: 5, expiresAtMs: 2_000 }] };
        expect(toALOutboundRoomSentFloorExpiryMs(row, 3_000)).toBe(9_000);
        expect(toALOutboundRoomSentFloorExpiryMs({ pendingReportSeqs: [] }, 3_000)).toBe(3_000);
    });
});

function toSeqs(first: number, last: number): number[] {
    return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

function toWaits(first: number, last: number): { seq: number; expiresAtMs: number; }[] {
    return toSeqs(first, last).map((seq) => ({ seq, expiresAtMs: 9_000 }));
}
