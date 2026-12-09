/**
 * VARIANT ONLY: branch `claude/alm-receipt-end-variant`, which never merges. It runs the receipt record's PostgreSQL
 * tests with the end port set, each end through AppInbox.
 *
 * Every runtime's reader claims any entry of the one type, as API instances do. A case whose handler ends on a moved
 * clock therefore needs no other file's runtime running: run these files with `--no-file-parallelism`.
 */
import { Temporal } from '@js-temporal/polyfill';

import {
    createALReceiptEndAppInboxRuntime,
    type ALReceiptEndAppInboxRuntime
} from '@shared-server/al-runtime/postgres/receipt-end-app-inbox/create-al-receipt-end-app-inbox-runtime.ts';
import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type {
    AppInboxCompletionNotice,
    AppInboxCompletionNoticeChannel
} from '@shared-server/rallar-system/queue-pubsub/app-inbox-completion-notice.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import apiV1Defaults from '../../../../../../apps/api-v1/resources/configuration/defaults-config.json' with { type: 'json' };

/** One process's completion notices between the AppInbox runtimes of a test's instances, as NOTIFY joins the API's. */
export interface ReceiptEndCompletionBus {
    channelFor(publisherId: string): AppInboxCompletionNoticeChannel;
}

export interface CreateReceiptEndTestAppInboxInput {
    readonly sql: PSqlSql;
    readonly engine: InboxOutboxEngine;
    readonly serviceId: string;
    /** The clock the handler's record ends a head on. */
    readonly endingNowMs: () => number;
    readonly bus: ReceiptEndCompletionBus | undefined;
}

export function createReceiptEndCompletionBus(): ReceiptEndCompletionBus {
    const subscribers = new Set<(notice: AppInboxCompletionNotice) => Promise<void> | void>();
    const transport: AppInboxCompletionNoticeChannel['transport'] = {
        publish: async (notice) => {
            await Promise.all([...subscribers].map(async (onNotice) => await onNotice(notice)));
        },
        subscribe: async (_channel, onNotice) => {
            subscribers.add(onNotice);
        }
    };
    return { channelFor: (publisherId) => ({ transport, channel: 'receipt-end-test', publisherId }) };
}

/** A runtime on the API's AppInbox defaults, its readers on the given engine; the caller starts and stops it. */
export function createReceiptEndTestAppInbox(input: CreateReceiptEndTestAppInboxInput): ALReceiptEndAppInboxRuntime {
    const duration = Temporal.Duration.from({ seconds: 10 });
    const resilience = ResourceInboxResilience.createDefault(new CircuitBreakerPolicy(100, duration, duration, duration));
    return createALReceiptEndAppInboxRuntime({
        sql: input.sql,
        engine: input.engine,
        serviceId: input.serviceId,
        endingNowMs: input.endingNowMs,
        appInboxResilience: resilience,
        appOutboxResilience: resilience,
        newLaneConcurrency: apiV1Defaults.appInbox.newLaneConcurrency,
        newLaneHeldRows: apiV1Defaults.appInbox.newLaneHeldRows,
        finishedRetentionMs: apiV1Defaults.appInbox.finishedRetentionMs,
        options: { conflictRetryMaxDelayMs: apiV1Defaults.appInbox.retry.conflictMaxDelayMs },
        completionNotices: input.bus?.channelFor(input.serviceId)
    });
}
