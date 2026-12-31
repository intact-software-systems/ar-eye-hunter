import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { computeRoomMoveListResult } from '@shared/api/room-move-lists/compute-room-move-list-result.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { ROOM_MOVE_LIST_LIMITS, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';

import { computePresentRoomPlayers } from './present-room-players.ts';
import { toRoomMoveList, type StoredRoomMoveList } from './room-move-list-storage.ts';

export interface RoomMoveListState {
    readonly snapshot: GroupSnapshot;
    readonly nowEpochMs: number;
    readonly list: StoredRoomMoveList | null;
}

/** What one accepted change stores; `null` when the current list already holds what was asked. */
export interface RoomMoveListWrite {
    readonly list: StoredRoomMoveList;
    readonly move: RoomMoveList.Move | null;
}

export interface ComputedRoomMoveListChange {
    readonly outcome: RoomMoveListChange.Outcome;
    readonly write: RoomMoveListWrite | null;
}

interface SeatedList {
    readonly list: StoredRoomMoveList;
    readonly seat: number;
}

export function computeRoomMoveListOpening(
    { snapshot, nowEpochMs, list }: RoomMoveListState,
    change: RoomMoveListChange.Open
): ComputedRoomMoveListChange {
    if (list?.listId === change.listId) {
        return list.rulesId === change.rulesId
            ? { outcome: { status: 'opened', list: toRoomMoveList(list) }, write: null }
            : toRefusal('rules-differ');
    }
    const players = computePresentRoomPlayers(snapshot, nowEpochMs).map((member) => member.principalId);
    if (list && list.reports.length === 0 && list.seats.some((seat) => players.includes(seat.principalId))) {
        return toRefusal('list-in-use');
    }
    if (players.length > ROOM_MOVE_LIST_LIMITS.seats) {
        return toRefusal('too-many-players');
    }
    const opened: StoredRoomMoveList = {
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

/** An accepted move removes the reports made before it: they judged a shorter list. */
export function computeRoomMoveAppend(
    { list: stored, nowEpochMs }: RoomMoveListState,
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
    const moveBytes = computeJsonBytes(change.value);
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
        write: {
            list: { ...list, lastNumber: move.number, listBytes: list.listBytes + moveBytes, reports: [] },
            move
        }
    };
}

export function computeRoomResultReport(
    { list: stored }: RoomMoveListState,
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
    if (computeJsonBytes(change.value) > ROOM_MOVE_LIST_LIMITS.resultBytes) {
        return toRefusal('result-too-large');
    }
    const earlier = list.reports.find((report) => report.seat === seat);
    if (earlier && !jsonEquals(earlier.value, change.value)) {
        return toRefusal('already-reported');
    }
    const reported = earlier
        ? list
        : { ...list, reports: [...list.reports, { seat, value: change.value }] };
    const result = computeRoomMoveListResult(reported);
    if (result === null) {
        throw new TypeError('A reported room result needs its report');
    }
    return { outcome: { status: 'reported', result }, write: earlier ? null : { list: reported, move: null } };
}

export function toRefusal(code: RoomMoveListChange.Refusal): ComputedRoomMoveListChange {
    return { outcome: { status: 'refused', code }, write: null };
}

function resolveSeatedList(
    list: StoredRoomMoveList | null,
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

function computeJsonBytes(value: RoomMoveList.Move['value']): number {
    return new TextEncoder().encode(JSON.stringify(value)).length;
}
