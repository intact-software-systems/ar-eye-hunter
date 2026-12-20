import type { ALOutboundTrackPositionRow } from './decode-al-outbound-track-position-row.ts';
import {
    resolveALOutboundDroppedPriorSeq,
    type ALOutboundDroppedPositions
} from './sequencing/al-outbound-dropped-positions.ts';
import {
    toALOutboundUnknownAudienceSeq,
    type ALOutboundRoomSentFloorRow
} from './sequencing/al-outbound-room-sent-floor.ts';

/** The rows of one track in the namespace the session's carrier pairs share, which the WS leg's ordering reports write. */
export interface ALOutboundSharedTrackPositions {
    /**
     * Each recipient's row, in `recipientPeerIds` order: the last sequence another carrier's ordering report named it
     * among those sent; undefined for one no report named.
     */
    readonly positions: readonly (ALOutboundTrackPositionRow | undefined)[];
    /** The track's room-wide sent position; undefined where no carrier of the session sent the room unrecorded. */
    readonly roomFloor: ALOutboundRoomSentFloorRow | undefined;
    /** The handed-over sequences the WS dequeue did not send a recipient, as its reports named them. */
    readonly droppedPositions: ALOutboundDroppedPositions;
}

export interface ToALOutboundSentPositionPriorsInput {
    readonly recipientPeerIds: readonly string[];
    /** Each recipient's sent-position row, in `recipientPeerIds` order; undefined for one never sent the track. */
    readonly positions: readonly (ALOutboundTrackPositionRow | undefined)[];
    /** Undefined for a pair whose head no other carrier pair of the session shares. */
    readonly shared: ALOutboundSharedTrackPositions | undefined;
    /** A wait whose message expired no longer counts. */
    readonly nowMs: number;
}

/**
 * Each recipient's prior on the track: the later of its own last sent sequence and the last one another carrier's
 * ordering report named it in, `0` for none. Its own row reads below a handed-over sequence the WS dequeue did not
 * send it (slice 5b, ruling 17). Any recipient may hold a live room-wide sent sequence whose report has not landed, so
 * each reads no lower than the highest one.
 */
export function toALOutboundSentPositionPriors(
    input: ToALOutboundSentPositionPriorsInput
): Readonly<Record<string, number>> {
    const { shared } = input;
    const unknownAudienceSeq = toALOutboundUnknownAudienceSeq(shared?.roomFloor, input.nowMs);
    return Object.fromEntries(
        input.recipientPeerIds.map((recipientPeerId, index) => [
            recipientPeerId,
            Math.max(
                resolveALOutboundDroppedPriorSeq(
                    shared?.droppedPositions ?? {},
                    recipientPeerId,
                    input.positions[index]?.seq ?? 0
                ),
                shared?.positions[index]?.seq ?? 0,
                unknownAudienceSeq
            )
        ])
    );
}
