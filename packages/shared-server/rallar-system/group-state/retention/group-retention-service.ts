import { readGroupRetentionState } from '@shared/api/group-retention.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { toCanonicalGroupRef, type Group, type GroupRef } from '@shared/api/group-types.ts';
import { readRoomLobbyPolicy } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { RuntimeStateConditionalWrite } from '../../../runtime-state/compute-runtime-state-conditional-write.ts';
import { requireConditionalWrite } from '../../../runtime-state/optimistic-runtime-state-write.ts';
import { writeRuntimeStateConditional } from '../../../runtime-state/postgres/write-runtime-state-conditional.ts';
import type { RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import { readGroupLobbyCommitments, type GroupLobbyRead } from '../lobby/group-lobby-storage.ts';
import {
    readGroupSessionViewAudience,
    type GroupSessionViewAudience
} from '../schedule/read-group-session-view-audience.ts';

import {
    requireEpoch,
    requireExactKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { writeRoomOwnedAppData, type RoomOwnedAppData } from '../../../app-data/room-owned-app-data.ts';
import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import { AppInboxIdempotencyConflictError, type AppInboxCommandAttempt } from '../../app-inbox/app-inbox-contracts.ts';
import { validateComputedProjection, type ComputedDataValidationIssue } from '../../computed-data-validation.ts';
import {
    deleteRoomDocuments,
    type PSqlRoomDocumentRepository,
    type RoomDocument
} from '../../crdt/persistence/psql-room-document-repository.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { computeMutationCommandDigest, encodeJsonWireValue } from '../../protocol/json-wire-identity.ts';
import type {
    GroupMutationComputedWrite,
    GroupMutationIdempotencyRecord,
    GroupMutationReceipt
} from '../mutation/group-mutation-contracts.ts';
import { writeGroupMutation } from '../mutation/write/write-group-mutation.ts';
import type { GroupPresenceSummaryStoredRead } from '../persistence/group-state-repository-reads.ts';
import type { GroupStateRepository } from '../persistence/group-state-repository.ts';
import type { GroupRetirementEntry } from '../persistence/read-group-retirement-entries.ts';
import { computeGroupRetention } from './compute-group-retention.ts';
import { GROUP_DOCUMENT_PAGE_SIZE } from './group-document-page-size.ts';
import { isGroupRetirementDue } from './is-group-retirement-due.ts';
import { readGroupGuestEntries } from './read-group-guest-entries.ts';

export namespace GroupRetentionService {
    export interface Command {
        readonly groupRef: GroupRef;
        readonly requestId: string;
        readonly observedAtEpochMs: number;
    }

    export interface Ingress {
        readonly command: Command;
        readonly commandId: string;
        readonly commandHash: string;
        readonly eventId: string;
        readonly serviceId: string;
        readonly capturedAtEpochMs: number;
    }

    export interface Read {
        readonly ingress: Ingress;
        readonly attemptAtEpochMs: number;
        readonly attemptCount: number;
        readonly traceId: string;
        readonly authority: GroupPresenceSummaryStoredRead;
        readonly idempotency: GroupMutationIdempotencyRecord | null;
        readonly retirementEntries: readonly GroupRetirementEntry[];
        readonly ownedAppData: readonly RoomOwnedAppData.Read[];
        /** Read only once the room is due to retire: one more than a page holds shows that others wait. */
        readonly documents: readonly RoomDocument[];
        /** Read only once the room is due to retire, like the documents. */
        readonly guestEntries: readonly GroupRetirementEntry[];
        readonly lobby: Pick<GroupLobbyRead, 'accounts' | 'lobby'> | null;
        readonly sessionViewAudience: GroupSessionViewAudience | null;
        readonly publicationRetentionMs: number;
    }

    export interface ComputedWrite
        extends Pick<GroupMutationComputedWrite, 'persistence' | 'outboxWrites' | 'receipt'> {
        readonly outcome: 'write';
        readonly group: Group;
        readonly ownedAppDataWrites: readonly RoomOwnedAppData.Write[];
        readonly documents: readonly RoomDocument[];
    }

    /** The documents of a due room go first, a page with each command, and the room stays until the last. */
    export interface ComputedDocumentPage {
        readonly outcome: 'document-page';
        /** Stores the room unchanged at the revision that was read, so a room that changed since keeps its documents. */
        readonly groupGuard: RuntimeStateConditionalWrite;
        readonly receipt: GroupMutationReceipt;
        readonly documents: readonly RoomDocument[];
    }

    export type Computed =
        | Readonly<{ outcome: 'absent'; receipt: null; }>
        | Readonly<{ outcome: 'no-op' | 'replay'; receipt: GroupMutationReceipt; }>
        | ComputedDocumentPage
        | ComputedWrite;

    export interface Result {
        readonly groupRef: GroupRef;
        readonly receipt: GroupMutationReceipt | null;
    }

    export interface Dependencies {
        readonly runtime: RuntimeStateRepositoryLike;
        readonly groupOwnedAppData: Pick<RoomOwnedAppData, 'read'>;
        readonly groupDocuments: Pick<PSqlRoomDocumentRepository, 'readRoomDocuments'>;
        readonly repository: Pick<
            GroupStateRepository,
            | 'readPresenceSummaryEntries'
            | 'findIdempotentGroupMutationReceipt'
            | 'readRetirementEntries'
            | 'findGroupLobbyEntry'
            | 'findLobbyCommitmentEntry'
        >;
    }

    export interface Config {
        readonly finishedRetentionMs: number;
        readonly serviceId: string;
        readonly now: () => number;
    }
}

/** Internal maintenance capability; AppInbox owns its transaction and fresh-attempt retry. */
export class GroupRetentionService {
    private readonly dependencies: GroupRetentionService.Dependencies;
    private readonly config: GroupRetentionService.Config;

    constructor(dependencies: GroupRetentionService.Dependencies, config: GroupRetentionService.Config) {
        this.dependencies = dependencies;
        this.config = config;
    }

    capture(command: GroupRetentionService.Command): GroupRetentionService.Ingress {
        const normalized = decodeGroupRetentionCommand(command);
        const commandHash = computeMutationCommandDigest(encodeJsonWireValue(normalized));
        return decodeGroupRetentionIngress({
            command: normalized,
            commandId: toGroupRetentionCommandId(normalized),
            commandHash,
            eventId: `group-retention-event:${commandHash.slice('sha256:'.length)}`,
            serviceId: this.config.serviceId,
            capturedAtEpochMs: this.config.now()
        });
    }

    async read(
        value: GroupRetentionService.Ingress,
        attempt: AppInboxCommandAttempt
    ): Promise<GroupRetentionService.Read> {
        const ingress = decodeGroupRetentionIngress(value);
        const { attemptCount, traceId } = attempt;
        requirePositiveInteger(attemptCount, 'Retention attempt');
        const attemptAtEpochMs = Math.max(this.config.now(), ingress.capturedAtEpochMs);
        requireEpoch(attemptAtEpochMs, 'Retention attempt time');
        // Observe the surviving authority fence before inventories that can miss a concurrent insertion.
        // Missing-summary repairs and owned-save insertions advance it, forcing a fresh deletion attempt.
        const authority = await this.dependencies.repository.readPresenceSummaryEntries(ingress.command.groupRef);
        const [idempotency, retirementEntries, ownedAppData, dueGroupRows, sessionViewAudience, lobby] = await Promise
            .all([
                this.dependencies.repository.findIdempotentGroupMutationReceipt(
                    ingress.command.groupRef,
                    ingress.commandId
                ),
                this.dependencies.repository.readRetirementEntries(ingress.command.groupRef),
                this.dependencies.groupOwnedAppData.read(ingress.command.groupRef),
                this.readDueGroupRows(authority, attemptAtEpochMs),
                authority.group === undefined || readGroupSessionSchedule(authority.group.value.metadata) === null
                    ? null
                    : readGroupSessionViewAudience(
                        this.dependencies.runtime,
                        ingress.command.groupRef,
                        attemptAtEpochMs
                    ),
                authority.group && readRoomLobbyPolicy(authority.group.value.metadata)
                    ? readGroupLobbyCommitments({
                        repository: this.dependencies.repository,
                        roomRef: ingress.command.groupRef,
                        principalIds: []
                    })
                    : null
            ]);
        if (idempotency !== undefined && idempotency.commandHash !== ingress.commandHash) {
            throw new AppInboxIdempotencyConflictError(ingress.commandId, idempotency.commandHash, ingress.commandHash);
        }
        return {
            ingress,
            attemptAtEpochMs,
            attemptCount,
            traceId,
            authority,
            idempotency: idempotency ?? null,
            retirementEntries,
            ownedAppData,
            ...dueGroupRows,
            sessionViewAudience,
            lobby,
            publicationRetentionMs: this.config.finishedRetentionMs
        };
    }

    compute(read: GroupRetentionService.Read): GroupRetentionService.Computed {
        return computeGroupRetention(read);
    }

    validate(
        read: GroupRetentionService.Read,
        computed: GroupRetentionService.Computed
    ): readonly ComputedDataValidationIssue[] {
        return validateComputedProjection(computeGroupRetention(read), computed, 'retention');
    }

    async write(transaction: PSqlSql, computed: GroupRetentionService.Computed): Promise<void> {
        if (computed.outcome === 'write') {
            await writeGroupMutation(transaction, computed);
            for (const write of computed.ownedAppDataWrites) {
                await writeRoomOwnedAppData(transaction, write);
            }
        }
        if (computed.outcome === 'document-page') {
            requireConditionalWrite(await writeRuntimeStateConditional(transaction, computed.groupGuard));
        }
        if (computed.outcome === 'write' || computed.outcome === 'document-page') {
            await deleteRoomDocuments(transaction, computed.documents);
        }
    }

    private async readDueGroupRows(
        authority: GroupPresenceSummaryStoredRead,
        atEpochMs: number
    ): Promise<Pick<GroupRetentionService.Read, 'documents' | 'guestEntries'>> {
        const group = resolveGroupDueToRetire(authority, atEpochMs);
        if (group === null) {
            return { documents: [], guestEntries: [] };
        }
        const members = authority.members.map(({ value }) => value);
        const [documents, guestEntries] = await Promise.all([
            this.dependencies.groupDocuments.readRoomDocuments(
                toCanonicalGroupRef(group),
                GROUP_DOCUMENT_PAGE_SIZE + 1
            ),
            readGroupGuestEntries(this.dependencies.runtime, group, members)
        ]);
        return { documents, guestEntries };
    }
}

function resolveGroupDueToRetire({ group }: GroupPresenceSummaryStoredRead, atEpochMs: number): Group | null {
    return group !== undefined && group.value.status !== 'active' &&
            readGroupRetentionState(group.value.metadata) !== null && isGroupRetirementDue(group.value, atEpochMs)
        ? group.value
        : null;
}

export function decodeGroupRetentionCommand(value: unknown): GroupRetentionService.Command {
    const command = requireRecord(value, 'Retention command');
    requireExactKeys(command, ['groupRef', 'requestId', 'observedAtEpochMs'], 'Retention command');
    const ref = requireRecord(command.groupRef, 'Retention group reference');
    requireExactKeys(ref, ['applicationId', 'workspaceId', 'groupId'], 'Retention group reference');
    requireString(ref.applicationId, 'Retention applicationId');
    requireString(ref.workspaceId, 'Retention workspaceId');
    requireString(ref.groupId, 'Retention groupId');
    requireString(command.requestId, 'Retention requestId');
    requireEpoch(command.observedAtEpochMs, 'Retention observation time');
    return {
        groupRef: { applicationId: ref.applicationId, workspaceId: ref.workspaceId, groupId: ref.groupId },
        requestId: command.requestId,
        observedAtEpochMs: Number(command.observedAtEpochMs)
    };
}

export function decodeGroupRetentionIngress(value: unknown): GroupRetentionService.Ingress {
    const ingress = requireRecord(value, 'Retention ingress');
    requireExactKeys(
        ingress,
        ['command', 'commandId', 'commandHash', 'eventId', 'serviceId', 'capturedAtEpochMs'],
        'Retention ingress'
    );
    const command = decodeGroupRetentionCommand(ingress.command);
    const commandHash = computeMutationCommandDigest(encodeJsonWireValue(command));
    requireString(ingress.serviceId, 'Retention serviceId');
    requireEpoch(ingress.capturedAtEpochMs, 'Retention ingress time');
    const normalized = {
        command,
        commandId: toGroupRetentionCommandId(command),
        commandHash,
        eventId: `group-retention-event:${commandHash.slice('sha256:'.length)}`,
        serviceId: ingress.serviceId,
        capturedAtEpochMs: Number(ingress.capturedAtEpochMs)
    };
    if (!jsonEquals(value, normalized) || normalized.capturedAtEpochMs < command.observedAtEpochMs) {
        throw new TypeError('Retention ingress identity or observation time is invalid');
    }
    return normalized;
}

function toGroupRetentionCommandId(command: GroupRetentionService.Command): string {
    return `group-retention:${
        computeSha256CanonicalJson({ groupRef: command.groupRef, requestId: command.requestId })
    }`;
}
