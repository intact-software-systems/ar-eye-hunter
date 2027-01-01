import {
    addRoomMove,
    addRoomReport,
    type RoomMoveListRecord
} from '@shared/api/room-move-lists/room-move-list-record.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { hashRallarCrdtCanonicalJson } from '@shared/crdt/crdt-hash.ts';

export namespace RoomMoveListLog {
    /** One change a host accepted. A log starts with an opening and holds the entries of that one list. */
    export type Change =
        | { readonly kind: 'opening'; readonly list: RoomMoveListRecord; }
        | { readonly kind: 'move'; readonly requestId: string; readonly move: RoomMoveList.Move; }
        | { readonly kind: 'report'; readonly report: RoomMoveList.Report; };

    export interface Entry {
        /** Counts on over the room's lists, so the entry with the higher number is the later one. */
        readonly revision: number;
        /** The epoch of the appointment under which the host wrote the entry. */
        readonly epoch: number;
        readonly change: Change;
    }

    /** One position of a log. Two logs with the same digest at a revision hold the same entries up to it. */
    export interface Position {
        readonly revision: number;
        readonly epoch: number;
        readonly digest: string;
    }
}

/** What a browser holds of the room's list: its entries, a chained digest of each, and what they add up to. */
export interface RoomMoveListLog {
    readonly entries: readonly RoomMoveListLog.Entry[];
    readonly digests: readonly string[];
    readonly list: RoomMoveListRecord;
}

export function toRoomMoveListLog(entries: readonly RoomMoveListLog.Entry[]): RoomMoveListLog {
    return addRoomMoveListEntries(openRoomMoveListLog(entries[0]), entries.slice(1));
}

export function addRoomMoveListEntries(
    log: RoomMoveListLog,
    entries: readonly RoomMoveListLog.Entry[]
): RoomMoveListLog {
    return entries.reduce(addEntry, log);
}

export function getRoomMoveListPosition(log: RoomMoveListLog | null): RoomMoveListLog.Position | null {
    const last = log?.entries.at(-1);
    return log && last ? toRoomMoveListPosition(last, log.digests.at(-1)!) : null;
}

/** `digest` is the chained one of the entry. */
export function toRoomMoveListPosition(
    { revision, epoch }: RoomMoveListLog.Entry,
    digest: string
): RoomMoveListLog.Position {
    return { revision, epoch, digest };
}

/** Over the entry's own JSON text: a frame and the tab's storage keep the order of its keys. */
export function computeRoomMoveListEntryDigest(previous: string, entry: RoomMoveListLog.Entry): string {
    return hashRallarCrdtCanonicalJson(previous + JSON.stringify(entry));
}

/** Whether `left` was written later: the newer appointment first, then the higher revision. */
export function isLaterRoomMoveListPosition(
    left: RoomMoveListLog.Position | RoomMoveListLog.Entry | null | undefined,
    right: RoomMoveListLog.Position | RoomMoveListLog.Entry | null | undefined
): boolean {
    if (!left || !right) {
        return !!left;
    }
    return left.epoch === right.epoch ? left.revision > right.revision : left.epoch > right.epoch;
}

function openRoomMoveListLog(opening: RoomMoveListLog.Entry): RoomMoveListLog {
    if (opening.change.kind !== 'opening') {
        throw new TypeError('A room move list log starts with its opening');
    }
    return {
        entries: [opening],
        digests: [computeRoomMoveListEntryDigest('', opening)],
        list: opening.change.list
    };
}

function addEntry(log: RoomMoveListLog, entry: RoomMoveListLog.Entry): RoomMoveListLog {
    if (entry.revision !== log.entries.at(-1)!.revision + 1) {
        throw new TypeError('Room move list entries are not consecutive');
    }
    return {
        list: toChangedList(log.list, entry.change),
        entries: [...log.entries, entry],
        digests: [...log.digests, computeRoomMoveListEntryDigest(log.digests.at(-1)!, entry)]
    };
}

function toChangedList(list: RoomMoveListRecord, change: RoomMoveListLog.Change): RoomMoveListRecord {
    switch (change.kind) {
        case 'opening':
            throw new TypeError('A room move list opens once');
        case 'move':
            if (change.move.number !== list.lastNumber + 1) {
                throw new TypeError('Room moves are not consecutive');
            }
            return addRoomMove(list, change.move);
        case 'report':
            return addRoomReport(list, change.report);
    }
}
