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
    decodeRoomDeal,
    decodeRoomDealTexts,
    decodeRoomShareProof,
    decodeRoomTake,
    type RoomDeal,
    type RoomPass,
    type RoomShareProof,
    type RoomTake
} from './room-deal.ts';
import {
    decodeRoomMove,
    decodeRoomMoveList,
    decodeRoomMoveListResult,
    ROOM_MOVE_LIST_LIMITS,
    type RoomMoveList
} from './room-move-list.ts';
import { decodeRoomRoll, type RoomRoll } from './room-roll.ts';

export namespace RoomMoveListChange {
    export interface Open {
        readonly action: 'open';
        readonly listId: string;
        readonly rulesId: string;
        /** Opens only while exactly this many players are present. Absent: with whoever is present. */
        readonly seatCount?: number;
    }

    export interface Append {
        readonly action: 'append';
        readonly listId: string;
        readonly expectedNumber: number;
        readonly value: ApiJsonValue;
        readonly proof?: RoomShareProof;
        /**
         * Takes values from the pile of a deal into this seat's share, all of them or none. A `proof` beside it names the
         * same deal and speaks about the share before. Only a list on the server has a pile.
         */
        readonly take?: RoomTake;
        /**
         * Asks the server to roll dice for this move. It draws the values once the move is fixed, and everyone reads them
         * in the accepted move. Only a list on the server rolls.
         */
        readonly roll?: RoomRoll;
        /**
         * The seats whose away players the server shall tell about this move; absent when it tells nobody. The mover's
         * page names them, because the server does not know whose turn it is. Only a list on the server takes them.
         */
        readonly alertSeats?: readonly RoomMoveList.Seat['seat'][];
    }

    /** Shuffles the values and gives every seat `handSize` of them. The rest is the pile. */
    export interface Deal extends RoomDeal {
        readonly action: 'deal';
        readonly listId: string;
        readonly expectedNumber: number;
    }

    /** Passes values of the player's own share. It names no number, because all seats may pass at once. */
    export interface Pass extends RoomPass {
        readonly action: 'pass';
        readonly listId: string;
        readonly values: readonly string[];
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

export type RoomMoveListChange =
    | RoomMoveListChange.Open
    | RoomMoveListChange.Append
    | RoomMoveListChange.Deal
    | RoomMoveListChange.Pass
    | RoomMoveListChange.Report;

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
    'alerts-need-server',
    'server-only',
    'deal-too-small',
    'deal-unavailable',
    'pass-open',
    'pass-closed',
    'values-not-held',
    'values-held',
    'pile-empty'
] as const;

export function decodeRoomMoveListChange(value: unknown): RoomMoveListChange {
    const change = requireRecord(value, 'Room move list change');
    const action = requireOneOf(change.action, ['open', 'append', 'deal', 'pass', 'report'], 'Room move list action');
    const listId = decodeRoomMoveListId(change.listId, 'Room move list id');
    switch (action) {
        case 'open':
            return { action, listId, ...decodeOpening(change) };
        case 'append':
            return { action, listId, ...decodeAppend(change) };
        case 'deal':
            return { action, listId, ...decodeDeal(change) };
        case 'pass':
            requireExactKeys(change, ['action', 'listId', 'deal', 'values'], 'Room pass');
            requirePositiveInteger(change.deal, 'Room deal number');
            return { action, listId, deal: change.deal, values: decodeRoomDealTexts(change.values, 'Passed values') };
        case 'report':
            requireExactKeys(change, ['action', 'listId', 'lastNumber', 'value'], 'Room result report');
            requireEpoch(change.lastNumber, 'Reported last room move number');
            return { action, listId, lastNumber: change.lastNumber, value: decodeJsonPayload(change.value, 'result') };
    }
}

function decodeOpening(value: unknown): Omit<RoomMoveListChange.Open, 'action' | 'listId'> {
    const change = requireRecord(value, 'Room move list opening');
    requireExactOptionalKeys({
        value: change,
        required: ['action', 'listId', 'rulesId'],
        optional: ['seatCount'],
        label: 'Room move list opening'
    });
    const rulesId = decodeRoomMoveListId(change.rulesId, 'Room move list rules id');
    if (change.seatCount === undefined) {
        return { rulesId };
    }
    requirePositiveInteger(change.seatCount, 'Room move list seat count');
    if (change.seatCount > ROOM_MOVE_LIST_LIMITS.seats) {
        throw new TypeError('Room move list seat count is too large');
    }
    return { rulesId, seatCount: change.seatCount };
}

function decodeAppend(value: unknown): Omit<RoomMoveListChange.Append, 'action' | 'listId'> {
    const change = requireRecord(value, 'Room move');
    requireExactOptionalKeys({
        value: change,
        required: ['action', 'listId', 'expectedNumber', 'value'],
        optional: ['proof', 'take', 'roll', 'alertSeats'],
        label: 'Room move'
    });
    requirePositiveInteger(change.expectedNumber, 'Expected room move number');
    const proof = change.proof === undefined ? undefined : decodeRoomShareProof(change.proof);
    const take = change.take === undefined ? undefined : decodeRoomTake(change.take);
    if (proof !== undefined && take !== undefined && proof.deal !== take.deal) {
        throw new TypeError('Room move names two deals');
    }
    return {
        expectedNumber: change.expectedNumber,
        value: decodeJsonPayload(change.value, 'move'),
        ...(proof && { proof }),
        ...(take && { take }),
        ...(change.roll === undefined ? {} : { roll: decodeAskedRoll(change.roll) }),
        ...(change.alertSeats === undefined ? {} : { alertSeats: decodeAlertSeats(change.alertSeats) })
    };
}

function decodeAskedRoll(value: unknown): RoomRoll {
    const roll = decodeRoomRoll(value);
    const { rollDice, rollSides } = ROOM_MOVE_LIST_LIMITS;
    if (roll.dice > rollDice || roll.sides > rollSides) {
        throw new TypeError(`Room roll must be at most ${rollDice} dice with ${rollSides} sides`);
    }
    return roll;
}

function decodeDeal(value: unknown): Omit<RoomMoveListChange.Deal, 'action' | 'listId'> {
    const { action, listId, expectedNumber, ...deal } = requireRecord(value, 'Room deal');
    requirePositiveInteger(expectedNumber, 'Expected room move number');
    return { expectedNumber, ...decodeRoomDeal(deal) };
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
