import { isPresentRoomPlayer } from '@shared/api/group-presence/present-room-players.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import { hasAgreed, type RoomViewingRecord } from '@shared/api/room-viewing/room-viewing.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import type { RuntimeStateGuardedBatchGuard } from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    computeRoomPlayerMutation,
    type ComputedRoomPlayerChange,
    type RoomPlayerMutationConfig
} from '../room-players/room-player-mutation.ts';
import type { RoomViewingCommand } from './room-viewing-command.ts';
import type { RoomViewingRead } from './room-viewing-service.ts';
import { ROOM_VIEWINGS_NAMESPACE } from './room-viewing-storage.ts';

export function computeRoomViewingMutation(
    { command, traceId, nowEpochMs, room, viewing }: RoomViewingRead,
    config: RoomPlayerMutationConfig
): ComputedRoomPlayerChange<RoomViewingChange.Outcome> {
    if (room === null || !isPresentRoomPlayer(room.group.snapshot, command, nowEpochMs)) {
        return { outcome: { status: 'refused', code: 'not-present-player' }, mutation: null };
    }
    const agrees = command.change.action === 'agree';
    const outcome: RoomViewingChange.Outcome = { status: agrees ? 'agreed' : 'withdrawn' };
    if (agrees === hasAgreed(viewing?.value ?? null, command.principalId)) {
        return { outcome, mutation: null };
    }
    const next = computeNextRecord(command, room.group.snapshot, viewing?.value ?? null);
    const guard = toViewingGuard(command, viewing, next);
    const mutation = computeRoomPlayerMutation({
        command,
        traceId,
        nowEpochMs,
        room,
        fencesRoom: guard.operation !== 'update',
        guard,
        effects: [],
        resource: 'room-viewing'
    }, config);
    return { outcome, mutation };
}

/**
 * Keeps the agreements of players who are still members. The id stays only when a player joins agreements that stand:
 * after a withdrawal, or when nobody who agreed is left, an earlier link names nothing.
 */
function computeNextRecord(
    { roomRef, principalId, change, newViewingId }: RoomViewingCommand,
    { members }: GroupSnapshot,
    record: RoomViewingRecord | null
): RoomViewingRecord | null {
    const others = (record?.agreedPrincipalIds ?? []).filter((agreed) =>
        agreed !== principalId && members.some((member) => member.principalId === agreed && member.status === 'active')
    );
    if (change.action === 'withdraw' && others.length === 0) {
        return null;
    }
    if (newViewingId === null) {
        throw new TypeError('An admitted room viewing change carries a new id');
    }
    return change.action === 'agree'
        ? {
            roomRef,
            viewingId: record && others.length > 0 ? record.viewingId : newViewingId,
            agreedPrincipalIds: [...others, principalId]
        }
        : { roomRef, viewingId: newViewingId, agreedPrincipalIds: others };
}

function toViewingGuard(
    { roomRef }: RoomViewingCommand,
    stored: RuntimeStateEntryValue<RoomViewingRecord> | null,
    next: RoomViewingRecord | null
): RuntimeStateGuardedBatchGuard {
    const identity = { namespace: ROOM_VIEWINGS_NAMESPACE, key: groupStateGroupStorageKey(roomRef) };
    if (next === null) {
        if (stored === null) {
            throw new TypeError('A withdrawal needs the agreement it ends');
        }
        return { ...identity, operation: 'delete', expectedRevision: stored.entry.revision };
    }
    const row = { ...identity, value: JSON.stringify(next), expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP };
    return stored === null
        ? { ...row, operation: 'insert' }
        : { ...row, operation: 'update', expectedRevision: stored.entry.revision };
}
