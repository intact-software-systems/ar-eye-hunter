import { jsonEquals } from '../../repository/state-utils.ts';
import { Either } from '../../resilience/Either.ts';
import type { GroupRef, GroupSnapshot } from '../group-types.ts';
import {
    computeRequestedRoomMove,
    type RequestedRoomMove,
    type RoomMoveRequest
} from './compute-requested-room-move.ts';
import { computeRoomMoveListResult } from './compute-room-move-list-result.ts';
import { isRoomMoveListInUse } from './is-room-move-list-in-use.ts';
import {
    computePresentRoomPlayers,
    hasEnoughRoomPlayers,
    isPresentRoomPlayer,
    type RoomPlayerSession
} from './present-room-players.ts';
import type { RoomMoveListChange } from './room-move-list-change.ts';
import {
    addRoomMove,
    addRoomReport,
    computeRoomMoveBytes,
    computeRoomMoveListValueBytes,
    toRoomMoveList,
    type RoomMoveListRecord
} from './room-move-list-record.ts';
import { ROOM_MOVE_LIST_LIMITS, type RoomMoveList } from './room-move-list.ts';
import type { RoomHiddenState, RoomSharesRecord } from './room-shares.ts';

export interface RoomMoveListState {
    /** Null when the room is gone or has ended. */
    readonly snapshot: GroupSnapshot | null;
    readonly nowEpochMs: number;
    readonly list: RoomMoveListRecord | null;
    /** Null where the list runs without a place for hidden values: a deal, a pass and a proof are refused there. */
    readonly hidden: RoomHiddenState | null;
}

/** What one accepted change stores; `null` when the current list already holds what was asked. */
export interface RoomMoveListWrite {
    readonly list: RoomMoveListRecord;
    readonly move: RoomMoveList.Move | null;
    /** The shares that a deal made or a pass changed; null for every other change. */
    readonly shares: RoomSharesRecord | null;
}

export interface ComputedRoomMoveListChange {
    readonly outcome: RoomMoveListChange.Outcome;
    readonly write: RoomMoveListWrite | null;
}

interface SeatedList {
    readonly list: RoomMoveListRecord;
    readonly seat: number;
}

/** The one rule of a move list, wherever the list is run. Whoever calls it has established whose session asks. */
export function computeRoomMoveListChange(
    { snapshot, nowEpochMs, list, hidden }: RoomMoveListState,
    player: RoomPlayerSession,
    change: RoomMoveListChange
): ComputedRoomMoveListChange {
    if (snapshot === null || !isPresentRoomPlayer(snapshot, player, nowEpochMs)) {
        return toRefusal('not-present-player');
    }
    switch (change.action) {
        case 'open':
            return computeRoomMoveListOpening({ snapshot, nowEpochMs, list, hidden }, change);
        case 'append':
        case 'deal':
        case 'pass':
            return computeRoomMove({ list, nowEpochMs, hidden }, change, player.principalId);
        case 'report':
            return computeRoomResultReport(list, change, player.principalId);
    }
}

interface OpeningState extends RoomMoveListState {
    readonly snapshot: GroupSnapshot;
}

function computeRoomMoveListOpening(
    { snapshot, nowEpochMs, list }: OpeningState,
    change: RoomMoveListChange.Open
): ComputedRoomMoveListChange {
    if (list?.listId === change.listId) {
        return list.rulesId === change.rulesId
            ? { outcome: { status: 'opened', list: toRoomMoveList(list) }, write: null }
            : toRefusal('rules-differ');
    }
    const players = computePresentRoomPlayers(snapshot, nowEpochMs).map((member) => member.principalId);
    const match = snapshot.group.eventRoom?.destination;
    if (match && change.listId !== match.matchId) {
        return toRefusal('another-match');
    }
    if (!hasEnoughRoomPlayers(snapshot.group, players.length) || players.length < (change.seatCount ?? 0)) {
        return toRefusal('players-missing');
    }
    if (list && isRoomMoveListInUse(toRoomMoveList(list), players)) {
        return toRefusal('list-in-use');
    }
    if (players.length > (change.seatCount ?? ROOM_MOVE_LIST_LIMITS.seats)) {
        return toRefusal('too-many-players');
    }
    const opened: RoomMoveListRecord = {
        roomRef: toRoomRef(snapshot),
        listId: change.listId,
        rulesId: change.rulesId,
        seats: players.map((principalId, index) => ({ seat: index + 1, principalId })),
        openedAtEpochMs: nowEpochMs,
        lastNumber: 0,
        listBytes: 0,
        reports: []
    };
    return {
        outcome: { status: 'opened', list: toRoomMoveList(opened) },
        write: { list: opened, move: null, shares: null }
    };
}

