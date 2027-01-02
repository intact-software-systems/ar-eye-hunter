import type { ApiJsonValue } from '../api-json-value.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireExactOptionalKeys,
    requireOneOf,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../exact-object-decoding.ts';
import type { PrincipalId } from '../group-types.ts';
import { decodeRoomMoveListId } from './decode-room-move-list-id.ts';
import {
    decodeRoomDeal,
    decodeRoomPass,
    decodeRoomShareProof,
    decodeRoomTake,
    type RoomDeal,
    type RoomPass,
    type RoomShareProof,
    type RoomTake
} from './room-deal.ts';
import { decodeRolledValues, decodeRoomRoll, type RoomRoll } from './room-roll.ts';

export const ROOM_MOVE_LIST_LIMITS = {
    seats: 32,
    moves: 2_000,
    moveBytes: 4_096,
    listBytes: 1_048_576,
    resultBytes: 4_096,
    readMoves: 100,
    /** More dice than a turn of a board or dice game throws at once, and at most 81 bytes of values in a move. */
    rollDice: 20,
    /** A percentile die, the largest die in common use; a list does not need wider random numbers. */
    rollSides: 100
} as const;

/** The room's current list of moves. Whoever runs it, the server or the room's host, orders and stamps the moves and never judges one. */
export interface RoomMoveList {
    readonly listId: string;
    readonly rulesId: string;
    readonly seats: readonly RoomMoveList.Seat[];
    readonly openedAtEpochMs: number;
    readonly lastNumber: number;
    readonly result: RoomMoveList.Result | null;
}

export namespace RoomMoveList {
    export interface Seat {
        readonly seat: number;
        readonly principalId: PrincipalId;
    }

    /**
     * One entry of the list: a deal with `dealt`, a pass with `passed`, or a move. Only a move can have a `proof`, a `take`
     * and a `roll`, in any combination.
     */
    export interface Move {
        readonly number: number;
        readonly seat: number;
        readonly acceptedAtEpochMs: number;
        /** Null on a deal and on a pass. */
        readonly value: ApiJsonValue;
        readonly dealt?: RoomDeal;
        readonly passed?: RoomPass;
        /** Speaks about the seat's share as it was before the `take` of the same move. */
        readonly proof?: RoomShareProof;
        /** What the seat took from a pile with this move, also when the rules do not allow it. */
        readonly take?: RoomTake;
        /** The dice that the player asked for. A page checks them against its rules. */
        readonly roll?: RoomRoll;
        /** What the server rolled for `roll`, one value for each of the dice. Present exactly when `roll` is. */
        readonly rolled?: readonly number[];
    }

    export interface Report {
        readonly seat: number;
        readonly value: ApiJsonValue;
    }

    /**
     * What the players said at the list's last move. `agreed` is final. The trust values say that players made the
     * claim, so neither is assignable to a match trust level that names the server as the judge.
     */
    export type Result =
        | {
            readonly status: 'agreed';
            readonly trust: 'player-agreed';
            readonly lastNumber: number;
            readonly reports: readonly Report[];
        }
        | {
            readonly status: 'unconfirmed' | 'disputed';
            readonly trust: 'player-reported';
            readonly lastNumber: number;
            readonly reports: readonly Report[];
        };

    /** The list with the moves from the asked number on, at most `ROOM_MOVE_LIST_LIMITS.readMoves` of them. */
    export interface Read {
        readonly list: RoomMoveList | null;
        readonly moves: readonly Move[];
    }
}

export function decodeRoomMoveList(value: unknown): RoomMoveList {
    const list = requireRecord(value, 'Room move list');
    requireExactKeys(
        list,
        ['listId', 'rulesId', 'seats', 'openedAtEpochMs', 'lastNumber', 'result'],
        'Room move list'
    );
    requireEpoch(list.openedAtEpochMs, 'Room move list opening');
    requireEpoch(list.lastNumber, 'Room move list last number');
    const result = list.result === null ? null : decodeRoomMoveListResult(list.result);
    if (result !== null && result.lastNumber !== list.lastNumber) {
        throw new TypeError('Room move list result belongs to an earlier move');
    }
    return {
        listId: decodeRoomMoveListId(list.listId, 'Room move list id'),
        rulesId: decodeRoomMoveListId(list.rulesId, 'Room move list rules id'),
        seats: decodeRoomMoveListSeats(list.seats),
        openedAtEpochMs: list.openedAtEpochMs,
        lastNumber: list.lastNumber,
        result
    };
}

export function decodeRoomMoveListRead(value: unknown): RoomMoveList.Read {
    const read = requireRecord(value, 'Room move list read');
    requireExactKeys(read, ['list', 'moves'], 'Room move list read');
    const list = read.list === null ? null : decodeRoomMoveList(read.list);
    const moves = decodeEntries(read.moves, 'Room moves', decodeRoomMove);
    if (moves.some((move, index) => move.number !== moves[0].number + index)) {
        throw new TypeError('Room moves are not consecutive');
    }
    if (moves.length > 0 && (list === null || moves[moves.length - 1].number > list.lastNumber)) {
        throw new TypeError('Room moves pass the end of their list');
    }
    return { list, moves };
}

