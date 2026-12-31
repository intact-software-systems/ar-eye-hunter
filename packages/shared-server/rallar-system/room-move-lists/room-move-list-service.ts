import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';
import {
    decodeRoomMoveListOutcome,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';

import { availableGuestSnapshot } from '../../http/available-guest-snapshot.ts';
import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import { RuntimeStateWriteConflictError } from '../../runtime-state/optimistic-runtime-state-write.ts';
import { readRuntimeStateObservationsCurrent } from '../../runtime-state/postgres/read-runtime-state-observations-current.ts';
import { writeRuntimeStateConditionalBatch } from '../../runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry } from '../../runtime-state/runtime-state-repository.ts';
import type { AppInboxMessageContext } from '../app-inbox/app-inbox-contracts.ts';
import { writeAppOutboxInserts } from '../app-outbox/app-outbox-insert.ts';
import { validateComputedProjection } from '../computed-data-validation.ts';
import { isExactlyAdmitted } from '../group-state/mutation/aggregate/group-aggregate-mutation-policy.ts';
import { writeObservedGroupAuthority } from '../group-state/persistence/aggregate/observed-group-authority.ts';
import type { GroupStateAuthoritativeSnapshot } from '../group-state/persistence/group-state-persistence-contracts.ts';
import type { GroupStateRepository } from '../group-state/persistence/group-state-repository.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { encodeJsonWireValue } from '../protocol/json-wire-identity.ts';
import { computeRoomMoveListMutation, type RoomMoveListMutation } from './compute-room-move-list-mutation.ts';
import { decodeRoomMoveListCommand, type RoomMoveListCommand } from './room-move-list-command.ts';
import type { RoomMoveListRepository } from './room-move-list-repository.ts';

export namespace RoomMoveListService {
    export interface Dependencies {
        readonly appInbox: RallarServerAppInbox;
        readonly groups: Pick<
            GroupStateRepository,
            | 'isTemporaryGroupAvailable'
            | 'listPresenceAdmissions'
            | 'listPresenceSessionEntries'
            | 'readSnapshotWithAuthorityGuard'
        >;
        readonly moveLists: RoomMoveListRepository;
        readonly nowEpochMs: () => number;
    }

    export interface Config {
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
    }
}

export interface RoomMoveListRead {
    readonly command: RoomMoveListCommand;
    readonly traceId: string;
    readonly nowEpochMs: number;
    /** Null when the room is gone or has ended. */
    readonly room: {
        readonly group: GroupStateAuthoritativeSnapshot;
        readonly session: RuntimeStateEntryValue<GroupPresenceSession> | null;
    } | null;
    readonly list: RuntimeStateEntryValue<RoomMoveListRecord> | null;
    /** The moves of the list that this command would replace. */
    readonly replacedMoves: readonly RuntimeStateEntry[];
}

/** The room's shared move list and its players' result. The service orders, bounds and stores; it judges no move. */
export class RoomMoveListService {
    readonly change: RallarServerAppInbox.Operation<RoomMoveListCommand, RoomMoveListChange.Outcome>;
    private readonly dependencies: RoomMoveListService.Dependencies;
    private readonly config: RoomMoveListService.Config;

    constructor(dependencies: RoomMoveListService.Dependencies, config: RoomMoveListService.Config) {
        this.dependencies = dependencies;
        this.config = config;
        this.change = dependencies.appInbox.register<RoomMoveListCommand, RoomMoveListChange.Outcome>({
            type: 'app:rallar-room-move-lists:change',
            decodeEnvelope: ({ data }) => decodeRoomMoveListCommand(data),
            encodeEnvelope: (command) => ({ data: encodeJsonWireValue(command) }),
            toBinding: ({ roomRef, principalId, requestId }) => ({
                contextId: computeSha256CanonicalJson({ roomRef, principalId }),
                resourceId: requestId
            }),
            // The session is left out: a player who signs in again retries the same request.
            toLogicalCommand: ({ roomRef, principalId, requestId, change }) =>
                encodeJsonWireValue({ roomRef, principalId, requestId, change }),
            materialize: (command) => command,
            encodeResult: (outcome) => encodeJsonWireValue(outcome),
            decodeResult: (outcome) => decodeRoomMoveListOutcome(outcome),
            writeQueuedCommand: (command, context) => this.writeQueuedCommand(command, context)
        });
    }

    private async writeQueuedCommand(
        command: RoomMoveListCommand,
        context: AppInboxMessageContext<RoomMoveListChange.Outcome>
    ): Promise<RoomMoveListChange.Outcome> {
        const read = await this.read(command, context.message.id.traceId);
        const computed = computeRoomMoveListMutation(read, this.config);
        const [issue] = validateComputedProjection(
            computeRoomMoveListMutation(read, this.config),
            computed,
            'room move list'
        );
        if (issue) {
            throw issue.cause;
        }
        const { outcome, mutation } = computed;
        return await this.dependencies.appInbox.commit(context, outcome, {
            validBeforeEpochMs: mutation?.validBeforeEpochMs ?? null,
            timing: null,
            write: (transaction) => writeRoomMoveListMutation(transaction, mutation)
        });
    }

    private async read(command: RoomMoveListCommand, traceId: string): Promise<RoomMoveListRead> {
        const { moveLists, nowEpochMs } = this.dependencies;
        const { roomRef, change } = command;
        const room = await this.readRoom(roomRef, command.sessionId);
        const list = await moveLists.findList(roomRef);
        const replaces = change.action === 'open' && list !== null && list.value.listId !== change.listId;
        return {
            command,
            traceId,
            nowEpochMs: nowEpochMs(),
            room,
            list,
            replacedMoves: replaces ? await moveLists.readMoveEntries(roomRef) : []
        };
    }

    /** Presence comes from the session rows: the room's presence summary follows them only after a while. */
    private async readRoom(roomRef: GroupRef, sessionId: string): Promise<RoomMoveListRead['room']> {
        const { groups, nowEpochMs } = this.dependencies;
        const group = await groups.readSnapshotWithAuthorityGuard(roomRef);
        const snapshot = await availableGuestSnapshot(
            group?.snapshot,
            nowEpochMs(),
            (candidate, now) => groups.isTemporaryGroupAvailable(candidate, now)
        );
        if (!group || !snapshot) {
            return null;
        }
        const [stored, admissions] = await Promise.all([
            groups.listPresenceSessionEntries(roomRef),
            groups.listPresenceAdmissions(roomRef)
        ]);
        const sessions = stored.filter(({ value }) =>
            isExactlyAdmitted(admissions.find((admission) => admission.principalId === value.principalId), value)
        );
        return {
            group: { ...group, snapshot: { ...snapshot, activeSessions: sessions.map(({ value }) => value) } },
            session: sessions.find(({ value }) => value.sessionId === sessionId) ?? null
        };
    }
}

async function writeRoomMoveListMutation(transaction: PSqlSql, mutation: RoomMoveListMutation | null): Promise<void> {
    if (mutation === null) {
        return;
    }
    if (mutation.openingAuthority !== null) {
        await writeObservedGroupAuthority(transaction, mutation.openingAuthority);
    }
    await writeRuntimeStateConditionalBatch(transaction, mutation.storage);
    if (!await readRuntimeStateObservationsCurrent(transaction, mutation.authority)) {
        throw new RuntimeStateWriteConflictError();
    }
    await writeAppOutboxInserts(transaction, mutation.outbox);
}
