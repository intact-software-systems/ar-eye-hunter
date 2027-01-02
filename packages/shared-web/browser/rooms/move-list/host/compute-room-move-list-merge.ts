import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';

import type { RoomMoveListFrame } from './room-move-list-frame.ts';
import {
    addRoomMoveListEntries,
    computeRoomMoveListEntryDigest,
    getRoomMoveListPosition,
    isLaterRoomMoveListPosition,
    toRoomMoveListLog,
    type RoomMoveListLog
} from './room-move-list-log.ts';

/** Under the limit of one realtime message, with room for the envelope. */
const PART_BYTES = 40_000;

export type RoomMoveListPart = Pick<RoomMoveListFrame.Part, 'after' | 'entries' | 'hasMore' | 'lacks'>;

/** The parts of one log that arrived so far, as one part. */
export interface CollectedRoomMoveListPart extends RoomMoveListPart {
    /** Where the next part starts. */
    readonly end: RoomMoveListLog.Position | null;
}

export interface RoomMoveListMerge {
    /** `gap` when the part does not connect to what this browser holds. */
    readonly status: 'merged' | 'gap';
    readonly log: RoomMoveListLog | null;
    /** Entries this browser held that the other log contradicts, now dropped from `log`. */
    readonly dropped: readonly RoomMoveListLog.Entry[];
}

export interface RoomMoveListMergeInput {
    readonly own: RoomMoveListLog | null;
    readonly part: RoomMoveListPart;
    /**
     * `sender`: the host decides, and what it contradicts goes only once it says that it lacks this browser's position.
     * `later`: a recovering host takes only what was written later than its own.
     */
    readonly prevails: 'sender' | 'later';
}

/** Adds what the part holds beyond the own log. A contradiction is never passed over: it is in `dropped`. */
export function computeRoomMoveListMerge({ own, part, prevails }: RoomMoveListMergeInput): RoomMoveListMerge {
    const isRefused = prevails === 'sender' && isRefusedBy(part, getRoomMoveListPosition(own));
    const start = findPartStart(own, part);
    if (start === undefined) {
        return { status: 'gap', log: own, dropped: [] };
    }
    if (part.entries.length === 0) {
        return { status: 'merged', log: own, dropped: [] };
    }
    if (own === null || start === 'other-list') {
        return toOtherList(own, part.entries, { isRefused, prevails });
    }
    const known = countKnownEntries(own, part, start);
    const added = part.entries.slice(known);
    const contradicted = added.length === 0 && !isRefused ? [] : own.entries.slice(start + known);
    const isSettled = isRefused ||
        (prevails === 'later' && isLaterRoomMoveListPosition(added.at(-1), contradicted.at(-1)));
    if (contradicted.length > 0 && !isSettled) {
        return { status: 'merged', log: own, dropped: [] };
    }
    const kept = contradicted.length === 0 ? own : toKeptLog(own, start + known);
    return {
        status: 'merged',
        log: kept ? addRoomMoveListEntries(kept, added) : toRoomMoveListLog(added),
        dropped: contradicted
    };
}

/** Whether the one that runs the list said, of this very position, that its own list does not hold it. */
export function isRefusedBy({ lacks }: RoomMoveListPart, position: RoomMoveListLog.Position | null): boolean {
    return position !== null && position.digest === lacks;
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
            lacks: collected.lacks,
            entries: [...collected.entries, ...part.entries],
            end: computePartEnd(part)
        }
        : null;
}

/** The next entries for a browser that holds `have`; from the opening when its log is not the start of this one. */
export function computeRoomMoveListPart(
    log: RoomMoveListLog | null,
    have: RoomMoveListLog.Position | null
): RoomMoveListPart {
    if (log === null) {
        return { after: null, entries: [], hasMore: false, lacks: have && have.digest };
    }
    const held = have === null ? -1 : log.digests.lastIndexOf(have.digest);
    const entries: RoomMoveListLog.Entry[] = [];
    let bytes = 0;
    for (const entry of log.entries.slice(held + 1)) {
        bytes += computeUtf8ByteLength(JSON.stringify(entry));
        if (entries.length > 0 && bytes > PART_BYTES) {
            break;
        }
        entries.push(entry);
    }
    return {
        after: held < 0 ? null : have,
        entries,
        hasMore: held + 1 + entries.length < log.entries.length,
        lacks: held < 0 && have !== null ? have.digest : null
    };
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

/** The own index the part starts at; undefined when an entry before the part is missing or differs. */
function findPartStart(
    own: RoomMoveListLog | null,
    { after, entries }: RoomMoveListPart
): number | 'other-list' | undefined {
    if (after !== null) {
        const index = own?.digests.lastIndexOf(after.digest) ?? -1;
        return index < 0 ? undefined : index + 1;
    }
    const isSameList = own !== null && entries.length > 0 &&
        computeRoomMoveListEntryDigest('', entries[0]) === own.digests[0];
    return isSameList ? 0 : 'other-list';
}

/** A list that replaces another opens after the last entry of that one, so it contradicts nothing. */
function toOtherList(
    own: RoomMoveListLog | null,
    entries: readonly RoomMoveListLog.Entry[],
    { isRefused, prevails }: Pick<RoomMoveListMergeInput, 'prevails'> & { readonly isRefused: boolean; }
): RoomMoveListMerge {
    const contradicted = own?.entries.filter((entry) => entry.revision >= entries[0].revision) ?? [];
    const isSettled = isRefused || (
        (prevails === 'later' || contradicted.length === 0) &&
        isLaterRoomMoveListPosition(entries.at(-1), own?.entries.at(-1))
    );
    return isSettled
        ? { status: 'merged', log: toRoomMoveListLog(entries), dropped: contradicted }
        : { status: 'merged', log: own, dropped: [] };
}

function countKnownEntries(own: RoomMoveListLog, { after, entries }: RoomMoveListPart, start: number): number {
    let digest = after?.digest ?? '';
    for (const [index, entry] of entries.entries()) {
        digest = computeRoomMoveListEntryDigest(digest, entry);
        if (own.digests[start + index] !== digest) {
            return index;
        }
    }
    return entries.length;
}

function toKeptLog(own: RoomMoveListLog, count: number): RoomMoveListLog | null {
    return count === 0 ? null : toRoomMoveListLog(own.entries.slice(0, count));
}
