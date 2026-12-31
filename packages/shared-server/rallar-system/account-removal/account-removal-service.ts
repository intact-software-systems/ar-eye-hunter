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
import type { PersistedAuthSession } from '../auth/persistence/persisted-auth-session.ts';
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
import {
    readLostRemovalSession,
    toAccountRemovalSession,
    type RemovalSessionReader
} from './account-removal-session.ts';
import type { AccountDeparture, AccountRoomDeparture } from './account-room-departure.ts';
import type { AccountSearchDeparture } from './account-search-departure.ts';
import { computeAccountClosure, validateAccountClosure } from './compute-account-closure.ts';
import { computeAccountPageErasure, validateAccountPageErasure } from './compute-account-page-erasure.ts';

export namespace AccountRemovalService {
    export interface Dependencies extends RemovalSessionReader {
        readonly appInbox: Pick<RallarServerAppInbox, 'register' | 'commit'>;
        readonly reader: Pick<AccountRemovalReader, 'readClosure' | 'readPage' | 'isAccountStored'>;
        readonly rooms: Pick<AccountRoomDeparture, 'leave'>;
        readonly parties: Pick<AccountPartyDeparture, 'leave'>;
        readonly searches: Pick<AccountSearchDeparture, 'leave'>;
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
            command: { ...toCommandBase(input), username, confirmUsername, continuation: null },
            traceId
        });
        if (closed.right === undefined) {
            return Either.ofLeft(closed.left!);
        }
        const account = closed.right;
        const session = await this.openSession(input, account);
        if (session.right === undefined) {
            return Either.ofLeft(session.left!);
        }
        const { administrator, requestId } = input;
        const departure = { session: session.right, administrator, requestId, traceId };
        const keptRooms = await this.leaveOthers(departure);
        // A repeat beside the first delivery can lose its session because the other one finished; it has the answer.
        if (keptRooms.right === undefined && await this.dependencies.reader.isAccountStored(account.clientId)) {
            return Either.ofLeft(keptRooms.left!);
        }
        const erased = await this.erasePages(departure, { scope: 'account', keptRooms: keptRooms.right ?? [] });
        return erased.right === undefined ? Either.ofLeft(erased.left!) : Either.ofRight({
            clientId: account.clientId,
            username: account.username,
            endedSessionCount: account.endedSessionCount,
            removedAtEpochMs: account.closedAtEpochMs,
            historyKeptUntilEpochMs: account.closedAtEpochMs + this.config.historyMs,
            keptRooms: erased.right.keptRooms
        });
    }

    /** A repeat after the first session ended closes the account again under a new one, unless the account is gone. */
    private async openSession(
        input: AccountRemovalService.Input,
        account: AccountClosed
    ): Promise<Either<AppInboxFailure, PersistedAuthSession>> {
        const { requestId, traceId, username, confirmUsername } = input;
        const { reader, nowEpochMs } = this.dependencies;
        const session = toAccountRemovalSession(account, requestId);
        if (
            await readLostRemovalSession(this.dependencies, session) === null ||
            !(await reader.isAccountStored(account.clientId))
        ) {
            return Either.ofRight(session);
        }
        const continuation = { clientId: account.clientId, continuedAtEpochMs: nowEpochMs() };
        const reopened = await this.close.submit({
            command: { ...toCommandBase(input), username, confirmUsername, continuation },
            traceId
        });
        return reopened.mapRight((closedAgain) => toAccountRemovalSession(closedAgain, requestId));
    }

    /**
     * The friend lists go first: only a friend can invite somebody to a party, so afterwards nobody can bring the
     * account back into one. Once the account's own rows have begun to go there is nothing left to leave.
     */
    private async leaveOthers(departure: AccountDeparture): Promise<Either<AppInboxFailure, readonly GroupRef[]>> {
        const { parties, searches, rooms } = this.dependencies;
        if (await this.erase.readReplay(toPageCommand(departure, { scope: 'account', page: 0 })) !== undefined) {
            return Either.ofRight([]);
        }
        const beforeRooms = [
            async () => await this.erasePages(departure, { scope: 'friend-lists', keptRooms: [] }),
            async () => await parties.leave(departure),
            async () => await searches.leave(departure)
        ];
        for (const leave of beforeRooms) {
            const { left } = await leave();
            if (left !== undefined) {
                return Either.ofLeft(left);
            }
        }
        const keptRooms = await rooms.leave(departure);
        if (keptRooms.right === undefined) {
            return keptRooms;
        }
        const erased = await this.erasePages(departure, { scope: 'documents', keptRooms: keptRooms.right });
        return erased.mapRight((page) => page.keptRooms);
    }

    private async erasePages(
        departure: AccountDeparture,
        erasure: Pick<EraseAccountPageCommand, 'scope' | 'keptRooms'>
    ): Promise<Either<AppInboxFailure, AccountPageErased>> {
        let { keptRooms } = erasure;
        for (let page = 0;; page++) {
            const command = { ...toPageCommand(departure, { scope: erasure.scope, page }), keptRooms };
            const erased = await this.erase.submit({ command, traceId: departure.traceId });
            if (erased.right?.finished !== false) {
                return erased;
            }
            keptRooms = erased.right.keptRooms;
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
                resourceId: command.continuation === null
                    ? command.requestId
                    : computeSha256CanonicalJson({
                        requestId: command.requestId,
                        continuedAtEpochMs: command.continuation.continuedAtEpochMs
                    })
            }),
            toLogicalCommand: ({ administrator, username, confirmUsername, continuation }) =>
                decodeJsonWireValue({
                    administrator: administrator.clientId,
                    username,
                    confirmUsername,
                    continuation
                }, 'Logical close account command'),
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

function toCommandBase(
    { administrator, requestId }: Pick<AccountRemovalService.Input, 'administrator' | 'requestId'>
): AccountRemovalCommandBase {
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
    departure: AccountDeparture,
    page: Pick<EraseAccountPageCommand, 'scope' | 'page'>
): EraseAccountPageCommand {
    const { clientId, sessionId } = departure.session;
    return { ...toCommandBase(departure), clientId, ...page, removalSessionId: sessionId, keptRooms: [] };
}
