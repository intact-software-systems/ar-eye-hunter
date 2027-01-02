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
    type RoomDeal,
    type RoomPass,
    type RoomShareProof
} from './room-deal.ts';

export const ROOM_MOVE_LIST_LIMITS = {
    seats: 32,
    moves: 2_000,
    moveBytes: 4_096,
    listBytes: 1_048_576,
    resultBytes: 4_096,
    readMoves: 100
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

    /** One entry of the list. An ordinary move has none of `dealt`, `passed` and `proof`, and no entry has two of them. */
    export interface Move {
        readonly number: number;
        readonly seat: number;
        readonly acceptedAtEpochMs: number;
        /** Null on a deal and on a pass. */
        readonly value: ApiJsonValue;
        readonly dealt?: RoomDeal;
        readonly passed?: RoomPass;
        readonly proof?: RoomShareProof;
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

/** The seat this player holds in the list, if any. */
export function resolveRoomMoveListSeat(
    { seats }: Pick<RoomMoveList, 'seats'>,
    principalId: PrincipalId | undefined
): RoomMoveList.Seat['seat'] | undefined {
    return seats.find((candidate) => candidate.principalId === principalId)?.seat;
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
        optional: ['dealt', 'passed', 'proof'],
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
        ...decodeRoomMoveShareFacts(move)
    };
}

function decodeRoomMoveShareFacts(value: unknown): Pick<RoomMoveList.Move, 'dealt' | 'passed' | 'proof'> {
    const { dealt, passed, proof } = requireRecord(value, 'Room move');
    if ([dealt, passed, proof].filter((fact) => fact !== undefined).length > 1) {
        throw new TypeError('Room move is a deal, a pass or a move with a proof');
    }
    return {
        ...(dealt === undefined ? {} : { dealt: decodeRoomDeal(dealt) }),
        ...(passed === undefined ? {} : { passed: decodeRoomPass(passed) }),
        ...(proof === undefined ? {} : { proof: decodeRoomShareProof(proof) })
    };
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
    requireOneOf(result.trust, [status === 'agreed' ? 'player-agreed' : 'player-reported'], 'Room result trust');
    const { trust, lastNumber } = result;
    return { status, trust, lastNumber, reports: decodeRoomMoveListReports(result.reports) } as RoomMoveList.Result;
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
