import type { GroupMember } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { computeRuntimeStateGuardedBatchWrite } from '../../runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import type {
    RuntimeStateGuardedBatchEffect,
    RuntimeStateGuardedBatchGuard
} from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import {
    computeRuntimeStateObservations,
    type RuntimeStateObservation,
    type RuntimeStateObservations
} from '../../runtime-state/observation/runtime-state-observation.ts';
import type { RuntimeStateConditionalBatch } from '../../runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import type { AppOutboxInsert } from '../app-outbox/app-outbox-insert.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    computeObservedGroupAuthority,
    type ObservedGroupAuthority
} from '../group-state/persistence/aggregate/observed-group-authority.ts';
import { GROUPS_NAMESPACE, SESSIONS_NAMESPACE } from '../group-state/persistence/group-state-runtime-namespaces.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import {
    computeViewInvalidationPublication,
    type ViewInvalidationPublication
} from '../websocket/outbox/compute-view-invalidation-publication.ts';
import {
    computeRoomMoveAppend,
    computeRoomMoveListOpening,
    computeRoomResultReport,
    toRefusal,
    type ComputedRoomMoveListChange,
    type RoomMoveListWrite
} from './compute-room-move-list-change.ts';
import { isPresentRoomPlayer } from './present-room-players.ts';
import type { RoomMoveListRead, RoomMoveListService } from './room-move-list-service.ts';
import { ROOM_MOVE_LISTS_NAMESPACE, ROOM_MOVES_NAMESPACE, roomMoveStorageKey } from './room-move-list-storage.ts';

export interface RoomMoveListMutation {
    /** Set when a list opens: rows a concurrent room deletion has not read must lose to it through the room's own row. */
    readonly openingAuthority: ObservedGroupAuthority | null;
    readonly storage: RuntimeStateConditionalBatch;
    readonly authority: RuntimeStateObservations;
    readonly outbox: readonly AppOutboxInsert[];
    readonly validBeforeEpochMs: number;
}

export interface ComputedRoomMoveListMutation {
    readonly outcome: RoomMoveListChange.Outcome;
    readonly mutation: RoomMoveListMutation | null;
}

export function computeRoomMoveListMutation(
    read: RoomMoveListRead,
    config: RoomMoveListService.Config
): ComputedRoomMoveListMutation {
    const { outcome, write } = computeChange(read);
    if (write === null || read.room === null || read.room.session === null) {
        return { outcome, mutation: null };
    }
    const { group, session } = read.room;
    const observations: readonly RuntimeStateObservation[] = [{
        namespace: SESSIONS_NAMESPACE,
        key: session.entry.key,
        entry: session.entry
    }];
    const opening = read.command.change.action === 'open';
    const notices = computeNotices(read, group.snapshot.members, config);
    return {
        outcome,
        mutation: {
            openingAuthority: opening ? computeObservedGroupAuthority({ group, observations }) : null,
            storage: computeStorage(read, write, notices.provenance),
            authority: computeRuntimeStateObservations(
                opening ? [] : [
                    {
                        namespace: GROUPS_NAMESPACE,
                        key: group.authorityGuard.entry.key,
                        entry: group.authorityGuard.entry
                    },
                    ...observations
                ]
            ),
            outbox: notices.outbox,
            validBeforeEpochMs: Math.min(
                session.value.expiresAtEpochMs,
                group.snapshot.group.expiresAtEpochMs ?? NEVER_EXPIRE_AT_TIMESTAMP
            )
        }
    };
}

function computeChange(read: RoomMoveListRead): ComputedRoomMoveListChange {
    const { command, room, nowEpochMs } = read;
    if (room === null || !isPresentRoomPlayer(room.group.snapshot, command, nowEpochMs)) {
        return toRefusal('not-present-player');
    }
    const state = { snapshot: room.group.snapshot, nowEpochMs, list: read.list?.value ?? null };
    switch (command.change.action) {
        case 'open':
            return computeRoomMoveListOpening(state, command.change);
        case 'append':
            return computeRoomMoveAppend(state, command.change, command.principalId);
        case 'report':
            return computeRoomResultReport(state, command.change, command.principalId);
    }
}

function computeStorage(
    read: RoomMoveListRead,
    { list, move }: RoomMoveListWrite,
    provenance: readonly RuntimeStateGuardedBatchEffect[]
): RuntimeStateConditionalBatch {
    const { roomRef } = read.command;
    const row = {
        namespace: ROOM_MOVE_LISTS_NAMESPACE,
        key: groupStateGroupStorageKey(roomRef),
        value: JSON.stringify(list),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
    const guard: RuntimeStateGuardedBatchGuard = read.list === null
        ? { ...row, operation: 'insert' }
        : { ...row, operation: 'update', expectedRevision: read.list.entry.revision };
    const moves: readonly RuntimeStateGuardedBatchEffect[] = move === null
        ? read.replacedMoves.map((entry) => ({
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
    return {
        creation: null,
        batch: computeRuntimeStateGuardedBatchWrite({ guard, effects: [...moves, ...provenance] }),
        inserts: []
    };
}

/** One notice for each active member. The receiving sockets are resolved after the commit, so a late joiner is told. */
function computeNotices(
    { command, traceId, nowEpochMs }: RoomMoveListRead,
    members: readonly GroupMember[],
    config: RoomMoveListService.Config
): ViewInvalidationPublication {
    const { applicationId, workspaceId, groupId } = command.roomRef;
    return computeViewInvalidationPublication({
        resource: 'room-move-list',
        groupId,
        scope: { applicationId, workspaceId },
        principalIds: members.filter((member) => member.status === 'active').map((member) => member.principalId),
        changeId: computeSha256CanonicalJson([command.principalId, command.requestId]),
        createdAtEpochMs: nowEpochMs,
        retentionMs: config.finishedRetentionMs,
        serviceId: config.serviceId,
        traceId
    });
}
