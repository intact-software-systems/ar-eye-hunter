/**
 * VARIANT ONLY: branch `claude/alm-receipt-end-variant`, which never merges. It measures a receipt's end through
 * AppInbox against today's direct write, and is deleted after the ruling.
 */
import { Temporal } from '@js-temporal/polyfill';

import type { ALReceiptRecordEndPort } from '@shared/alm/receipt-record/al-receipt-record-end-port.ts';
import type { ALReceiptRecordStores } from '@shared/alm/receipt-record/al-receipt-record-stores.ts';
import { ResourceInboxCompletionNotifications } from '@shared/queuebox/resource-inbox/resource-inbox-completion-notifications.ts';
import type { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '../../../queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '../../../queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '../../../queuebox/postgres/resource-inbox-results-repository.ts';
import { toAppInboxEntryCompletionAwaitability } from '../../../rallar-system/app-inbox/app-inbox-command-identity.ts';
import { isAppInboxRetryableConflict } from '../../../rallar-system/app-inbox/app-inbox-error-classification.ts';
import type { AppInboxOptions } from '../../../rallar-system/app-inbox/app-inbox-options.ts';
import {
    createAppInboxClientRuntime,
    type AppInboxClientRuntime
} from '../../../rallar-system/app-inbox/client/create-app-inbox-client-runtime.ts';
import { createAppInboxHandlerRuntime } from '../../../rallar-system/app-inbox/handler/app-inbox-handler-runtime.ts';
import { registerApplicationQueueReaderTasks } from '../../../rallar-system/middleware/rallar-middleware-queue-registration.ts';
import {
    createAppInboxCompletionRelay,
    installAppInboxCompletionNoticeSubscriber,
    type AppInboxCompletionNoticeChannel
} from '../../../rallar-system/queue-pubsub/app-inbox-completion-notice.ts';
import {
    AL_RECEIPT_END_APP_INBOX_TYPE,
    decodeALReceiptEndAppInboxCommand,
    toALReceiptEndAppInboxEnqueue,
    toALReceiptEndAppInboxResultDecoder
} from './al-receipt-end-app-inbox-command.ts';
import { registerALReceiptEndAppInboxHandler } from './al-receipt-end-app-inbox-handler.ts';

export namespace ALReceiptEndAppInboxRuntime {
    export interface Input {
        /** Every AppInbox row and every receipt row the runtime writes goes through this handle. */
        readonly sql: PSqlSql;
        /** The engine whose start and stop run the runtime's AppInbox and APP_OUTBOX readers, as the API's runs both. */
        readonly engine: InboxOutboxEngine;
        readonly serviceId: string;
        /** The clock the handler's record ends a head on; the API's record has the wall clock. */
        readonly endingNowMs: () => number;
        readonly appInboxResilience: ResourceInboxResilience;
        readonly appOutboxResilience: ResourceInboxResilience;
        /** The API's `appInbox.newLaneConcurrency` and `appInbox.newLaneHeldRows`. */
        readonly newLaneConcurrency: number;
        readonly newLaneHeldRows: number;
        readonly finishedRetentionMs: number;
        readonly options: AppInboxOptions;
        /** Where a completion is announced to the other instances; absent, one process holds every waiter. */
        readonly completionNotices: AppInboxCompletionNoticeChannel | undefined;
    }
}

/** One instance's AppInbox for the receipt end: its readers on the engine, its handler, and its client. */
export interface ALReceiptEndAppInboxRuntime {
    /** The stores with the end port set, over this runtime's client. */
    withEndPort(stores: ALReceiptRecordStores): ALReceiptRecordStores;
    /** Settles once the runtime holds its completion notice subscription. */
    readonly subscriptionReady: Promise<void>;
}

/**
 * Wired as `createRallarMiddlewareInfrastructure` and `RtcRttInboxService` wire the API's: an `InboxQueueReader` and
 * an `OutboxQueueReader` registered on the engine, the handler runtime with the one registration, and the client
 * runtime whose writer and waiter the port uses.
 */
export function createALReceiptEndAppInboxRuntime(
    input: ALReceiptEndAppInboxRuntime.Input
): ALReceiptEndAppInboxRuntime {
    const { sql, engine, serviceId, options } = input;
    const resourceInboxRepository = createPSqlResourceInboxRepository(sql, () => new Date());
    const resultRepository = new ResourceInboxResultsRepository(sql);
    const queueBox = new PSqlQueueBox(resourceInboxRepository, Temporal.Now.instant);
    const notifications = ResourceInboxCompletionNotifications.createDefault(
        input.completionNotices === undefined ? undefined : createAppInboxCompletionRelay(input.completionNotices)
    );
    const inboxQueueReader = new InboxQueueReader(queueBox, {
        newLaneConcurrency: input.newLaneConcurrency,
        newLaneHeldRows: input.newLaneHeldRows,
        completionNotifications: notifications,
        isRetryableConflict: isAppInboxRetryableConflict,
        toCompletionAwaitability: toAppInboxEntryCompletionAwaitability,
        flightEntryListener: (settlement) => engine.retainSettlingWork(InboxQueueReader.INBOX_ENQUEUE_TYPE, settlement)
    });
    registerApplicationQueueReaderTasks({
        engine,
        nowEpochMs: Date.now,
        inboxQueueReader,
        outboxQueueReader: new OutboxQueueReader(queueBox),
        appInboxResilience: input.appInboxResilience,
        appOutboxResilience: input.appOutboxResilience
    });
    const handlerRuntime = createAppInboxHandlerRuntime({
        inboxQueueReader,
        resultRepository,
        database: sql,
        serviceId,
        finishedRetentionMs: input.finishedRetentionMs,
        options
    });
    registerALReceiptEndAppInboxHandler(handlerRuntime.registry, {
        sql,
        transactionWriter: handlerRuntime.transactionWriter,
        endingNowMs: input.endingNowMs
    });
    handlerRuntime.registry.assertRegistrationComplete([AL_RECEIPT_END_APP_INBOX_TYPE]);
    const client = createAppInboxClientRuntime({
        inboxQueueReader,
        resourceInboxRepository: resourceInboxRepository.entries,
        resourceInboxResultsRepository: resultRepository,
        serviceId,
        defaultTopicId: AL_RECEIPT_END_APP_INBOX_TYPE,
        options,
        wakeOwningQueue: () => engine.wakeAfterExternalWrite(InboxQueueReader.INBOX_DEQUEUE_TYPES)
    });
    return {
        withEndPort: (stores) => ({ ...stores, end: createALReceiptEndAppInboxPort(stores.namespace, client) }),
        subscriptionReady: input.completionNotices === undefined
            ? Promise.resolve()
            : installAppInboxCompletionNoticeSubscriber({ ...input.completionNotices, notifications })
    };
}

/**
 * The end of one head through the command its key keeps: the caller whose write created the entry waits for its
 * result; any other caller answers `conflict` at once, as a second direct end does. A failed command is no answer a
 * caller can act on, so it throws.
 */
function createALReceiptEndAppInboxPort(namespace: string, client: AppInboxClientRuntime): ALReceiptRecordEndPort {
    return {
        end: async (input) => {
            const enqueue = toALReceiptEndAppInboxEnqueue(namespace, input);
            const { entry, winner } = await client.queueEntryWriter.writeIfAbsent(enqueue);
            if (!winner) {
                return Either.ofLeft({ kind: 'conflict' });
            }
            const waited = await client.resultWaiter.waitForResult(
                { enqueue, key: entry.key, traceId: enqueue.traceId, winner },
                toALReceiptEndAppInboxResultDecoder(decodeALReceiptEndAppInboxCommand(enqueue.data))
            );
            if (waited.right === undefined) {
                throw new Error(`AL receipt end command failed: ${JSON.stringify(waited.left)}`);
            }
            const result = waited.right;
            return result.kind === 'ended' ? Either.ofRight(result.head) : Either.ofLeft(result);
        }
    };
}
