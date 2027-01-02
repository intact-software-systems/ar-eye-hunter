import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import {
    requireEpoch,
    requireExactKeys,
    requirePositiveInteger,
    requireRecord
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeRoomMoveListId } from '@shared/api/room-move-lists/decode-room-move-list-id.ts';
import { decodeRoomDealTexts, decodeRoomPassRule } from '@shared/api/room-move-lists/room-deal.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import {
    decodeRoomMove,
    decodeRoomMoveListReports,
    decodeRoomMoveListSeats,
    type RoomMoveList
} from '@shared/api/room-move-lists/room-move-list.ts';
import type { RoomSharesRecord } from '@shared/api/room-move-lists/room-shares.ts';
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
/**
 * One row per deal of the room's current list, with what every seat holds and what is left in the pile. Only the read of a
 * seat's own share answers from it.
 */
export const ROOM_SHARES_NAMESPACE = 'group-state:room-shares';

export interface StoredRoomMove {
    readonly roomRef: GroupRef;
    readonly move: RoomMoveList.Move;
}

export function roomMoveStorageKey(roomRef: GroupRef, number: number): string {
    return groupStateChildStorageKey(roomRef, 'move', String(number));
}

export function roomSharesStorageKey(roomRef: GroupRef, deal: number): string {
    return groupStateChildStorageKey(roomRef, 'share', String(deal));
}

export function canonicalStoredRoomMoveList(
    stored: RuntimeStateEntryValue<JsonWireValue>,
    roomRef: GroupRef
): RuntimeStateEntryValue<RoomMoveListRecord> {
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

export function canonicalStoredRoomShares(
    stored: RuntimeStateEntryValue<JsonWireValue>,
    roomRef: GroupRef
): RuntimeStateEntryValue<RoomSharesRecord> {
    const value = decodeStoredGroupStateValue({
        value: stored.value,
        ref: roomRef,
        storageKey: stored.entry.key,
        decode: decodeStoredRoomShares,
        invalidValueMessage: 'Stored room shares are invalid'
    });
    if (stored.entry.key !== roomSharesStorageKey(roomRef, value.deal) || !isSameGroupRef(value.roomRef, roomRef)) {
        throwGroupStateIdentityCorruption(stored.entry.key, 'room shares');
    }
    return { entry: stored.entry, value };
}

function decodeStoredRoomMoveList(value: JsonWireValue): RoomMoveListRecord {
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

function decodeStoredRoomShares(value: JsonWireValue): RoomSharesRecord {
    const stored = requireRecord(value, 'Stored room shares');
    requireExactKeys(stored, ['roomRef', 'deal', 'pass', 'dealt', 'passed', 'pile'], 'Stored room shares');
    requirePositiveInteger(stored.deal, 'Stored room deal number');
    const { dealt, passed } = stored;
    if (!Array.isArray(dealt) || !Array.isArray(passed) || dealt.length !== passed.length) {
        throw new TypeError('Stored room shares need one place for each seat');
    }
    return {
        roomRef: decodeExactGroupRef(stored.roomRef, 'Stored room shares'),
        deal: stored.deal,
        pass: stored.pass === null ? null : decodeRoomPassRule(stored.pass),
        dealt: dealt.map((values) => decodeRoomDealTexts(values, 'Stored dealt values')),
        passed: passed.map((values) => values === null ? null : decodeRoomDealTexts(values, 'Stored passed values')),
        pile: decodeRoomDealTexts(stored.pile, 'Stored pile')
    };
}
