import type { GroupRef } from '../group-types.ts';
import { computeRoomMoveListResult } from './compute-room-move-list-result.ts';
import type { RoomDeal, RoomPass, RoomShareProof, RoomTake } from './room-deal.ts';
import type { RoomMoveList } from './room-move-list.ts';

/** What the one who runs a list keeps of it beside the moves: the server in one row, a host in its browser. */
export interface RoomMoveListRecord {
    readonly roomRef: GroupRef;
    readonly listId: string;
    readonly rulesId: string;
    readonly seats: readonly RoomMoveList.Seat[];
    readonly openedAtEpochMs: number;
    readonly lastNumber: number;
    /** The summed size of the list's moves, which bounds what a replacement or the room's deletion removes. */
    readonly listBytes: number;
    /** Reports at `lastNumber` only: an accepted move removes them. */
    readonly reports: readonly RoomMoveList.Report[];
}

/** An accepted move removes the reports made before it: they judged a shorter list. */
export function addRoomMove(list: RoomMoveListRecord, move: RoomMoveList.Move): RoomMoveListRecord {
    return {
        ...list,
        lastNumber: move.number,
        listBytes: list.listBytes + computeRoomMoveBytes(move),
        reports: []
    };
}

export function addRoomReport(list: RoomMoveListRecord, report: RoomMoveList.Report): RoomMoveListRecord {
    return { ...list, reports: [...list.reports, report] };
}

/**
 * The size of what a player put into a move: its value, and what makes it a deal, a pass or a move with a proof, a
 * take or a roll. A roll counts with its longest values, so a refusal for size says nothing about the values that were drawn.
 */
export function computeRoomMoveBytes({ value, dealt, passed, proof, take, roll }: RoomMoveList.Move): number {
    return [value, dealt, passed, proof, take].reduce<number>(
        (bytes, part) => part === undefined ? bytes : bytes + computeRoomMoveListValueBytes(part),
        0
    ) +
        (roll === undefined
            ? 0
            : computeRoomMoveListValueBytes({ ...roll, rolled: Array<number>(roll.dice).fill(roll.sides) }));
}

export function computeRoomMoveListValueBytes(
    value: RoomMoveList.Move['value'] | RoomDeal | RoomPass | RoomShareProof | RoomTake
): number {
    return new TextEncoder().encode(JSON.stringify(value)).length;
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
