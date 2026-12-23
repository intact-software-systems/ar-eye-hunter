import { Temporal } from '@js-temporal/polyfill';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import type { PSqlSql, PSqlTransactionWrite } from '@shared-server/postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { isAppInboxRetryableConflict } from '@shared-server/rallar-system/app-inbox/app-inbox-error-classification.ts';
import { createAppInboxRetryFinalizer } from '@shared-server/rallar-system/app-inbox/app-inbox-retry-finalization.ts';
import { createAppInboxClientRuntime } from '@shared-server/rallar-system/app-inbox/client/create-app-inbox-client-runtime.ts';
import {
    computeAppInboxCompletion,
    validateAppInboxCompletion
} from '@shared-server/rallar-system/app-inbox/handler/app-inbox-completion-computation.ts';
import { createAppInboxHandlerRuntime } from '@shared-server/rallar-system/app-inbox/handler/app-inbox-handler-runtime.ts';
import { registerApplicationQueueReaderTasks } from '@shared-server/rallar-system/middleware/rallar-middleware-queue-registration.ts';
import { decodeJsonWireValue, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { decodeALAdmissionRecord } from '@shared/alm/al-admission-value-validation.ts';
import { toALReceiptRecordHeadKey, type ALReceiptRecordRef } from '@shared/alm/receipt-record/al-receipt-record-keys.ts';
import { decodeALReceiptRecordOpening, type ALReceiptRecordOpening } from '@shared/alm/receipt-record/al-receipt-record-rows.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import type { ALReceiptRecordConfirmationDto } from '@shared/alm/receipt-record/validate-al-receipt-record-confirmation.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { ResourceInboxCompletionNotifications } from '@shared/queuebox/resource-inbox/resource-inbox-completion-notifications.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { createApiV1MiddlewareResilience } from '../../../../../../apps/api-v1/src/middleware-resilience.ts';
import { createPostgresSqlCall } from '../test-support/create-postgres-sql-call.ts';

/** At most 36 characters; the low-level client requires the topic to equal an `app:` type. */
const OPERATION_TYPES = {
    open: 'app:alm-receipt:open',
    count: 'app:alm-receipt:count',
    end: 'app:alm-receipt:end'
} as const satisfies Readonly<Record<ReceiptOperation, string>>;
const BACKGROUND_TYPE = 'app:alm-receipt:background';
const SERVICE_ID = 'receipt-end-measurement';

/** api-v1's defaults (`apps/api-v1/resources/configuration/defaults-config.json`, `appInbox`). */
export const RECEIPT_END_APP_INBOX_DEFAULTS = {
    newLaneConcurrency: 4,
    newLaneHeldRows: 16,
    finishedRetentionMs: 86_400_000,
    retry: { maxAttempts: 20, maxDelayMs: 30_000, conflictMaxDelayMs: 1_200 },
    circuitBreaker: { failureThreshold: 10, openDurationMs: 10_000, resetDurationMs: 10_000, samplingDurationMs: 10_000 }
} as const;

/** The record's three writes. */
export type ReceiptOperation = 'open' | 'count' | 'end';

export type ReceiptCommand =
    | Readonly<{ operation: 'open'; opening: ALReceiptRecordOpening; }>
    | Readonly<{ operation: 'count'; confirmation: ALReceiptRecordConfirmationDto; }>
    | Readonly<{ operation: 'end'; ref: ALReceiptRecordRef; }>;

export type ReceiptOutcome =
    | 'opened'
    | 'counted'
    | 'ended'
    | 'head-absent'
    | 'not-due'
    | 'conflict'
    | 'invalid-opening'
    | 'invalid-confirmation';

export interface ReceiptEndAppInboxInput {
    /** The instance's handle: the record's reads, the queue and the AppInbox transaction all go through it. */
    readonly sql: PSqlSql;
    readonly namespace: string;
    readonly nowMs: () => number;
    /** Called once a receipt command's transaction has committed and its operation has answered, on the instance that ran it. */
    readonly onCommitted: (msgId: string, outcome: ReceiptOutcome) => void;
    /** Called once a background command's transaction has committed, on the instance that ran it. */
    readonly onBackgroundCommitted: (commandId: string) => void;
}

export interface ReceiptEndAppInbox {
    /** One AppInbox command for one write; resolves when the command's queue row is committed. */
    enqueue(command: ReceiptCommand): Promise<void>;
    /**
     * One command of another kind on the same AppInbox, in a context of its own: a stand-in for the other mutations
     * that share its lane. It reads once outside its transaction and sends one statement inside it, which is less
     * than a join or a login does.
     */
    enqueueBackground(commandId: string): Promise<void>;
    start(): void;
    stop(): Promise<void>;
}

/**
 * A measurement prototype, not a product path: each of the receipt record's writes as one AppInbox command, on
 * AppInbox as api-v1 composes it (standing flight, engine wake on enqueue, retryable-conflict classification).
 *
 * An `open`'s or an `end`'s context and request key are the message, a `count`'s the message and its recipient, so
 * messages, and the recipients of one message, run side by side, and a second enqueue of the same write is the queue's
 * duplicate. The handler runs the record's own code: its reads and its computation outside the transaction, and the
 * statements it computed inside AppInbox's transaction, with the result row and the finalization.
 */
export function createReceiptEndAppInbox(input: ReceiptEndAppInboxInput): ReceiptEndAppInbox {
    const { sql, namespace, nowMs } = input;
    const { finishedRetentionMs } = RECEIPT_END_APP_INBOX_DEFAULTS;
    const engine = new InboxOutboxEngine();
    const completionNotifications = ResourceInboxCompletionNotifications.createDefault();
    const queueInbox = createPSqlResourceInboxRepository(sql, () => new Date());
    const results = new ResourceInboxResultsRepository(sql);
    const finalizeRetry = createAppInboxRetryFinalizer({ finishedRetentionMs, database: sql });
    const inboxQueueReader = new InboxQueueReader(new PSqlQueueBox(queueInbox, Temporal.Now.instant), {
        newLaneConcurrency: RECEIPT_END_APP_INBOX_DEFAULTS.newLaneConcurrency,
        newLaneHeldRows: RECEIPT_END_APP_INBOX_DEFAULTS.newLaneHeldRows,
        completionNotifications,
        isRetryableConflict: isAppInboxRetryableConflict,
        onRetryExhausted: finalizeRetry,
        onRetryExhaustionRecovery: finalizeRetry,
        flightEntryListener: (settlement) => engine.retainSettlingWork(InboxQueueReader.INBOX_ENQUEUE_TYPE, settlement)
    });
    const wakeOwningQueue = () => engine.wakeAfterExternalWrite(InboxQueueReader.INBOX_DEQUEUE_TYPES);
    const { queueEntryWriter } = createAppInboxClientRuntime({
        inboxQueueReader,
        resourceInboxRepository: queueInbox.entries,
        resourceInboxResultsRepository: results,
        serviceId: SERVICE_ID,
        defaultTopicId: OPERATION_TYPES.end,
        wakeOwningQueue
    });
    const handlerRuntime = createAppInboxHandlerRuntime({
        finishedRetentionMs,
        inboxQueueReader,
        resultRepository: results,
        database: sql,
        serviceId: SERVICE_ID
    });
    for (const type of Object.values(OPERATION_TYPES)) {
        handlerRuntime.registry.registerHandler<ReceiptCommand, JsonWireValue>({
            type,
            decodeCommand: decodeReceiptCommand,
            encodeResult: (result) => result,
            writeQueuedCommand: async (command, context) => {
                const completionInput = {
                    ...handlerRuntime.transactionWriter.readCompletionFacts(context),
                    status: EntityStatus.COMPLETED,
                    durableResult: { accepted: true }
                } as const;
                const completion = computeAppInboxCompletion(completionInput);
                const issues = validateAppInboxCompletion(completionInput, completion);
                if (issues.length > 0) {
                    throw new TypeError(`Receipt command completion is invalid: ${JSON.stringify(issues)}`);
                }
                const outcome = await writeInAppInboxTransaction({ sql, namespace, nowMs }, command, async (write) => {
                    await handlerRuntime.transactionWriter.writeComputedMutation(context, completion, write);
                });
                input.onCommitted(toReceiptCommandRef(command).msgId, outcome);
                return completion.durableResult;
            }
        });
    }
    handlerRuntime.registry.registerHandler<string, JsonWireValue>({
        type: BACKGROUND_TYPE,
        decodeCommand: (value) => String(value),
        encodeResult: (result) => result,
        writeQueuedCommand: async (commandId, context) => {
            await sql`select 1 as background_read`;
            const completionInput = {
                ...handlerRuntime.transactionWriter.readCompletionFacts(context),
                status: EntityStatus.COMPLETED,
                durableResult: { accepted: true }
            } as const;
            const result = await handlerRuntime.transactionWriter.writeComputedMutation(
                context,
                computeAppInboxCompletion(completionInput),
                async (transaction) => void await transaction`select 1 as background_write`
            );
            input.onBackgroundCommitted(commandId);
            return result;
        }
    });
    const resilience = createApiV1MiddlewareResilience(
        RECEIPT_END_APP_INBOX_DEFAULTS.circuitBreaker,
        RECEIPT_END_APP_INBOX_DEFAULTS.retry
    );
    registerApplicationQueueReaderTasks({
        engine,
        nowEpochMs: Date.now,
        inboxQueueReader,
        outboxQueueReader: new OutboxQueueReader(new InMemoryQueueBox()),
        appInboxResilience: resilience.inbox,
        appOutboxResilience: resilience.appOutbox
    });
    return {
        enqueue: async (command) => {
            const { msgId } = toReceiptCommandRef(command);
            const id = command.operation === 'count' ? `${msgId}:${command.confirmation.recipientPeerId}` : msgId;
            const type = OPERATION_TYPES[command.operation];
            await queueEntryWriter.enqueue({
                type,
                topicId: type,
                traceId: msgId,
                resourceId: id,
                contextId: id,
                data: decodeJsonWireValue(command)
            });
        },
        enqueueBackground: async (commandId) => {
            await queueEntryWriter.enqueue({
                type: BACKGROUND_TYPE,
                topicId: BACKGROUND_TYPE,
                traceId: commandId,
                resourceId: commandId,
                contextId: commandId,
                data: commandId
            });
        },
        start: () => engine.start(),
        stop: async () => await engine.stop()
    };
}

/**
 * Runs the record's own operation against a handle whose one transaction is AppInbox's: what the operation reads
 * before its write it reads outside that transaction, its statements run inside it, and what it reads after its commit
 * (the confirmations an `open` or a `count` answers with) it reads after that commit. An operation that writes nothing
 * still completes its command. A write that failed is thrown past the record, which would answer it as a `conflict`,
 * so AppInbox classifies it.
 */
async function writeInAppInboxTransaction(
    dependencies: Pick<ReceiptEndAppInboxInput, 'sql' | 'namespace' | 'nowMs'>,
    command: ReceiptCommand,
    writeMutation: (write: PSqlTransactionWrite<void>) => Promise<void>
): Promise<ReceiptOutcome> {
    const { sql, namespace, nowMs } = dependencies;
    let written = false;
    let failure: Error | undefined;
    const handle: PSqlSql = Object.assign(createPostgresSqlCall(sql, sql), {
        begin: async <T>(write: PSqlTransactionWrite<T>): Promise<T> => {
            let value: T | undefined;
            try {
                await writeMutation(async (transaction) => {
                    value = await write(transaction);
                });
            }
            catch (error) {
                failure = error as Error;
                throw error;
            }
            written = true;
            return value as T;
        }
    });
    const backend = new PSqlAdmissionWorkBackend({ sql: handle, namespace, nowMs });
    const outcome = await writeReceiptCommand(new ALReceiptRecord({ backend, namespace, nowMs }), command);
    if (failure !== undefined) {
        throw failure;
    }
    if (!written) {
        await writeMutation(async () => {});
    }
    return outcome;
}

/** One operation on the record, as `main` runs it; both variants go through here. */
export async function writeReceiptCommand(record: ALReceiptRecord, command: ReceiptCommand): Promise<ReceiptOutcome> {
    switch (command.operation) {
        case 'open':
            return (await record.open(command.opening)).left?.kind ?? 'opened';
        case 'count':
            return (await record.count(command.confirmation)).left?.kind ?? 'counted';
        case 'end':
            return (await record.end(command.ref)).left?.kind ?? 'ended';
    }
}

export function toReceiptCommandRef(command: ReceiptCommand): ALReceiptRecordRef {
    switch (command.operation) {
        case 'open':
            return command.opening;
        case 'count':
            return command.confirmation;
        case 'end':
            return command.ref;
    }
}

function decodeReceiptCommand(value: JsonWireValue): ReceiptCommand {
    const { operation } = decodeALAdmissionRecord(value, ['operation'], ['opening', 'confirmation', 'ref']);
    switch (operation) {
        case 'open': {
            const { opening } = decodeALAdmissionRecord(value, ['operation', 'opening']);
            const { originPeerId, msgId } = opening as Readonly<Record<string, JsonWireValue>>;
            const key = toALReceiptRecordHeadKey('', decodeReceiptRef({ originPeerId, msgId }));
            return { operation, opening: decodeALReceiptRecordOpening(opening, key) };
        }
        case 'count': {
            const { confirmation } = decodeALAdmissionRecord(value, ['operation', 'confirmation']);
            const { recipientPeerId, kind, ...ref } = decodeALAdmissionRecord(
                confirmation,
                ['originPeerId', 'msgId', 'recipientPeerId', 'kind']
            );
            if (typeof recipientPeerId !== 'string' || kind !== 'not-sent') {
                throw new TypeError('Receipt count command must be the server\'s not-sent of one recipient');
            }
            return { operation, confirmation: { ...decodeReceiptRef(ref), recipientPeerId, kind } };
        }
        case 'end':
            return { operation, ref: decodeReceiptRef(decodeALAdmissionRecord(value, ['operation', 'ref']).ref) };
        default:
            throw new TypeError('Receipt command must name its operation');
    }
}

function decodeReceiptRef(value: Parameters<typeof decodeALAdmissionRecord>[0]): ALReceiptRecordRef {
    const { originPeerId, msgId } = decodeALAdmissionRecord(value, ['originPeerId', 'msgId']);
    if (typeof originPeerId !== 'string' || typeof msgId !== 'string') {
        throw new TypeError('Receipt command must name its origin and message');
    }
    return { originPeerId, msgId };
}
