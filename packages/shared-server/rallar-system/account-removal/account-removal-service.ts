import type { AdminAccountRemovalResponse } from '@shared/api/admin-moderation/admin-account-removal.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import type { RuntimeStateGuardedBatchWrite } from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateObservations } from '../../runtime-state/observation/runtime-state-observation.ts';
import { RuntimeStateWriteConflictError } from '../../runtime-state/optimistic-runtime-state-write.ts';
import { readRuntimeStateObservationsCurrent } from '../../runtime-state/postgres/read-runtime-state-observations-current.ts';
import { writeRuntimeStateGuardedBatch } from '../../runtime-state/postgres/write-runtime-state-guarded-batch.ts';
import type { AppInboxMessageContext } from '../app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '../app-inbox/app-inbox-failure.ts';
import { writeAppOutboxInserts, type AppOutboxInsert } from '../app-outbox/app-outbox-insert.ts';
import type { IssuedAuthSession } from '../auth/persistence/auth-session-types.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { decodeJsonWireValue } from '../protocol/json-wire-identity.ts';
import type { AccountPartyDeparture } from './account-party-departure.ts';
import { deleteAccountPersonalDocuments, type AccountPersonalDocument } from './account-personal-documents.ts';
import {
    decodeAccountClosed,
    decodeAccountPageErased,
    decodeCloseAccountCommand,
    decodeEraseAccountPageCommand,
    type AccountClosed,
    type AccountPageErased,
    type AccountRemovalCommandBase,
    type CloseAccountCommand,
    type EraseAccountPageCommand
} from './account-removal-command.ts';
import type { AccountRemovalReader } from './account-removal-reader.ts';
import { toAccountRemovalSession } from './account-removal-session.ts';
import type { AccountRoomDeparture } from './account-room-departure.ts';
import { computeAccountClosure, validateAccountClosure } from './compute-account-closure.ts';
import { computeAccountPageErasure, validateAccountPageErasure } from './compute-account-page-erasure.ts';

export namespace AccountRemovalService {
    export interface Dependencies {
        readonly appInbox: RallarServerAppInbox;
        readonly reader: Pick<AccountRemovalReader, 'readClosure' | 'readPage'>;
        readonly rooms: Pick<AccountRoomDeparture, 'leave'>;
        readonly parties: Pick<AccountPartyDeparture, 'leave'>;
        readonly nowEpochMs: () => number;
    }
    export interface Config {
        readonly historyMs: number;
    }
    export interface Input {
        readonly administrator: IssuedAuthSession;
        readonly requestId: string;
        readonly traceId: string;
        readonly username: string;
        readonly confirmUsername: string;
    }
}

interface AccountRemovalWrite {
    readonly storage: RuntimeStateGuardedBatchWrite | null;
    readonly documents: readonly AccountPersonalDocument[];
    readonly observations: RuntimeStateObservations;
    readonly outbox: readonly AppOutboxInsert[];
}

/**
 * Removes an account in steps that are each one AppInbox command. The first ends every sign-in, so an interrupted
 * removal leaves a blocked account; a repeat of the request resumes it, and gives the first answer once it is done.
 */
export class AccountRemovalService {
    private readonly dependencies: AccountRemovalService.Dependencies;
    private readonly config: AccountRemovalService.Config;
    private readonly close: RallarServerAppInbox.Operation<CloseAccountCommand, AccountClosed>;
    private readonly erase: RallarServerAppInbox.Operation<EraseAccountPageCommand, AccountPageErased>;

    constructor(dependencies: AccountRemovalService.Dependencies, config: AccountRemovalService.Config) {
        this.dependencies = dependencies;
        this.config = config;
        this.close = this.registerClosure();
        this.erase = this.registerErasure();
    }

    async remove(input: AccountRemovalService.Input): Promise<Either<AppInboxFailure, AdminAccountRemovalResponse>> {
        const { traceId, username, confirmUsername } = input;
        const closed = await this.close.submit({
            command: { ...toCommandBase(input), username, confirmUsername },
            traceId
        });
        if (closed.right === undefined) {
            return Either.ofLeft(closed.left!);
        }
        const account = closed.right;
        const keptRooms = await this.erase.readReplay(toPageCommand(input, account, { scope: 'account', page: 0 })) ===
                undefined
            ? await this.leaveOthers(input, account)
            : Either.ofRight<AppInboxFailure, readonly GroupRef[]>([]);
        if (keptRooms.right === undefined) {
            return Either.ofLeft(keptRooms.left!);
        }
        const erased = await this.erasePages(input, account, { scope: 'account', keptRooms: keptRooms.right });
        return erased.right === undefined ? Either.ofLeft(erased.left!) : Either.ofRight({
            clientId: account.clientId,
            username: account.username,
            endedSessionCount: account.endedSessionCount,
            removedAtEpochMs: account.closedAtEpochMs,
            historyKeptUntilEpochMs: account.closedAtEpochMs + this.config.historyMs,
            keptRooms: erased.right.keptRooms
        });
    }