export function decodeRoomMove(value: unknown): RoomMoveList.Move {
    const move = requireRecord(value, 'Room move');
    requireExactOptionalKeys({
        value: move,
        required: ['number', 'seat', 'acceptedAtEpochMs', 'value'],
        optional: ['dealt', 'passed', 'proof', 'take', 'roll', 'rolled'],
        label: 'Room move'
    });
    requirePositiveInteger(move.number, 'Room move number');
    requirePositiveInteger(move.seat, 'Room move seat');
    requireEpoch(move.acceptedAtEpochMs, 'Room move time');
    return {
        number: move.number,
        seat: move.seat,
        acceptedAtEpochMs: move.acceptedAtEpochMs,
        value: move.value as ApiJsonValue,
        ...decodeRoomMoveShareFacts(move),
        ...decodeRoomMoveRoll(move)
    };
}

function decodeRoomMoveShareFacts(value: unknown): Pick<RoomMoveList.Move, 'dealt' | 'passed' | 'proof' | 'take'> {
    const { dealt, passed, proof, take } = requireRecord(value, 'Room move');
    if ([dealt, passed, proof ?? take].filter((fact) => fact !== undefined).length > 1) {
        throw new TypeError('Room move is a deal, a pass or a move with a proof or a take');
    }
    return {
        ...(dealt === undefined ? {} : { dealt: decodeRoomDeal(dealt) }),
        ...(passed === undefined ? {} : { passed: decodeRoomPass(passed) }),
        ...(proof === undefined ? {} : { proof: decodeRoomShareProof(proof) }),
        ...(take === undefined ? {} : { take: decodeRoomTake(take) })
    };
}

function decodeRoomMoveRoll(value: unknown): Pick<RoomMoveList.Move, 'roll' | 'rolled'> {
    const { dealt, passed, roll, rolled } = requireRecord(value, 'Room move');
    if (roll === undefined && rolled === undefined) {
        return {};
    }
    if (dealt !== undefined || passed !== undefined) {
        throw new TypeError('Room move that deals or passes has no roll');
    }
    const asked = decodeRoomRoll(roll);
    return { roll: asked, rolled: decodeRolledValues(rolled, asked) };
}

export function decodeRoomMoveListSeats(value: unknown): readonly RoomMoveList.Seat[] {
    const seats = decodeEntries(value, 'Room move list seats', (entry, index) => {
        const seat = requireRecord(entry, 'Room move list seat');
        requireExactKeys(seat, ['seat', 'principalId'], 'Room move list seat');
        requireString(seat.principalId, 'Room move list player');
        if (seat.seat !== index + 1) {
            throw new TypeError('Room move list seats are not numbered from one');
        }
        return { seat: index + 1, principalId: seat.principalId };
    });
    if (seats.length === 0 || new Set(seats.map((seat) => seat.principalId)).size !== seats.length) {
        throw new TypeError('Room move list needs distinct seated players');
    }
    return seats;
}

export function decodeRoomMoveListReports(value: unknown): readonly RoomMoveList.Report[] {
    return decodeEntries(value, 'Room result reports', (entry) => {
        const report = requireRecord(entry, 'Room result report');
        requireExactKeys(report, ['seat', 'value'], 'Room result report');
        requirePositiveInteger(report.seat, 'Room result seat');
        return { seat: report.seat, value: report.value as ApiJsonValue };
    });
}

export function decodeRoomMoveListResult(value: unknown): RoomMoveList.Result {
    const result = requireRecord(value, 'Room result');
    requireExactKeys(result, ['status', 'trust', 'lastNumber', 'reports'], 'Room result');
    const status = requireOneOf(result.status, ['agreed', 'unconfirmed', 'disputed'], 'Room result status');
    requireEpoch(result.lastNumber, 'Room result last number');
    const { lastNumber } = result;
    const reports = decodeRoomMoveListReports(result.reports);
    if (result.trust !== (status === 'agreed' ? 'player-agreed' : 'player-reported')) {
        throw new TypeError('Room result trust differs from its status');
    }
    return status === 'agreed'
        ? { status, trust: 'player-agreed', lastNumber, reports }
        : { status, trust: 'player-reported', lastNumber, reports };
}

function decodeEntries<Entry>(
    value: unknown,
    label: string,
    decodeEntry: (entry: unknown, index: number) => Entry
): readonly Entry[] {
    if (!Array.isArray(value)) {
        throw new TypeError(`${label} must be a list`);
    }
    return value.map(decodeEntry);
}
