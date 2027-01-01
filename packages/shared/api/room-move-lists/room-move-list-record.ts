import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import type { GroupRef } from '../group-types.ts';
import { computeRoomMoveListResult } from './compute-room-move-list-result.ts';
import type { RoomMoveList } from './room-move-list.ts';

/** What the one who runs a list keeps of it beside the moves: the server in one row, a host in its browser. */
export interface RoomMoveListRecord {
    readonly roomRef: GroupRef;
    readonly listId: string;
    readonly rulesId: string;
    readonly seats: readonly RoomMoveList.Seat[];
    readonly openedAtEpochMs: number;
    readonly lastNumber: number;
    /** The summed size of the list's move values, which bounds what a replacement or the room's deletion removes. */
    readonly listBytes: number;
    /** Reports at `lastNumber` only: an accepted move removes them. */
    readonly reports: readonly RoomMoveList.Report[];
}

/** An accepted move removes the reports made before it: they judged a shorter list. */
export function addRoomMove(list: RoomMoveListRecord, move: RoomMoveList.Move): RoomMoveListRecord {
    return {
        ...list,
        lastNumber: move.number,
        listBytes: list.listBytes + computeRoomMoveListValueBytes(move.value),
        reports: []
    };
}

export function addRoomReport(list: RoomMoveListRecord, report: RoomMoveList.Report): RoomMoveListRecord {
    return { ...list, reports: [...list.reports, report] };
}

export function computeRoomMoveListValueBytes(value: RoomMoveList.Move['value']): number {
    return computeUtf8ByteLength(JSON.stringify(value));
}

export function toRoomMoveList(record: RoomMoveListRecord): RoomMoveList {
    return {
        listId: record.listId,
        rulesId: record.rulesId,
        seats: record.seats,
        openedAtEpochMs: record.openedAtEpochMs,
        lastNumber: record.lastNumber,
        result: computeRoomMoveListResult(record)
    };
}
