import type { ViewInvalidation } from '@shared/api/views/view-invalidation.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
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
import { RuntimeStateWriteConflictError } from '../../runtime-state/optimistic-runtime-state-write.ts';
import { readRuntimeStateObservationsCurrent } from '../../runtime-state/postgres/read-runtime-state-observations-current.ts';
import {
    writeRuntimeStateConditionalBatch,
    type RuntimeStateConditionalBatch
} from '../../runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import type { AppInboxMessageContext } from '../app-inbox/app-inbox-contracts.ts';
import { writeAppOutboxInserts, type AppOutboxInsert } from '../app-outbox/app-outbox-insert.ts';
import {
    computeObservedGroupAuthority,
    writeObservedGroupAuthority,
    type ObservedGroupAuthority
} from '../group-state/persistence/aggregate/observed-group-authority.ts';
import { GROUPS_NAMESPACE, SESSIONS_NAMESPACE } from '../group-state/persistence/group-state-runtime-namespaces.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import {
    computeViewInvalidationPublication,
    type ViewInvalidationPublication
} from '../websocket/outbox/compute-view-invalidation-publication.ts';
import type { RoomWithSessions } from './read-room-with-sessions.ts';
import type { RoomPlayerRequest } from './room-player-command.ts';

interface RoomPlayerMutation {
    /**
     * Set when the room's own row fences the write: rows a concurrent room deletion has not read must lose to it.
     */
    readonly roomFence: ObservedGroupAuthority | null;
    readonly storage: RuntimeStateConditionalBatch;
    readonly authority: RuntimeStateObservations;
    readonly outbox: readonly AppOutboxInsert[];
    /** Null when the write holds at any time. */
    readonly validBeforeEpochMs: number | null;
}

export interface RoomPlayerMutationConfig {
    readonly serviceId: string;
    readonly finishedRetentionMs: number;
}

interface SilentRoomPlayerMutationInput {
    readonly command: RoomPlayerRequest;
    readonly room: RoomWithSessions;
    /** False for a change that an absent member may make too. */
    readonly needsPresence: boolean;
    readonly fencesRoom: boolean;
    readonly guard: RuntimeStateGuardedBatchGuard;
    readonly effects: readonly RuntimeStateGuardedBatchEffect[];
    readonly outbox: readonly AppOutboxInsert[];
}

interface RoomPlayerMutationInput extends SilentRoomPlayerMutationInput {
    readonly traceId: string;
    readonly nowEpochMs: number;
    /** What the active members read again. */
    readonly resource: (ViewInvalidation.RoomMoveList | ViewInvalidation.RoomViewing)['resource'];
}

/** The write of a member's accepted change, with a notice for every active member. */
export function computeRoomPlayerMutation(
    input: RoomPlayerMutationInput,
    config: RoomPlayerMutationConfig
): RoomPlayerMutation {
    const notices = computeNotices(input, config);
    return computeSilentRoomPlayerMutation({
        ...input,
        effects: [...input.effects, ...notices.provenance],
        outbox: [...notices.outbox, ...input.outbox]
    });
}

/**
 * The same write for a change that concerns nobody else. It holds while the room, and the session of a player who has to
 * be present, stay as read. The room's row changes with every membership.
 */
export function computeSilentRoomPlayerMutation(
    { command, room: { group, sessions }, needsPresence, fencesRoom, guard, effects, outbox }:
        SilentRoomPlayerMutationInput
): RoomPlayerMutation {
    const session = needsPresence ? requirePlayerSession(sessions, command) : null;
    const observations: readonly RuntimeStateObservation[] = session === null
        ? []
        : [{ namespace: SESSIONS_NAMESPACE, key: session.entry.key, entry: session.entry }];
    const authority = group.authorityGuard.entry;
    return {
        roomFence: fencesRoom ? computeObservedGroupAuthority({ group, observations }) : null,
        storage: {
            creation: null,
            batch: computeRuntimeStateGuardedBatchWrite({ guard, effects }),
            inserts: []
        },
        authority: computeRuntimeStateObservations(
            fencesRoom ? [] : [{ namespace: GROUPS_NAMESPACE, key: authority.key, entry: authority }, ...observations]
        ),
        outbox,
        validBeforeEpochMs: Math.min(
            session?.value.expiresAtEpochMs ?? NEVER_EXPIRE_AT_TIMESTAMP,
            group.snapshot.group.expiresAtEpochMs ?? NEVER_EXPIRE_AT_TIMESTAMP
        )
    };
}

function requirePlayerSession(
    sessions: RoomWithSessions['sessions'],
    { sessionId }: RoomPlayerRequest
): RoomWithSessions['sessions'][number] {
    const session = sessions.find(({ value }) => value.sessionId === sessionId);
    if (!session) {
        throw new TypeError('An accepted change of a present player needs the session of that player');
    }
    return session;
}

export interface ComputedRoomPlayerChange<Outcome> {
    readonly outcome: Outcome;
    /** Null when nothing changes. */
    readonly mutation: RoomPlayerMutation | null;
}

/** Commits the outcome with its mutation, or the outcome alone. A lost race rolls back and is delivered again. */
export async function commitRoomPlayerChange<Outcome>(
    appInbox: RallarServerAppInbox,
    context: AppInboxMessageContext<Outcome>,
    { outcome, mutation }: ComputedRoomPlayerChange<Outcome>
): Promise<Outcome> {
    return await appInbox.commit(context, outcome, {
        validBeforeEpochMs: mutation?.validBeforeEpochMs ?? null,
        timing: null,
        write: (transaction) => writeRoomPlayerMutation(transaction, mutation)
    });
}

async function writeRoomPlayerMutation(transaction: PSqlSql, mutation: RoomPlayerMutation | null): Promise<void> {
    if (mutation === null) {
        return;
    }
    if (mutation.roomFence !== null) {
        await writeObservedGroupAuthority(transaction, mutation.roomFence);
    }
    await writeRuntimeStateConditionalBatch(transaction, mutation.storage);
    if (!await readRuntimeStateObservationsCurrent(transaction, mutation.authority)) {
        throw new RuntimeStateWriteConflictError();
    }
    await writeAppOutboxInserts(transaction, mutation.outbox);
}

/** One notice for each active member. The receiving sockets are resolved after the commit, so a late joiner is told. */
function computeNotices(
    { command, traceId, nowEpochMs, room: { group }, resource }: RoomPlayerMutationInput,
    { serviceId, finishedRetentionMs }: RoomPlayerMutationConfig
): ViewInvalidationPublication {
    const { applicationId, workspaceId, groupId } = command.roomRef;
    return computeViewInvalidationPublication({
        resource,
        groupId,
        scope: { applicationId, workspaceId },
        principalIds: group.snapshot.members.filter((member) => member.status === 'active')
            .map((member) => member.principalId),
        changeId: computeSha256CanonicalJson([command.principalId, command.requestId]),
        createdAtEpochMs: nowEpochMs,
        retentionMs: finishedRetentionMs,
        serviceId,
        traceId
    });
}
