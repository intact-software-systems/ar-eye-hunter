import type { ALOutboundTrackPositionRow } from './decode-al-outbound-track-position-row.ts';
import {
    toALOutboundUnknownAudienceSeq,
    type ALOutboundRoomSentFloorRow
} from './sequencing/al-outbound-room-sent-floor.ts';

export interface ToALOutboundSentPositionPriorsInput {
    readonly recipientPeerIds: readonly string[];
    /** Each recipient's sent-position row, in `recipientPeerIds` order; undefined for one never sent the track. */
    readonly positions: readonly (ALOutboundTrackPositionRow | undefined)[];
    /**
     * Each recipient's row in the namespace the session's pairs share, in `recipientPeerIds` order: the last sequence
     * another carrier's ordering report named it among those sent; undefined for one no report named.
     */
    readonly sharedPositions: readonly (ALOutboundTrackPositionRow | undefined)[];
    /** The track's room-wide sent position; undefined where no carrier of the session sent the room unrecorded. */
    readonly roomFloor: ALOutboundRoomSentFloorRow | undefined;
    /**
     * By sequence, the origin record of each of this pair's sequences the WS leg took over and asked the report of:
     * each recipient's last RTC-carried sequence below it, absent for none.
     */
    readonly handedOverRecords: ReadonlyMap<number, Readonly<Record<string, number>>>;
    /** A wait whose message expired no longer counts. */
    readonly nowMs: number;
}

/**
 * Each recipient's prior on the track: the later of its own last sent sequence and the last one another carrier's
 * ordering report named it in, `0` for none. Any recipient may hold a live room-wide sent sequence whose report has
 * not landed, so each reads no lower than the highest one. A sequence the WS leg took over is the server's to state
 * (D1108): its report names whom it reached, and a recipient it left out reads its last RTC-carried sequence before it.
 */
export function toALOutboundSentPositionPriors(
    input: ToALOutboundSentPositionPriorsInput
): Readonly<Record<string, number>> {
    const unknownAudienceSeq = toALOutboundUnknownAudienceSeq(input.roomFloor, input.nowMs);
    return Object.fromEntries(
        input.recipientPeerIds.map((recipientPeerId, index) => {
            const ownSeq = input.positions[index]?.seq ?? 0;
            const handedOver = input.handedOverRecords.get(ownSeq);
            const carriedSeq = handedOver === undefined ? ownSeq : handedOver[recipientPeerId] ?? 0;
            return [recipientPeerId, Math.max(carriedSeq, input.sharedPositions[index]?.seq ?? 0, unknownAudienceSeq)];
        })
    );
}
