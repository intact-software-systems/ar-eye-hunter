import { decodeAppChosenId } from '../../encoding/decode-app-chosen-id.ts';
import type { ApiJsonValue } from '../api-json-value.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requirePositiveInteger,
    requireRecord
} from '../exact-object-decoding.ts';
import { assertValidRallarJsonPayload } from '../rallar-validation.ts';
import {
    decodeRoomMove,
    decodeRoomMoveList,
    decodeRoomMoveListResult,
    type RoomMoveList
} from './room-move-list.ts';

export namespace RoomMoveListChange {
    export interface Open {
        readonly action: 'open';
        readonly listId: string;
        readonly rulesId: string;
    }

    export interface Append {
        readonly action: 'append';
        readonly listId: string;
        readonly expectedNumber: number;
        readonly value: ApiJsonValue;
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
    'list-too-large'
] as const;

export function decodeRoomMoveListChange(value: unknown): RoomMoveListChange {
    const change = requireRecord(value, 'Room move list change');
    const action = requireOneOf(change.action, ['open', 'append', 'report'], 'Room move list action');
    const listId = decodeAppChosenId(change.listId, 'Room move list id');
    switch (action) {
        case 'open':
            requireExactKeys(change, ['action', 'listId', 'rulesId'], 'Room move list opening');
            return { action, listId, rulesId: decodeAppChosenId(change.rulesId, 'Room move list rules id') };
        case 'append':
            requireExactKeys(change, ['action', 'listId', 'expectedNumber', 'value'], 'Room move');
            requirePositiveInteger(change.expectedNumber, 'Expected room move number');
            return {
                action,
                listId,
                expectedNumber: change.expectedNumber,
                value: decodeJsonPayload(change.value, 'move')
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

/** The general payload limit applies here; the smaller limit of a move or a result is a typed refusal. */
function decodeJsonPayload(value: unknown, path: string): ApiJsonValue {
    assertValidRallarJsonPayload(value, { path });
    return value as ApiJsonValue;
}
