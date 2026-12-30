import type { AdminRoomCloseResponse } from '@shared/api/admin-moderation/admin-room-close.ts';
import { requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { AuditStamp, GroupRef } from '@shared/api/group-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import type { AppInboxCommandAttempt } from '../../app-inbox/app-inbox-contracts.ts';
import type { AuthSessionPersistence } from '../../auth/persistence/auth-session-persistence.ts';
import type { PersistedAuthSession } from '../../auth/persistence/persisted-auth-session.ts';
import { validateComputedProjection, type ComputedDataValidationIssue } from '../../computed-data-validation.ts';
import { GroupMutationAuthorizationError } from '../group-mutation-authority.ts';
import { computeGroupRetentionWrite } from '../retention/compute-group-retention-write.ts';
import type { GroupRetentionService } from '../retention/group-retention-service.ts';

const CLOSURE_REASON = 'administrator-close';

export namespace GroupClosureService {
    export interface Command {
        readonly groupRef: GroupRef;
        readonly requestId: string;
        readonly administratorClientId: string;
        readonly administratorSessionId: string;
    }

    export interface Read {
        readonly command: Command;
        readonly administratorSession: PersistedAuthSession | null;
        readonly callerIsAdministrator: boolean;
        /** The room as retention reads it, because a closed room ends exactly as an expired one does. */
        readonly room: GroupRetentionService.Read;
    }

    export type Computed =
        | Readonly<{ outcome: 'absent'; }>
        | Readonly<{ outcome: 'no-op'; result: AdminRoomCloseResponse; }>
        | Readonly<{
            outcome: 'write';
            result: AdminRoomCloseResponse;
            archival: GroupRetentionService.ComputedWrite;
        }>;

    export interface Dependencies {
        readonly retention: GroupRetentionService;
        readonly authSessions: Pick<AuthSessionPersistence, 'findBySessionId'>;
        readonly adminClientIds: readonly string[];
    }
}

export class GroupNotFoundError extends Error {
    readonly status = 404;
    readonly code = 'group-not-found';

    constructor() {
        super('Room not found');
        this.name = 'GroupNotFoundError';
    }
}

/** Closes a room for an administrator; AppInbox owns its transaction and fresh-attempt retry. */
export class GroupClosureService {
    private readonly dependencies: GroupClosureService.Dependencies;

    constructor(dependencies: GroupClosureService.Dependencies) {
        this.dependencies = dependencies;
    }

    capture(command: GroupClosureService.Command, observedAtEpochMs: number): GroupRetentionService.Ingress {
        return this.dependencies.retention.capture({
            groupRef: command.groupRef,
            requestId: toClosureRequestId(command),
            observedAtEpochMs
        });
    }

    async read(
        command: GroupClosureService.Command,
        ingress: GroupRetentionService.Ingress,
        attempt: AppInboxCommandAttempt
    ): Promise<GroupClosureService.Read> {
        return {
            command,
            administratorSession:
                (await this.dependencies.authSessions.findBySessionId(command.administratorSessionId)) ?? null,
            callerIsAdministrator: this.dependencies.adminClientIds.includes(command.administratorClientId),
            room: await this.dependencies.retention.read(ingress, attempt)
        };
    }

    compute(read: GroupClosureService.Read): GroupClosureService.Computed {
        return computeGroupClosure(read);
    }

    validate(
        read: GroupClosureService.Read,
        computed: GroupClosureService.Computed
    ): readonly ComputedDataValidationIssue[] {
        return [
            ...validateAdministrator(read),
            ...(computed.outcome === 'absent' ? [toIssue('read.room', new GroupNotFoundError())] : []),
            ...validateComputedProjection(computeGroupClosure(read), computed, 'closure')
        ];
    }

    async write(transaction: PSqlSql, computed: GroupClosureService.Computed): Promise<void> {
        if (computed.outcome === 'write') {
            await this.dependencies.retention.write(transaction, computed.archival);
        }
    }
}

export function decodeGroupClosureCommand(value: unknown): GroupClosureService.Command {
    const label = 'Room close command';
    const command = requireRecord(value, label);
    requireExactKeys(command, ['groupRef', 'requestId', 'administratorClientId', 'administratorSessionId'], label);
    const { requestId, administratorClientId, administratorSessionId } = command;
    requireString(requestId, `${label} requestId`);
    requireString(administratorClientId, `${label} administratorClientId`);
    requireString(administratorSessionId, `${label} administratorSessionId`);
    return {
        groupRef: decodeExactGroupRef(command.groupRef, label),
        requestId,
        administratorClientId,
        administratorSessionId
    };
}

export function decodeAdminRoomCloseResponse(value: unknown): AdminRoomCloseResponse {
    const label = 'Room close result';
    const result = requireRecord(value, label);
    requireExactKeys(result, ['groupRef', 'alreadyClosed'], label);
    if (typeof result.alreadyClosed !== 'boolean') {
        throw new TypeError(`${label} alreadyClosed must be a boolean`);
    }
    return { groupRef: decodeExactGroupRef(result.groupRef, label), alreadyClosed: result.alreadyClosed };
}

function computeGroupClosure(read: GroupClosureService.Read): GroupClosureService.Computed {
    const { room, command } = read;
    const group = room.authority.group?.value;
    if (group === undefined || group.status === 'deleted') {
        return { outcome: 'absent' };
    }
    if (group.status === 'archived' || room.idempotency !== null) {
        return {
            outcome: 'no-op',
            result: { groupRef: command.groupRef, alreadyClosed: room.idempotency === null }
        };
    }
    const closed: AuditStamp = {
        atEpochMs: room.attemptAtEpochMs,
        actor: { kind: 'service', serviceId: room.ingress.serviceId },
        reason: CLOSURE_REASON,
        traceId: room.traceId,
        requestId: room.ingress.command.requestId
    };
    return {
        outcome: 'write',
        result: { groupRef: command.groupRef, alreadyClosed: false },
        archival: computeGroupRetentionWrite(room, {
            ...group,
            status: 'archived',
            archived: closed,
            deleted: null,
            snapshotVersion: group.snapshotVersion + 1,
            metadataVersion: group.metadataVersion + 1,
            updated: closed
        }, CLOSURE_REASON)
    };
}

function validateAdministrator(read: GroupClosureService.Read): readonly ComputedDataValidationIssue[] {
    const { administratorSession: session, command, room } = read;
    const isSignedIn = session !== null &&
        session.clientId === command.administratorClientId &&
        session.expiresAtEpochMs > room.attemptAtEpochMs;
    return [
        ...(isSignedIn
            ? []
            : [toIssue(
                'read.administratorSession',
                new GroupMutationAuthorizationError('the administrator session has ended')
            )]),
        ...(read.callerIsAdministrator
            ? []
            : [toIssue(
                'read.callerIsAdministrator',
                new GroupMutationAuthorizationError('platform admin authorization required')
            )])
    ];
}

function toIssue(path: string, cause: Error): ComputedDataValidationIssue {
    return { path, message: cause.message, cause };
}

/** Apart from the ids that retention and other administrators give their own commands for the same room. */
function toClosureRequestId(command: GroupClosureService.Command): string {
    return `administrator-close:${command.administratorClientId}:${command.requestId}`;
}
