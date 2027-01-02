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
import type { AppOutboxInsert } from '../app-outbox/app-outbox-insert.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    computeRoomPlayerMutation,
    type ComputedRoomPlayerChange,
    type RoomPlayerMutationConfig
} from '../room-players/room-player-mutation.ts';
import type { RoomMoveListRead } from './room-move-list-service.ts';
import {
    ROOM_MOVE_LISTS_NAMESPACE,
    ROOM_MOVES_NAMESPACE,
    ROOM_SHARES_NAMESPACE,
    roomMoveStorageKey,
    roomSharesStorageKey
} from './room-move-list-storage.ts';
import { computeRoomTurnAlertSignals } from './turn-alerts/room-turn-alert.ts';

export function computeRoomMoveListMutation(
    read: RoomMoveListRead,
    config: RoomPlayerMutationConfig
): ComputedRoomPlayerChange<RoomMoveListChange.Outcome> {
    const { command, traceId, nowEpochMs, room, list } = read;
    const { outcome, write } = computeRoomMoveListChange(
        {
            snapshot: room?.group.snapshot ?? null,
            nowEpochMs,
            list: list?.value ?? null,
            hidden: { shuffled: command.shuffled ?? null, shares: read.shares?.value ?? null }
        },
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
        effects: [...toMoveEffects(read, write), ...toSharesEffects(read, write)],
        outbox: computeAlerts(read, write, config),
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
    { command: { roomRef }, replacedRows }: RoomMoveListRead,
    { move }: RoomMoveListWrite
): readonly RuntimeStateGuardedBatchEffect[] {
    return move === null
        ? replacedRows.map(({ namespace, entry }) => ({
            effectId: `replaced:${entry.key}`,
            operation: 'delete',
            namespace,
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

function computeAlerts(
    { alertConsents: consents, traceId }: RoomMoveListRead,
    { list, move }: RoomMoveListWrite,
    { serviceId }: RoomPlayerMutationConfig
): readonly AppOutboxInsert[] {
    return move === null ? [] : computeRoomTurnAlertSignals({ list, move, consents, serviceId, traceId });
}

/** A deal inserts its shares and a pass rewrites them. */
function toSharesEffects(
    { shares: stored }: RoomMoveListRead,
    { shares }: RoomMoveListWrite
): readonly RuntimeStateGuardedBatchEffect[] {
    if (shares === null) {
        return [];
    }
    const row = {
        effectId: 'shares',
        namespace: ROOM_SHARES_NAMESPACE,
        key: roomSharesStorageKey(shares.roomRef, shares.deal),
        value: JSON.stringify(shares),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
    return stored === null
        ? [{ ...row, operation: 'insert' }]
        : [{ ...row, operation: 'update', expectedRevision: stored.entry.revision }];
}
