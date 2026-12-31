import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { requireEpoch, requireExactKeys, requireRecord } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { computeRoomMoveListResult } from '@shared/api/room-move-lists/compute-room-move-list-result.ts';
import { decodeRoomMoveListId } from '@shared/api/room-move-lists/decode-room-move-list-id.ts';
import {
    decodeRoomMove,
    decodeRoomMoveListReports,
    decodeRoomMoveListSeats,
    type RoomMoveList
} from '@shared/api/room-move-lists/room-move-list.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import {
    groupStateChildStorageKey,
    groupStateGroupStorageKey
} from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    decodeStoredGroupStateValue,
    throwGroupStateIdentityCorruption
} from '../group-state/persistence/group-state-persistence-contracts.ts';
import type { JsonWireValue } from '../protocol/json-wire-identity.ts';

/** One row per room. Every append rewrites it, so it holds counters and reports but never the moves. */
export const ROOM_MOVE_LISTS_NAMESPACE = 'group-state:room-move-lists';
/** One row per move of the room's current list, never rewritten. */
export const ROOM_MOVES_NAMESPACE = 'group-state:room-moves';

export interface StoredRoomMoveList {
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

export interface StoredRoomMove {
    readonly roomRef: GroupRef;
    readonly move: RoomMoveList.Move;
}

export function toRoomMoveList(stored: StoredRoomMoveList): RoomMoveList {
    return {
        listId: stored.listId,
        rulesId: stored.rulesId,
        seats: stored.seats,
        openedAtEpochMs: stored.openedAtEpochMs,
        lastNumber: stored.lastNumber,
        result: computeRoomMoveListResult(stored)
    };
}

export function roomMoveStorageKey(roomRef: GroupRef, number: number): string {
    return groupStateChildStorageKey(roomRef, 'move', String(number));
}

export function canonicalStoredRoomMoveList(
    stored: RuntimeStateEntryValue<JsonWireValue>,
    roomRef: GroupRef
): RuntimeStateEntryValue<StoredRoomMoveList> {
    const value = decodeStoredGroupStateValue({
        value: stored.value,
        ref: roomRef,
        storageKey: stored.entry.key,
        decode: decodeStoredRoomMoveList,
        invalidValueMessage: 'Stored room move list is invalid'
    });
    if (stored.entry.key !== groupStateGroupStorageKey(roomRef) || !isSameGroupRef(value.roomRef, roomRef)) {
        throwGroupStateIdentityCorruption(stored.entry.key, 'room move list');
    }
    return { entry: stored.entry, value };
}

export function canonicalStoredRoomMove(
    stored: RuntimeStateEntryValue<JsonWireValue>,
    roomRef: GroupRef
): RuntimeStateEntryValue<StoredRoomMove> {
    const value = decodeStoredGroupStateValue({
        value: stored.value,
        ref: roomRef,
        storageKey: stored.entry.key,
        decode: decodeStoredRoomMove,
        invalidValueMessage: 'Stored room move is invalid'
    });
    if (
        stored.entry.key !== roomMoveStorageKey(roomRef, value.move.number) || !isSameGroupRef(value.roomRef, roomRef)
    ) {
        throwGroupStateIdentityCorruption(stored.entry.key, 'room move');
    }
    return { entry: stored.entry, value };
}

function decodeStoredRoomMoveList(value: JsonWireValue): StoredRoomMoveList {
    const stored = requireRecord(value, 'Stored room move list');
    requireExactKeys(
        stored,
        ['roomRef', 'listId', 'rulesId', 'seats', 'openedAtEpochMs', 'lastNumber', 'listBytes', 'reports'],
        'Stored room move list'
    );
    requireEpoch(stored.openedAtEpochMs, 'Stored room move list opening');
    requireEpoch(stored.lastNumber, 'Stored room move list last number');
    requireEpoch(stored.listBytes, 'Stored room move list size');
    return {
        roomRef: decodeExactGroupRef(stored.roomRef, 'Stored room move list'),
        listId: decodeRoomMoveListId(stored.listId, 'Stored room move list id'),
        rulesId: decodeRoomMoveListId(stored.rulesId, 'Stored room move list rules id'),
        seats: decodeRoomMoveListSeats(stored.seats),
        openedAtEpochMs: stored.openedAtEpochMs,
        lastNumber: stored.lastNumber,
        listBytes: stored.listBytes,
        reports: decodeRoomMoveListReports(stored.reports)
    };
}

function decodeStoredRoomMove(value: JsonWireValue): StoredRoomMove {
    const stored = requireRecord(value, 'Stored room move');
    requireExactKeys(stored, ['roomRef', 'move'], 'Stored room move');
    return {
        roomRef: decodeExactGroupRef(stored.roomRef, 'Stored room move'),
        move: decodeRoomMove(stored.move)
    };
}
