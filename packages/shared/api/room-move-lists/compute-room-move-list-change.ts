import { jsonEquals } from '../../repository/state-utils.ts';
import { Either } from '../../resilience/Either.ts';
import type { GroupRef, GroupSnapshot } from '../group-types.ts';
import { computeRoomMoveListResult } from './compute-room-move-list-result.ts';
import { computePresentRoomPlayers, isPresentRoomPlayer, type RoomPlayerSession } from './present-room-players.ts';
import type { RoomMoveListChange } from './room-move-list-change.ts';
import {
    addRoomMove,
    addRoomReport,
    computeRoomMoveListValueBytes,
    toRoomMoveList,
    type RoomMoveListRecord
} from './room-move-list-record.ts';
import { resolveRoomMoveListSeat, ROOM_MOVE_LIST_LIMITS, type RoomMoveList } from './room-move-list.ts';

export interface RoomMoveListState {
    /** Null when the room is gone or has ended. */
    readonly snapshot: GroupSnapshot | null;
    readonly nowEpochMs: number;
    readonly list: RoomMoveListRecord | null;
}

/** What one accepted change stores; `null` when the current list already holds what was asked. */
export interface RoomMoveListWrite {
    readonly list: RoomMoveListRecord;
    readonly move: RoomMoveList.Move | null;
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
    { snapshot, nowEpochMs, list }: RoomMoveListState,
    player: RoomPlayerSession,
    change: RoomMoveListChange
): ComputedRoomMoveListChange {
    if (snapshot === null || !isPresentRoomPlayer(snapshot, player, nowEpochMs)) {
        return toRefusal('not-present-player');
    }
    switch (change.action) {
        case 'open':
            return computeRoomMoveListOpening({ snapshot, nowEpochMs, list }, change);
        case 'append':
            return computeRoomMoveAppend({ list, nowEpochMs }, change, player.principalId);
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
    const playerCount = match ? snapshot.group.maxMembers : change.playerCount;
    if (playerCount !== undefined && players.length !== playerCount) {
        return toRefusal('players-missing');
    }
    if (list && list.reports.length === 0 && list.seats.some((seat) => players.includes(seat.principalId))) {
        return toRefusal('list-in-use');
    }
    if (players.length > ROOM_MOVE_LIST_LIMITS.seats) {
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
    return { outcome: { status: 'opened', list: toRoomMoveList(opened) }, write: { list: opened, move: null } };
}

function computeRoomMoveAppend(
    { list: stored, nowEpochMs }: Pick<RoomMoveListState, 'list' | 'nowEpochMs'>,
    change: RoomMoveListChange.Append,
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
    if (change.expectedNumber !== list.lastNumber + 1) {
        return toRefusal('number-conflict');
    }
    const canAlert = (alerted: number) =>
        alerted !== seat && list.seats.some((candidate) => candidate.seat === alerted);
    if (change.alertSeats?.every(canAlert) === false) {
        return toRefusal('alert-seat-invalid');
    }
    const moveBytes = computeRoomMoveListValueBytes(change.value);
    if (moveBytes > ROOM_MOVE_LIST_LIMITS.moveBytes) {
        return toRefusal('move-too-large');
    }
    if (change.expectedNumber > ROOM_MOVE_LIST_LIMITS.moves) {
        return toRefusal('move-limit');
    }
    if (list.listBytes + moveBytes > ROOM_MOVE_LIST_LIMITS.listBytes) {
        return toRefusal('list-too-large');
    }
    const move = { number: change.expectedNumber, seat, acceptedAtEpochMs: nowEpochMs, value: change.value };
    return {
        outcome: { status: 'appended', move },
        write: { list: addRoomMove(list, move), move }
    };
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
    const reported = earlier
        ? list
        : addRoomReport(list, { seat, value: change.value });
    const result = computeRoomMoveListResult(reported);
    if (result === null) {
        throw new TypeError('A reported room result needs its report');
    }
    return { outcome: { status: 'reported', result }, write: earlier ? null : { list: reported, move: null } };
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
    const seat = resolveRoomMoveListSeat(list, principalId);
    return seat === undefined ? Either.ofLeft('not-seated') : Either.ofRight({ list, seat });
}

function toRoomRef({ group: { applicationId, workspaceId, groupId } }: GroupSnapshot): GroupRef {
    return { applicationId, workspaceId, groupId };
}
