import { Temporal } from '@js-temporal/polyfill';
import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import type { AppCrdtInboxService } from '@shared-server/rallar-system/crdt/inbox/app-crdt-inbox-service.ts';
import { decodeCrdtMutationResult } from '@shared-server/rallar-system/crdt/mutation/decode-crdt-mutation-result.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../../../../packages/tests/shared-server/rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { createApiCrdtInboxService } from '../../../src/crdt/create-api-crdt-inbox-service.ts';
import type { PGliteSql } from '../../../src/db/pglite-sql-adapter.ts';
import { createApiV1TestQueueResilience } from '../../api-v1-test-queue-resilience.ts';
import { redeliverPGliteQueueRetries, waitForPGliteQueueRow } from '../../db/pglite-app-inbox-test-runtime.ts';
import { withPGliteSql } from '../../db/pglite-auth-test-harness.ts';
import {
    authorizeTestCrdtCommand,
    queueNow,
    update,
    withCompetingWrite
} from '../crdt-api-test-fixtures.ts';

interface RetryMutationCountsRow {
    readonly updates: string;
    readonly owner_updates: string;
    readonly owner_outbox: string;
}

interface ResourceInboxResultPayloadRow {
    readonly ris_resource: string;
}

interface RetryMutationScenario {
    readonly service: AppCrdtInboxService;
    readonly inboxQueueReader: InboxQueueReader;
    readonly documentAuthorityReadCount: () => number;
}

test(
    'real SQL CAS conflict retries from revoked room membership and commits only its refusal',
    verifyRealSqlCasConflictRetry
);

async function verifyRealSqlCasConflictRetry(): Promise<void> {
    await withPGliteSql(async (sql) => {
        const now = await queueNow(sql);
        const scenario = createRetryMutationScenario(sql, now);
        await enqueueOwnerUpdate(scenario.service, now);
        await waitForPGliteQueueRow(sql, 'APP_INBOX', 'NEW');
        await scenario.inboxQueueReader.dequeueInbox(
            InboxQueueReader.INBOX_DEQUEUE_TYPES,
            createApiV1TestQueueResilience()
        );
        await redeliverPGliteQueueRetries(sql, 'APP_INBOX', () =>
            scenario.inboxQueueReader.dequeueInbox(
                InboxQueueReader.INBOX_DEQUEUE_TYPES,
                createApiV1TestQueueResilience()
            ));
        await assertRetryMutationOutcome(sql, scenario.documentAuthorityReadCount());
    });
}

function createRetryMutationScenario(sql: PGliteSql, now: number): RetryMutationScenario {
    let membershipAllowed = true;
    let documentAuthorityReads = 0;
    const database = withCompetingWrite(sql, now, () => {
        membershipAllowed = false;
    });
    const resourceInbox = createPSqlResourceInboxRepository(sql, () => new Date(now));
    const inboxQueueReader = new InboxQueueReader(new PSqlQueueBox(resourceInbox, Temporal.Now.instant), {
        newLaneConcurrency: 1
    });
    return {
        service: createApiCrdtInboxService({
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            inboxQueueReader,
            resourceInboxRepository: resourceInbox.entries,
            resourceInboxResultsRepository: new ResourceInboxResultsRepository(sql),
            database,
            serviceId: 'server-1',
            timing: undefined,
            options: { nowEpochMs: () => now },
            wakeQueueEngine: () => undefined,
            currentAuthority: {
                readSession: (sessionId: string) =>
                    Promise.resolve({
                        clientId: 'client-1',
                        username: 'principal-1',
                        sessionId,
                        expiresAtEpochMs: now + 60_000
                    }),
                adminClientIds: ['admin'],
                authorizeDocument: (command) => {
                    documentAuthorityReads += 1;
                    return membershipAllowed
                        ? authorizeTestCrdtCommand(command)
                        : Promise.resolve({ allowed: false, code: 'authorization-scope-denied', publicationAuthority: null });
                }
            },
            policies: [{ documentType: 'checklist', rollout: 'production' }]
        }),
        inboxQueueReader,
        documentAuthorityReadCount: () => documentAuthorityReads
    };
}

async function enqueueOwnerUpdate(
    service: AppCrdtInboxService,
    now: number
): Promise<void> {
    await service.createAndEnqueueAppend({
        update: update('owner-update', now - 1_000),
        deliveryId: 'owner-delivery',
        traceId: 'trace-crdt-mutation-retry',
        actor: {
            actorId: 'client-1',
            principalId: 'principal-1',
            sessionId: 'session-1',
            serverId: 'server-1'
        },
        responseAudience: {
            kind: 'room',
            senderSessionId: 'session-1',
            topicId: 'room.crdt',
            contextId: 'group-1'
        },
        capturedAtEpochMs: now,
        expireAtEpochMs: now + 60_000
    });
}

async function assertRetryMutationOutcome(
    sql: PGliteSql,
    documentAuthorityReads: number
): Promise<void> {
    const [counts] = await sql<RetryMutationCountsRow[]>`
      select
          (select count(*) from crdt_updates)::text as updates,
          (select count(*) from crdt_updates where update_id = 'owner-update')::text
              as owner_updates,
          (select string_agg(ri_resource_id, ',') from resource_inbox
           where ri_type_id = 'WS_OUTBOX'
             and ri_resource_id in ('crdt:owner-delivery:reply', 'crdt:owner-update:fanout'))
              as owner_outbox
  `;
    assert.deepEqual(counts, { updates: '1', owner_updates: '0', owner_outbox: 'crdt:owner-delivery:reply' });
    assert.equal(documentAuthorityReads, 2);
    const [completion] = await sql<ResourceInboxResultPayloadRow[]>`
      select ris_resource from resource_inbox_results
      where ris_topic_id = 'app-inbox.crdt-state'
        and ris_resource_id = 'owner-delivery'
  `;
    assert.ok(completion);
    const result = decodeCrdtMutationResult(JSON.parse(completion.ris_resource));
    assert.equal(result.code, 'authorization-scope-denied');
}
