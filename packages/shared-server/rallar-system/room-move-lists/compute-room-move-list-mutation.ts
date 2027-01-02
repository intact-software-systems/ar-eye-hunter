import type { GroupMember } from '@shared/api/group-types.ts';
import {
    computeRoomMoveListChange,
    type RoomMoveListWrite
} from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomSharesRecord } from '@shared/api/room-move-lists/room-shares.ts';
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
import type { RoomMoveListRead, RoomMoveListService } from './room-move-list-service.ts';
import {
    ROOM_MOVE_LISTS_NAMESPACE,
    ROOM_MOVES_NAMESPACE,
    ROOM_SHARES_NAMESPACE,
    roomMoveStorageKey,
    roomSharesStorageKey
} from './room-move-list-storage.ts';
import { computeRoomTurnAlertSignals } from './turn-alerts/room-turn-alert.ts';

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
    const { outcome, write } = computeRoomMoveListChange(
        {
            snapshot: read.room?.group.snapshot ?? null,
            nowEpochMs: read.nowEpochMs,
            list: read.list?.value ?? null,
            hidden: {
                shuffled: read.command.shuffled ?? null,
                rolled: read.command.rolled ?? null,
                shares: read.shares?.value ?? null
            }
        },
        read.command,
        read.command.change
    );
    const session = read.room?.sessions.find(({ value }) => value.sessionId === read.command.sessionId);
    if (write === null || read.room === null || session === undefined) {
        return { outcome, mutation: null };
    }
    const { group } = read.room;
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
            outbox: [...notices.outbox, ...computeAlerts(read, write, config)],
            validBeforeEpochMs: Math.min(
                session.value.expiresAtEpochMs,
                group.snapshot.group.expiresAtEpochMs ?? NEVER_EXPIRE_AT_TIMESTAMP
            )
        }
    };
}

function computeStorage(
    read: RoomMoveListRead,
    { list, move, shares }: RoomMoveListWrite,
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
        ? read.replacedRows.map(({ namespace, entry }) => ({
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
    const sharesEffects = shares === null ? [] : [computeSharesEffect(shares, read.shares)];
    return {
        creation: null,
        batch: computeRuntimeStateGuardedBatchWrite({ guard, effects: [...moves, ...sharesEffects, ...provenance] }),
        inserts: []
    };
}

function computeAlerts(
    { alertConsents: consents, traceId }: RoomMoveListRead,
    { list, move }: RoomMoveListWrite,
    { serviceId }: RoomMoveListService.Config
): readonly AppOutboxInsert[] {
    return move === null ? [] : computeRoomTurnAlertSignals({ list, move, consents, serviceId, traceId });
}

/** A deal inserts its shares, and a pass or a take rewrites them. */
function computeSharesEffect(
    shares: RoomSharesRecord,
    stored: RoomMoveListRead['shares']
): RuntimeStateGuardedBatchEffect {
    const row = {
        effectId: 'shares',
        namespace: ROOM_SHARES_NAMESPACE,
        key: roomSharesStorageKey(shares.roomRef, shares.deal),
        value: JSON.stringify(shares),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
    return stored === null
        ? { ...row, operation: 'insert' }
        : { ...row, operation: 'update', expectedRevision: stored.entry.revision };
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
