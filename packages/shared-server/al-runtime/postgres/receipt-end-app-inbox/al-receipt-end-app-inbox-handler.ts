/**
 * VARIANT ONLY: branch `claude/alm-receipt-end-variant`, which never merges. It measures a receipt's end through
 * AppInbox against today's direct write, and is deleted after the ruling.
 */
import type { ALAdmissionDecoder } from '@shared/alm/al-admission-decoder.ts';
import type {
    ALAdmissionReadSession,
    ALAdmissionWorkBackend,
    ALAdmissionWorkWriteContext
} from '@shared/alm/al-admission-work-backend.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import type { AppInboxMessageContext } from '../../../rallar-system/app-inbox/app-inbox-contracts.ts';
import {
    computeAppInboxCompletion,
    validateAppInboxCompletion
} from '../../../rallar-system/app-inbox/handler/app-inbox-completion-computation.ts';
import type { AppInboxHandlerRegistry } from '../../../rallar-system/app-inbox/handler/app-inbox-handler-registry.ts';
import type { AppInboxTransactionWriter } from '../../../rallar-system/app-inbox/handler/app-inbox-transaction-writer.ts';
import { RuntimeStateWriteConflictError } from '../../../runtime-state/optimistic-runtime-state-write.ts';
import {
    hasPSqlAdmissionWrites,
    PSqlAdmissionWorkBackend,
    writePSqlAdmissionCommit,
    type PSqlAdmissionCommit
} from '../p-sql-admission-work-backend.ts';
import {
    AL_RECEIPT_END_APP_INBOX_TYPE,
    decodeALReceiptEndAppInboxCommand,
    encodeALReceiptEndAppInboxResult,
    type ALReceiptEndAppInboxCommand,
    type ALReceiptEndAppInboxResult
} from './al-receipt-end-app-inbox-command.ts';

export interface ALReceiptEndAppInboxHandlerDependencies {
    readonly sql: PSqlSql;
    readonly transactionWriter: AppInboxTransactionWriter;
    /** The clock the record ends a head on: the wall clock, as every API instance's record has. */
    readonly endingNowMs: () => number;
}

/** What the read and the compute leave for the write: the result, and the commit of the ended head if it ends. */
interface ALReceiptEndComputed {
    readonly result: ALReceiptEndAppInboxResult;
    readonly commit: PSqlAdmissionCommit | undefined;
}

export function registerALReceiptEndAppInboxHandler(
    registry: AppInboxHandlerRegistry,
    dependencies: ALReceiptEndAppInboxHandlerDependencies
): void {
    registry.registerHandler({
        type: AL_RECEIPT_END_APP_INBOX_TYPE,
        decodeCommand: decodeALReceiptEndAppInboxCommand,
        encodeResult: encodeALReceiptEndAppInboxResult,
        writeQueuedCommand: (command, context) => writeQueuedALReceiptEnd(command, context, dependencies)
    });
}

/**
 * `read` and `compute` are today's end over a backend that computes its commit and begins nothing: the head and its
 * confirmations read outside any transaction, the tally and the ending computed from them. `validate` is the same
 * end's decision: only an open, due head yields a commit. `write` writes that commit, the fenced head first, on the
 * AppInbox transaction beside the completion. A head that moved since the read rolls the attempt back as a conflict,
 * and the fresh attempt reads it ended and completes `conflict`.
 */
async function writeQueuedALReceiptEnd(
    command: ALReceiptEndAppInboxCommand,
    context: AppInboxMessageContext<ALReceiptEndAppInboxResult>,
    dependencies: ALReceiptEndAppInboxHandlerDependencies
): Promise<ALReceiptEndAppInboxResult> {
    const computed = await computeALReceiptEnd(command, dependencies);
    const completionInput = {
        ...dependencies.transactionWriter.readCompletionFacts(context),
        durableResult: computed.result,
        status: EntityStatus.COMPLETED
    };
    const completion = computeAppInboxCompletion(completionInput);
    const completionIssue = validateAppInboxCompletion(completionInput, completion)[0];
    if (completionIssue) {
        throw completionIssue.cause;
    }
    return await dependencies.transactionWriter.writeComputedMutation(
        context,
        completion,
        (transaction) => writeALReceiptEnd(transaction, computed.commit, dependencies.endingNowMs)
    );
}

async function computeALReceiptEnd(
    command: ALReceiptEndAppInboxCommand,
    dependencies: ALReceiptEndAppInboxHandlerDependencies
): Promise<ALReceiptEndComputed> {
    const { namespace } = command;
    const backend = new ALReceiptEndComputingBackend(
        new PSqlAdmissionWorkBackend({ sql: dependencies.sql, namespace, nowMs: dependencies.endingNowMs })
    );
    const record = new ALReceiptRecord({ backend, namespace, nowMs: dependencies.endingNowMs });
    const ended = await record.end(command);
    if (ended.right !== undefined) {
        return { result: { kind: 'ended', head: ended.right }, commit: backend.getComputedCommit() };
    }
    return {
        result: ended.left?.kind === 'head-absent' ? { kind: 'head-absent' } : { kind: 'conflict' },
        commit: undefined
    };
}

/** A commit the transaction finds moved is a conflict AppInbox retries on its conflict schedule. */
async function writeALReceiptEnd(
    transaction: PSqlSql,
    commit: PSqlAdmissionCommit | undefined,
    endingNowMs: () => number
): Promise<void> {
    if (commit === undefined || !hasPSqlAdmissionWrites(commit)) {
        return;
    }
    try {
        await writePSqlAdmissionCommit(transaction, commit, () => new Date(endingNowMs()));
    }
    catch (error) {
        if (error instanceof ALAdmissionBackendConflictError) {
            throw new RuntimeStateWriteConflictError();
        }
        throw error;
    }
}

/** The receipt record's backend whose `write` computes the commit and keeps it, and begins no transaction. */
class ALReceiptEndComputingBackend implements ALAdmissionWorkBackend {
    readonly workQueue: PSqlAdmissionWorkBackend['workQueue'];
    private readonly backend: PSqlAdmissionWorkBackend;
    private computedCommit: PSqlAdmissionCommit | undefined;

    constructor(backend: PSqlAdmissionWorkBackend) {
        this.backend = backend;
        this.workQueue = backend.workQueue;
    }

    getComputedCommit(): PSqlAdmissionCommit | undefined {
        return this.computedCommit;
    }

    async ready(): Promise<void> {
        await this.backend.ready();
    }

    read<V>(key: string, decode: ALAdmissionDecoder<V>): Promise<V | undefined> {
        return this.backend.read(key, decode);
    }

    list<V>(prefix: string, decode: ALAdmissionDecoder<V>) {
        return this.backend.list(prefix, decode);
    }

    readWithin<T>(read: (session: ALAdmissionReadSession) => Promise<T>): Promise<T> {
        return this.backend.readWithin(read);
    }

    async write<T>(fn: (context: ALAdmissionWorkWriteContext) => Promise<T>): Promise<T> {
        const { result, commit } = await this.backend.computeWrite(fn);
        this.computedCommit = commit;
        return result;
    }
}
