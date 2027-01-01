import type { RoomMoveListPart } from './compute-room-move-list-merge.ts';
import { computeRoomMoveListEntryDigest, type RoomMoveListLog } from './room-move-list-log.ts';

/** The parts of one log that arrived so far, as one part. */
export interface CollectedRoomMoveListPart extends RoomMoveListPart {
    /** Where the next part starts. */
    readonly end: RoomMoveListLog.Position | null;
}

/**
 * Joins a part to the ones before it, so that a log is compared whole, however many frames it needs. A part from an opening
 * starts over. Null for a part that neither continues nor starts, such as a doubled one.
 */
export function joinRoomMoveListParts(
    collected: CollectedRoomMoveListPart | null,
    part: RoomMoveListPart
): CollectedRoomMoveListPart | null {
    if (collected === null || part.after === null) {
        return { ...part, end: computePartEnd(part) };
    }
    return part.after.digest === collected.end?.digest
        ? {
            ...part,
            after: collected.after,
            entries: [...collected.entries, ...part.entries],
            end: computePartEnd(part)
        }
        : null;
}

function computePartEnd({ after, entries }: RoomMoveListPart): RoomMoveListLog.Position | null {
    const last = entries.at(-1);
    return last === undefined
        ? after
        : {
            revision: last.revision,
            epoch: last.epoch,
            digest: entries.reduce(computeRoomMoveListEntryDigest, after?.digest ?? '')
        };
}
