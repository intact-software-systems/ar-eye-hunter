import {
    computeRoomMoveListChange,
    type RoomMoveListWrite
} from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import type {
    RuntimeStateGuardedBatchEffect,
    RuntimeStateGuardedBatchGuard
} from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    computeRoomPlayerMutation,
    type ComputedRoomPlayerChange,
    type RoomPlayerMutationConfig
} from '../room-players/room-player-mutation.ts';
import type { RoomMoveListRead } from './room-move-list-service.ts';
import { ROOM_MOVE_LISTS_NAMESPACE, ROOM_MOVES_NAMESPACE, roomMoveStorageKey } from './room-move-list-storage.ts';

export function computeRoomMoveListMutation(
    read: RoomMoveListRead,
    config: RoomPlayerMutationConfig
): ComputedRoomPlayerChange<RoomMoveListChange.Outcome> {
    const { command, traceId, nowEpochMs, room, list } = read;
    const { outcome, write } = computeRoomMoveListChange(
        { snapshot: room?.group.snapshot ?? null, nowEpochMs, list: list?.value ?? null },
        command,
        command.change
    );
    if (write === null || room === null) {
        return { outcome, mutation: null };
    }
    const mutation = computeRoomPlayerMutation({
        command,
        traceId,
        nowEpochMs,
        room,
        needsPresence: true,
        // An opening replaces the moves it read, and a concurrent room deletion has not read its new list.
        fencesRoom: command.change.action === 'open',
        guard: toListGuard(read, write),
        effects: toMoveEffects(read, write),
        resource: 'room-move-list'
    }, config);
    return { outcome, mutation };
}

function toListGuard(
    { command, list: stored }: RoomMoveListRead,
    { list }: RoomMoveListWrite
): RuntimeStateGuardedBatchGuard {
    const row = {
        namespace: ROOM_MOVE_LISTS_NAMESPACE,
        key: groupStateGroupStorageKey(command.roomRef),
        value: JSON.stringify(list),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
    return stored === null
        ? { ...row, operation: 'insert' }
        : { ...row, operation: 'update', expectedRevision: stored.entry.revision };
}

function toMoveEffects(
    { command: { roomRef }, replacedMoves }: RoomMoveListRead,
    { move }: RoomMoveListWrite
): readonly RuntimeStateGuardedBatchEffect[] {
    return move === null
        ? replacedMoves.map((entry) => ({
            effectId: `replaced:${entry.key}`,
            operation: 'delete',
            namespace: ROOM_MOVES_NAMESPACE,
            key: entry.key,
            expectedRevision: entry.revision
        }))
        : [{
            effectId: 'move',
            operation: 'insert',
            namespace: ROOM_MOVES_NAMESPACE,
            key: roomMoveStorageKey(roomRef, move.number),
            value: JSON.stringify({ roomRef, move }),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        }];
}