function computeRoomMove(
    { list: stored, nowEpochMs, hidden }: Omit<RoomMoveListState, 'snapshot'>,
    change: RoomMoveRequest,
    principalId: string
): ComputedRoomMoveListChange {
    const seated = resolveSeatedList(stored, change.listId, principalId);
    if (seated.right === undefined) {
        return toRefusal(seated.left!);
    }
    const { list, seat } = seated.right;
    if (computeRoomMoveListResult(list)?.status === 'agreed') {
        return toRefusal('result-final');
    }
    if (change.action !== 'pass' && change.expectedNumber !== list.lastNumber + 1) {
        return toRefusal('number-conflict');
    }
    if (change.action === 'append' && !canAlertSeats(list, seat, change.alertSeats ?? [])) {
        return toRefusal('alert-seat-invalid');
    }
    const next = { number: list.lastNumber + 1, seat, acceptedAtEpochMs: nowEpochMs };
    return computeRequestedRoomMove({ list, next, hidden }, change).fold(
        toRefusal,
        (requested) => computeMoveAcceptance(list, requested)
    );
}

/** A move alerts the other seats of its list only. */
function canAlertSeats(list: RoomMoveListRecord, mover: number, alertSeats: readonly number[]): boolean {
    return alertSeats.every((alerted) => alerted !== mover && list.seats.some(({ seat }) => seat === alerted));
}

function computeMoveAcceptance(
    list: RoomMoveListRecord,
    { move, shares }: RequestedRoomMove
): ComputedRoomMoveListChange {
    const moveBytes = computeRoomMoveBytes(move);
    if (moveBytes > ROOM_MOVE_LIST_LIMITS.moveBytes) {
        return toRefusal('move-too-large');
    }
    if (move.number > ROOM_MOVE_LIST_LIMITS.moves) {
        return toRefusal('move-limit');
    }
    if (list.listBytes + moveBytes > ROOM_MOVE_LIST_LIMITS.listBytes) {
        return toRefusal('list-too-large');
    }
    return { outcome: { status: 'appended', move }, write: { list: addRoomMove(list, move), move, shares } };
}

function computeRoomResultReport(
    stored: RoomMoveListRecord | null,
    change: RoomMoveListChange.Report,
    principalId: string
): ComputedRoomMoveListChange {
    const seated = resolveSeatedList(stored, change.listId, principalId);
    if (seated.right === undefined) {
        return toRefusal(seated.left!);
    }
    const { list, seat } = seated.right;
    if (change.lastNumber !== list.lastNumber) {
        return toRefusal('number-conflict');
    }
    if (computeRoomMoveListValueBytes(change.value) > ROOM_MOVE_LIST_LIMITS.resultBytes) {
        return toRefusal('result-too-large');
    }
    const earlier = list.reports.find((report) => report.seat === seat);
    if (earlier && !jsonEquals(earlier.value, change.value)) {
        return toRefusal('already-reported');
    }
    if (computeRoomMoveListResult(list)?.status === 'agreed' && !jsonEquals(list.reports[0].value, change.value)) {
        return toRefusal('result-final');
    }
    const reported = earlier
        ? list
        : addRoomReport(list, { seat, value: change.value });
    const result = computeRoomMoveListResult(reported);
    if (result === null) {
        throw new TypeError('A reported room result needs its report');
    }
    return {
        outcome: { status: 'reported', result },
        write: earlier ? null : { list: reported, move: null, shares: null }
    };
}

function toRefusal(code: RoomMoveListChange.Refusal): ComputedRoomMoveListChange {
    return { outcome: { status: 'refused', code }, write: null };
}

function resolveSeatedList(
    list: RoomMoveListRecord | null,
    listId: string,
    principalId: string
): Either<RoomMoveListChange.Refusal, SeatedList> {
    if (list?.listId !== listId) {
        return Either.ofLeft('list-unavailable');
    }
    const seated = list.seats.find((candidate) => candidate.principalId === principalId);
    return seated ? Either.ofRight({ list, seat: seated.seat }) : Either.ofLeft('not-seated');
}

function toRoomRef({ group: { applicationId, workspaceId, groupId } }: GroupSnapshot): GroupRef {
    return { applicationId, workspaceId, groupId };
}
