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
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import type { ALReceiptRecordRef } from '@shared/alm/receipt-record/al-receipt-record-keys.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { ResourceInboxCompletionNotifications } from '@shared/queuebox/resource-inbox/resource-inbox-completion-notifications.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { createApiV1MiddlewareResilience } from '../../../../../../apps/api-v1/src/middleware-resilience.ts';
import { createPostgresSqlCall } from '../test-support/create-postgres-sql-call.ts';

/** At most 36 characters; the low-level client requires the topic to equal an `app:` type. */
const RECEIPT_END_TYPE = 'app:alm-receipt:end';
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

export type ReceiptEndOutcome = 'ended' | 'head-absent' | 'not-due' | 'conflict';

export interface ReceiptEndAppInboxInput {
    /** The instance's handle: the record's reads, the queue and the AppInbox transaction all go through it. */
    readonly sql: PSqlSql;
    readonly namespace: string;
    readonly nowMs: () => number;
    /** Called once the AppInbox transaction that ran a message's `end` has committed, on the instance that ran it. */
    readonly onCommitted: (msgId: string, outcome: ReceiptEndOutcome) => void;
    /** Called once a background command's transaction has committed, on the instance that ran it. */
    readonly onBackgroundCommitted: (commandId: string) => void;
}

export interface ReceiptEndAppInbox {
    /** One AppInbox command for one message's `end`; resolves when the command's queue row is committed. */
    enqueue(ref: ALReceiptRecordRef): Promise<void>;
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
 * A measurement prototype, not a product path: the receipt record's `end` as one AppInbox command per message, on
 * AppInbox as api-v1 composes it (standing flight, engine wake on enqueue, retryable-conflict classification).
 *
 * The command's context is the message, so a message's commands run one at a time and messages run side by side. Its
 * request key is the message ref, so a second enqueue of the same `end` is the queue's duplicate. The handler reads
 * and computes outside the transaction with the record's own code, and the statements that code computed (the fenced
 * head and its `AL_RECEIPT_ENDED` work row) run inside AppInbox's transaction, with its result row and finalization.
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
        defaultTopicId: RECEIPT_END_TYPE,
        wakeOwningQueue
    });
    const handlerRuntime = createAppInboxHandlerRuntime({
        finishedRetentionMs,
        inboxQueueReader,
        resultRepository: results,
        database: sql,
        serviceId: SERVICE_ID
    });
    handlerRuntime.registry.registerHandler<ALReceiptRecordRef, JsonWireValue>({
        type: RECEIPT_END_TYPE,
        decodeCommand: decodeReceiptEndCommand,
        encodeResult: (result) => result,
        writeQueuedCommand: async (ref, context) => {
            const computed = await computeReceiptEnd({ sql, namespace, nowMs }, ref);
            const completionInput = {
                ...handlerRuntime.transactionWriter.readCompletionFacts(context),
                status: EntityStatus.COMPLETED,
                durableResult: { outcome: computed.outcome }
            } as const;
            const completion = computeAppInboxCompletion(completionInput);
            const issues = validateAppInboxCompletion(completionInput, completion);
            if (issues.length > 0) {
                throw new TypeError(`Receipt end completion is invalid: ${JSON.stringify(issues)}`);
            }
            const result = await handlerRuntime.transactionWriter.writeComputedMutation(
                context,
                completion,
                async (transaction) => await computed.write?.(transaction)
            );
            input.onCommitted(ref.msgId, computed.outcome);
            return result;
        }
    });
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
        enqueue: async (ref) => {
            await queueEntryWriter.enqueue({
                type: RECEIPT_END_TYPE,
                topicId: RECEIPT_END_TYPE,
                traceId: ref.msgId,
                resourceId: ref.msgId,
                contextId: ref.msgId,
                data: { originPeerId: ref.originPeerId, msgId: ref.msgId }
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

interface ComputedReceiptEnd {
    readonly outcome: ReceiptEndOutcome;
    /** The record's computed commit; absent when the record decided to write nothing. */
    readonly write: PSqlTransactionWrite<void> | undefined;
}

/**
 * Runs the record's own `end` against a handle that answers its reads and keeps its one transaction instead of
 * opening it, so the caller runs exactly those statements in a transaction of its own. The record does nothing after
 * its write, so keeping the write back changes no read.
 */
async function computeReceiptEnd(
    dependencies: Pick<ReceiptEndAppInboxInput, 'sql' | 'namespace' | 'nowMs'>,
    ref: ALReceiptRecordRef
): Promise<ComputedReceiptEnd> {
    const { sql, namespace, nowMs } = dependencies;
    const kept: PSqlTransactionWrite<void>[] = [];
    const keeping: PSqlSql = Object.assign(createPostgresSqlCall(sql, sql), {
        begin: async <T>(write: PSqlTransactionWrite<T>): Promise<T> => {
            kept.push(async (transaction) => void await write(transaction));
            return undefined as T;
        }
    });
    const backend = new PSqlAdmissionWorkBackend({ sql: keeping, namespace, nowMs });
    const ended = await new ALReceiptRecord({ backend, namespace, nowMs }).end(ref);
    return { outcome: ended.left === undefined ? 'ended' : ended.left.kind, write: kept[0] };
}

function decodeReceiptEndCommand(value: JsonWireValue): ALReceiptRecordRef {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new TypeError('Receipt end command must be an object');
    }
    const { originPeerId, msgId } = value as Readonly<Record<string, JsonWireValue>>;
    if (typeof originPeerId !== 'string' || typeof msgId !== 'string') {
        throw new TypeError('Receipt end command must name its origin and message');
    }
    return { originPeerId, msgId };
}
