/**
 * VARIANT ONLY: branch `claude/alm-receipt-end-variant`, which never merges. It measures a receipt's end through
 * AppInbox against today's direct write, and is deleted after the ruling.
 */
import { createALReceiptEndAppInboxRuntime } from '@shared-server/al-runtime/postgres/receipt-end-app-inbox/create-al-receipt-end-app-inbox-runtime.ts';
import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { ALReceiptRecordStores } from '@shared/alm/receipt-record/al-receipt-record-stores.ts';
import { API_MUTATION_COMPLETION_WAIT_MAX_ELAPSED_MS } from '@shared/api/mutation/api-mutation-completion-wait-max-elapsed-ms.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import apiV1Defaults from '../../../../resources/configuration/defaults-config.json' with { type: 'json' };
import type { ApiV1CircuitBreakerConfiguration } from '../../../../src/configuration/api-v1-configuration.ts';
import type { ApiV1DatabaseNotificationPort } from '../../../../src/db/api-v1-database-lifecycle.ts';
import {
    API_V1_APP_INBOX_COMPLETION_CHANNEL,
    createPostgresAppInboxCompletionNoticeTransport
} from '../../../../src/db/create-postgres-app-inbox-completion-notice-transport.ts';
import { createApiV1MiddlewareResilience } from '../../../../src/middleware-resilience.ts';
import { toApiAppInboxServiceOptions } from '../../../../src/services/timing-service.ts';

/** `direct` is today's end, in one backend write; `app-inbox` ends a due head through one AppInbox command. */
export type RoomSendReceiptEnd = 'direct' | 'app-inbox';

export const ROOM_SEND_RECEIPT_ENDS: readonly RoomSendReceiptEnd[] = ['direct', 'app-inbox'];

export interface RoomSendReceiptEndInput {
    readonly receiptEnd: RoomSendReceiptEnd;
    /** The instance's delayed handle: the AppInbox's rows go through it as every other row of the instance does. */
    readonly sql: PSqlSql;
    /** The instance's delayed port: a completion is announced to the other instances through it. */
    readonly notification: ApiV1DatabaseNotificationPort;
    /** The instance's engine: its start and stop run the AppInbox readers too. */
    readonly queueEngine: InboxOutboxEngine;
    readonly runId: string;
    readonly publisherId: string;
    readonly queueResilience: ApiV1CircuitBreakerConfiguration;
}

/** The record's stores under the run's receipt end, and the wait for the AppInbox's completion subscription. */
export interface RoomSendReceiptEndStores {
    readonly stores: ALReceiptRecordStores;
    readonly subscriptionReady: Promise<void>;
}

/**
 * Under `app-inbox`, the stores with the end port set over an AppInbox wired with the API's defaults
 * (`defaults-config.json`): its retry and conflict schedule, its lane, its wait and its retention, and a completion channel of
 * the run's own on the instance's notification port. Under `direct`, the stores as they are.
 */
export function toRoomSendReceiptEndStores(
    stores: ALReceiptRecordStores,
    input: RoomSendReceiptEndInput
): RoomSendReceiptEndStores {
    if (input.receiptEnd === 'direct') {
        return { stores, subscriptionReady: Promise.resolve() };
    }
    const { appInbox } = apiV1Defaults;
    const resilience = createApiV1MiddlewareResilience(input.queueResilience, appInbox.retry);
    const runtime = createALReceiptEndAppInboxRuntime({
        sql: input.sql,
        engine: input.queueEngine,
        serviceId: input.publisherId,
        endingNowMs: Date.now,
        appInboxResilience: resilience.inbox,
        appOutboxResilience: resilience.appOutbox,
        newLaneConcurrency: appInbox.newLaneConcurrency,
        newLaneHeldRows: appInbox.newLaneHeldRows,
        finishedRetentionMs: appInbox.finishedRetentionMs,
        // No committed resource names the wait's ceiling: the API decodes the shared one, as here.
        options: toApiAppInboxServiceOptions({
            ...appInbox,
            completionWait: { ...appInbox.completionWait, maxElapsedMs: API_MUTATION_COMPLETION_WAIT_MAX_ELAPSED_MS }
        }),
        completionNotices: {
            transport: createPostgresAppInboxCompletionNoticeTransport(input.notification),
            channel: `${API_V1_APP_INBOX_COMPLETION_CHANNEL}-${input.runId}`,
            publisherId: input.publisherId
        }
    });
    return { stores: runtime.withEndPort(stores), subscriptionReady: runtime.subscriptionReady };
}