    private async leaveOthers(
        input: AccountRemovalService.Input,
        account: AccountClosed
    ): Promise<Either<AppInboxFailure, readonly GroupRef[]>> {
        const { administrator, requestId, traceId } = input;
        const departure = { session: toAccountRemovalSession(account, requestId), administrator, requestId, traceId };
        const left = await this.dependencies.parties.leave(departure);
        if (left.right === undefined) {
            return Either.ofLeft(left.left!);
        }
        const keptRooms = await this.dependencies.rooms.leave(departure);
        if (keptRooms.right === undefined) {
            return keptRooms;
        }
        for (const scope of ['friend-lists', 'documents'] as const) {
            const erased = await this.erasePages(input, account, { scope, keptRooms: [] });
            if (erased.right === undefined) {
                return Either.ofLeft(erased.left!);
            }
        }
        return keptRooms;
    }

    private async erasePages(
        input: AccountRemovalService.Input,
        account: AccountClosed,
        erasure: Pick<EraseAccountPageCommand, 'scope' | 'keptRooms'>
    ): Promise<Either<AppInboxFailure, AccountPageErased>> {
        for (let page = 0;; page++) {
            const command = { ...toPageCommand(input, account, { scope: erasure.scope, page }), ...erasure };
            const erased = await this.erase.submit({ command, traceId: input.traceId });
            if (erased.right?.finished !== false) {
                return erased;
            }
        }
    }

    private registerClosure(): RallarServerAppInbox.Operation<CloseAccountCommand, AccountClosed> {
        const { appInbox, nowEpochMs, reader } = this.dependencies;
        return appInbox.register({
            type: 'app:account-removal:close',
            decodeEnvelope: ({ data }) => decodeCloseAccountCommand(data),
            encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command, 'Close account command') }),
            toBinding: (command) => ({
                contextId: `administrator=${computeSha256CanonicalJson({ id: command.administrator.clientId })}`,
                resourceId: command.requestId
            }),
            toLogicalCommand: ({ administrator, username, confirmUsername }) => ({
                administrator: administrator.clientId,
                username,
                confirmUsername
            }),
            materialize: (command) => ({ ...command, capturedAtEpochMs: nowEpochMs() }),
            encodeResult: (result) => decodeJsonWireValue(result, 'Closed account'),
            decodeResult: decodeAccountClosed,
            writeQueuedCommand: async (command, context) => {
                const read = await reader.readClosure(command, context.message.id.traceId);
                assertNoIssue(validateAccountClosure(command, read));
                const computed = computeAccountClosure(command, read);
                return await this.commit(context, computed.result, computed);
            }
        });
    }

    private registerErasure(): RallarServerAppInbox.Operation<EraseAccountPageCommand, AccountPageErased> {
        const { appInbox, nowEpochMs, reader } = this.dependencies;
        return appInbox.register({
            type: 'app:account-removal:erase',
            decodeEnvelope: ({ data }) => decodeEraseAccountPageCommand(data),
            encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command, 'Erase account page command') }),
            toBinding: (command) => ({
                contextId: `administrator=${computeSha256CanonicalJson({ id: command.administrator.clientId })}`,
                resourceId: computeSha256CanonicalJson({
                    requestId: command.requestId,
                    scope: command.scope,
                    page: command.page
                })
            }),
            toLogicalCommand: ({ administrator, clientId, scope, page }) => ({
                administrator: administrator.clientId,
                clientId,
                scope,
                page
            }),
            materialize: (command) => ({ ...command, capturedAtEpochMs: nowEpochMs() }),
            encodeResult: (result) => decodeJsonWireValue(result, 'Erased account page'),
            decodeResult: decodeAccountPageErased,
            writeQueuedCommand: async (command, context) => {
                const read = await reader.readPage(command, context.message.id.traceId);
                assertNoIssue(validateAccountPageErasure(command, read));
                const computed = computeAccountPageErasure(command, read);
                return await this.commit(context, computed.result, computed);
            }
        });
    }

    private async commit<Result>(
        context: AppInboxMessageContext<Result>,
        result: Result,
        computed: AccountRemovalWrite
    ): Promise<Result> {
        return await this.dependencies.appInbox.commit(
            context,
            result,
            (transaction) => writeAccountRemoval(transaction, computed)
        );
    }
}

async function writeAccountRemoval(transaction: PSqlSql, computed: AccountRemovalWrite): Promise<void> {
    if (computed.storage !== null) {
        const { guard, effects } = await writeRuntimeStateGuardedBatch(transaction, computed.storage);
        if (guard.status !== 'applied' || effects.some((effect) => effect.status !== 'applied')) {
            throw new RuntimeStateWriteConflictError();
        }
    }
    await deleteAccountPersonalDocuments(transaction, computed.documents);
    if (!(await readRuntimeStateObservationsCurrent(transaction, computed.observations))) {
        throw new RuntimeStateWriteConflictError();
    }
    await writeAppOutboxInserts(transaction, computed.outbox);
}

function assertNoIssue(issues: readonly Error[]): void {
    if (issues[0] !== undefined) {
        throw issues[0];
    }
}

function toCommandBase({ administrator, requestId }: AccountRemovalService.Input): AccountRemovalCommandBase {
    return {
        administrator: {
            clientId: administrator.clientId,
            username: administrator.username,
            sessionId: administrator.sessionId,
            issuedAtEpochMs: administrator.issuedAtEpochMs,
            expiresAtEpochMs: administrator.expiresAtEpochMs
        },
        requestId,
        capturedAtEpochMs: null
    };
}

function toPageCommand(
    input: AccountRemovalService.Input,
    account: AccountClosed,
    page: Pick<EraseAccountPageCommand, 'scope' | 'page'>
): EraseAccountPageCommand {
    return { ...toCommandBase(input), clientId: account.clientId, ...page, keptRooms: [] };
}
