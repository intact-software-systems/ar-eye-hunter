import type { ApiJsonValue } from '../api-json-value.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireExactOptionalKeys,
    requireOneOf,
    requirePositiveInteger,
    requireRecord
} from '../exact-object-decoding.ts';
import { assertValidRallarJsonPayload } from '../rallar-validation.ts';
import { decodeRoomMoveListId } from './decode-room-move-list-id.ts';
import {
    decodeRoomMove,
    decodeRoomMoveList,
    decodeRoomMoveListResult,
    ROOM_MOVE_LIST_LIMITS,
    type RoomMoveList
} from './room-move-list.ts';

export namespace RoomMoveListChange {
    export interface Open {
        readonly action: 'open';
        readonly listId: string;
        readonly rulesId: string;
        /** The list opens only with exactly this many players present; absent when any number will do. */
        readonly playerCount?: number;
    }

    export interface Append {
        readonly action: 'append';
        readonly listId: string;
        readonly expectedNumber: number;
        readonly value: ApiJsonValue;
        /**
         * The seats whose away players the server shall tell about this move; absent when it tells nobody. The mover's
         * page names them, because the server does not know whose turn it is. Only a list on the server takes them.
         */
        readonly alertSeats?: readonly RoomMoveList.Seat['seat'][];
    }

    export interface Report {
        readonly action: 'report';
        readonly listId: string;
        readonly lastNumber: number;
        readonly value: ApiJsonValue;
    }

    export type Refusal = typeof ROOM_MOVE_LIST_REFUSALS[number];

    export interface Refused {
        readonly status: 'refused';
        readonly code: Refusal;
    }

    export interface Opened {
        readonly status: 'opened';
        readonly list: RoomMoveList;
    }

    export interface Appended {
        readonly status: 'appended';
        readonly move: RoomMoveList.Move;
    }

    export interface Reported {
        readonly status: 'reported';
        readonly result: RoomMoveList.Result;
    }

    /** What the server or the host decided for one request id; a retry with that id gets the same outcome. */
    export type Outcome = Opened | Appended | Reported | Refused;
}

export type RoomMoveListChange = RoomMoveListChange.Open | RoomMoveListChange.Append | RoomMoveListChange.Report;

export const ROOM_MOVE_LIST_REFUSALS = [
    'not-present-player',
    'too-many-players',
    'another-match',
    'players-missing',
    'rules-differ',
    'list-in-use',
    'list-unavailable',
    'not-seated',
    'number-conflict',
    'result-final',
    'already-reported',
    'move-too-large',
    'result-too-large',
    'move-limit',
    'list-too-large',
    'alert-seat-invalid',
    'alerts-need-server'
] as const;

export function decodeRoomMoveListChange(value: unknown): RoomMoveListChange {
    const change = requireRecord(value, 'Room move list change');
    const action = requireOneOf(change.action, ['open', 'append', 'report'], 'Room move list action');
    const listId = decodeRoomMoveListId(change.listId, 'Room move list id');
    switch (action) {
        case 'open':
            requireExactOptionalKeys({
                value: change,
                required: ['action', 'listId', 'rulesId'],
                optional: ['playerCount'],
                label: 'Room move list opening'
            });
            return {
                action,
                listId,
                rulesId: decodeRoomMoveListId(change.rulesId, 'Room move list rules id'),
                ...('playerCount' in change ? { playerCount: decodePlayerCount(change.playerCount) } : {})
            };
        case 'append':
            requireExactOptionalKeys({
                value: change,
                required: ['action', 'listId', 'expectedNumber', 'value'],
                optional: ['alertSeats'],
                label: 'Room move'
            });
            requirePositiveInteger(change.expectedNumber, 'Expected room move number');
            return {
                action,
                listId,
                expectedNumber: change.expectedNumber,
                value: decodeJsonPayload(change.value, 'move'),
                ...('alertSeats' in change ? { alertSeats: decodeAlertSeats(change.alertSeats) } : {})
            };
        case 'report':
            requireExactKeys(change, ['action', 'listId', 'lastNumber', 'value'], 'Room result report');
            requireEpoch(change.lastNumber, 'Reported last room move number');
            return { action, listId, lastNumber: change.lastNumber, value: decodeJsonPayload(change.value, 'result') };
    }
}

export function decodeRoomMoveListOutcome(value: unknown): RoomMoveListChange.Outcome {
    const outcome = requireRecord(value, 'Room move list outcome');
    const status = requireOneOf(
        outcome.status,
        ['opened', 'appended', 'reported', 'refused'],
        'Room move list outcome status'
    );
    switch (status) {
        case 'opened':
            requireExactKeys(outcome, ['status', 'list'], 'Opened room move list');
            return { status, list: decodeRoomMoveList(outcome.list) };
        case 'appended':
            requireExactKeys(outcome, ['status', 'move'], 'Appended room move');
            return { status, move: decodeRoomMove(outcome.move) };
        case 'reported':
            requireExactKeys(outcome, ['status', 'result'], 'Reported room result');
            return { status, result: decodeRoomMoveListResult(outcome.result) };
        case 'refused':
            requireExactKeys(outcome, ['status', 'code'], 'Refused room move list change');
            return { status, code: requireOneOf(outcome.code, ROOM_MOVE_LIST_REFUSALS, 'Room move list refusal') };
    }
}

function decodePlayerCount(value: unknown): number {
    requirePositiveInteger(value, 'Room move list player count');
    return value;
}

function decodeAlertSeats(value: unknown): readonly number[] {
    const limit = ROOM_MOVE_LIST_LIMITS.seats;
    if (
        !Array.isArray(value) || value.length === 0 || value.length > limit || new Set(value).size !== value.length
    ) {
        throw new TypeError(`Alerted seats must be 1 to ${limit} different seats`);
    }
    for (const seat of value) {
        requirePositiveInteger(seat, 'Alerted seat');
        if (seat > limit) {
            throw new TypeError(`Alerted seat must be at most ${limit}`);
        }
    }
    return value;
}

/** The general payload limit applies here; the smaller limit of a move or a result is a typed refusal. */
function decodeJsonPayload(value: unknown, path: string): ApiJsonValue {
    assertValidRallarJsonPayload(value, { path });
    return value as ApiJsonValue;
}
