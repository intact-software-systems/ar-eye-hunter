import { computeRoomMoveListResult } from '@shared/api/room-move-lists/compute-room-move-list-result.ts';
import {
    addRoomMove,
    addRoomReport,
    type RoomMoveListRecord
} from '@shared/api/room-move-lists/room-move-list-record.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { hashRallarCrdtCanonicalJson } from '@shared/crdt/crdt-hash.ts';

export namespace RoomMoveListLog {
    /** One thing a host accepted or did. A log starts with an opening and holds the entries of that one list. */
    export type Change =
        | {
            readonly kind: 'opening';
            readonly list: RoomMoveListRecord;
            readonly hostPrincipalId: string;
        }
        | { readonly kind: 'move'; readonly requestId: string; readonly move: RoomMoveList.Move; }
        | { readonly kind: 'report'; readonly report: RoomMoveList.Report; }
        /** The host is about to appoint this successor; null when it stays the host after all. */
        | { readonly kind: 'successor'; readonly principalId: string | null; }
        /** Another player runs the list from here on. `isOver` when the host before it played and left. */
        | { readonly kind: 'host'; readonly principalId: string; readonly isOver: boolean; };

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
    readonly hostPrincipalId: string;
    readonly successorPrincipalId: string | null;
    readonly isOver: boolean;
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
    return log && last ? { revision: last.revision, epoch: last.epoch, digest: log.digests.at(-1)! } : null;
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

/** Whether the list ends because its host left without a hand-over: it had a seat, and its players agreed on nothing yet. */
export function endsWithoutItsHost(log: RoomMoveListLog, nextHostPrincipalId: string): boolean {
    return log.isOver || (
        nextHostPrincipalId !== log.hostPrincipalId && nextHostPrincipalId !== log.successorPrincipalId &&
        log.list.seats.some((seat) => seat.principalId === log.hostPrincipalId) &&
        computeRoomMoveListResult(log.list)?.status !== 'agreed'
    );
}

function openRoomMoveListLog(opening: RoomMoveListLog.Entry): RoomMoveListLog {
    if (opening.change.kind !== 'opening') {
        throw new TypeError('A room move list log starts with its opening');
    }
    return {
        entries: [opening],
        digests: [computeRoomMoveListEntryDigest('', opening)],
        list: opening.change.list,
        hostPrincipalId: opening.change.hostPrincipalId,
        successorPrincipalId: null,
        isOver: false
    };
}

function addEntry(log: RoomMoveListLog, entry: RoomMoveListLog.Entry): RoomMoveListLog {
    if (entry.revision !== log.entries.at(-1)!.revision + 1) {
        throw new TypeError('Room move list entries are not consecutive');
    }
    return {
        ...applyChange(log, entry.change),
        entries: [...log.entries, entry],
        digests: [...log.digests, computeRoomMoveListEntryDigest(log.digests.at(-1)!, entry)]
    };
}

function applyChange(log: RoomMoveListLog, change: RoomMoveListLog.Change): RoomMoveListLog {
    switch (change.kind) {
        case 'opening':
            throw new TypeError('A room move list opens once');
        case 'move':
            if (change.move.number !== log.list.lastNumber + 1) {
                throw new TypeError('Room moves are not consecutive');
            }
            return { ...log, list: addRoomMove(log.list, change.move) };
        case 'report':
            return { ...log, list: addRoomReport(log.list, change.report) };
        case 'successor':
            return { ...log, successorPrincipalId: change.principalId };
        case 'host':
            return { ...log, hostPrincipalId: change.principalId, successorPrincipalId: null, isOver: change.isOver };
    }
}
