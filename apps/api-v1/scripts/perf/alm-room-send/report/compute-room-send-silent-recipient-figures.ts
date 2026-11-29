import { assertBoundedHistogram } from '@shared/measurement/assert-bounded-histogram.ts';
import { computeBoundedHistogramRecorded, type BoundedHistogram } from '@shared/measurement/bounded-histogram.ts';
import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import { computeRoomSendDelaySummary, type RoomSendDelaySummary } from './compute-room-send-delay-summary.ts';
import type { ObservedRoomSend, ObservedRoomSendCopy } from './to-observed-room-sends.ts';

/**
 * What the server wrote to the recipients that never ACK, beside what it wrote again to the others: `none` for a run
 * whose recipients all ACK. A copy here is one expected silent recipient's share of a send, written or not, and a
 * write is one frame on the wire. The receipt of a send a silent recipient expected stays open until its lifetime
 * ends, so the WS server's live resend writes its copy again; what came of the receipts is `receipts`.
 */
export type RoomSendSilentRecipientFigures =
    | { readonly kind: 'none'; }
    | {
        readonly kind: 'silent';
        readonly silentRecipientPeerIds: readonly string[];
        /** One for each send and each silent recipient it expected. */
        readonly copiesExpected: number;
        /**
         * How many times the server wrote each of those copies to its silent recipient: a copy never written counts
         * 0. The histogram's buckets hold 0, 1, 2, 3 and 4 or more writes, and its `min` and `max` are of all of them.
         */
        readonly writesPerCopy: {
            readonly p50: number | null;
            readonly histogram: BoundedHistogram;
        };
        /** Of each such copy written more than once, from its first write to its second. */
        readonly firstToSecondWriteMs: RoomSendDelaySummary;
        /** Expected copies of the recipients that ACK, written to their socket more than once. */
        readonly otherRecipientCopiesWrittenAgain: number;
    };

/** The buckets of 0, 1, 2 and 3 writes; a copy written 4 or more times is in the one past them. */
const ROOM_SEND_WRITES_PER_COPY_BOUNDS: readonly number[] = [0, 1, 2, 3];
const NO_WRITES_PER_COPY = assertBoundedHistogram(ROOM_SEND_WRITES_PER_COPY_BOUNDS, 'ROOM_SEND_WRITES_PER_COPY_BOUNDS');

export function computeRoomSendSilentRecipientFigures(
    silentRecipientPeerIds: readonly string[],
    observedSends: readonly ObservedRoomSend[]
): RoomSendSilentRecipientFigures {
    if (silentRecipientPeerIds.length === 0) {
        return { kind: 'none' };
    }
    const copies = observedSends.flatMap((observed) => observed.copies);
    const isSilent = (copy: ObservedRoomSendCopy) => silentRecipientPeerIds.includes(copy.recipientPeerId);
    const silentCopies = copies.filter(isSilent);
    const writesPerCopy = silentCopies.map((copy) => copy.reads.length);
    return {
        kind: 'silent',
        silentRecipientPeerIds,
        copiesExpected: silentCopies.length,
        writesPerCopy: {
            p50: computeNearestRank(writesPerCopy, 0.5) ?? null,
            histogram: computeBoundedHistogramRecorded(NO_WRITES_PER_COPY, writesPerCopy).histogram
        },
        firstToSecondWriteMs: computeRoomSendDelaySummary(
            silentCopies.flatMap(({ reads }) => reads.length > 1 ? [reads[1].atMs - reads[0].atMs] : [])
        ),
        otherRecipientCopiesWrittenAgain: copies.filter((copy) => !isSilent(copy) && copy.reads.length > 1).length
    };
}
