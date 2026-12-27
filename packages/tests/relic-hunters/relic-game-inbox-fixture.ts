import { Temporal } from '@js-temporal/polyfill';
import { createHash } from 'node:crypto';

import { RelicGameInboxService } from '@relic-hunters/server/relic-game-inbox-service.ts';
import { RallarServerAppInbox } from '@shared-server/mod.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { createAppInboxRetryFinalizer } from '@shared-server/rallar-system/app-inbox/app-inbox-retry-finalization.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../shared-server/rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { createGameFixture } from './relic-game-database-fixture.ts';

interface RelicInboxFixtureOptions {
    readonly gameId?: string;
    readonly timing?: RallarTimingSink;
    readonly wsOutboundAdmissionNamespace?: string;
}

export async function createInboxFixture(options: RelicInboxFixtureOptions = {}) {
    return createRelicGameInboxFixture(
        await createGameFixture(options.gameId, { wsOutboundAdmissionNamespace: options.wsOutboundAdmissionNamespace }),
        options
    );
}

export function createRelicGameInboxFixture(
    fixture: Awaited<ReturnType<typeof createGameFixture>>,
    options: RelicInboxFixtureOptions
) {
    const resources = createPSqlResourceInboxRepository(fixture.storage.sql, () => new Date(fixture.nowEpochMs));
    const queue = new PSqlQueueBox(resources, () => Temporal.Instant.fromEpochMilliseconds(fixture.nowEpochMs));
    const reader = new InboxQueueReader(queue, {
        newLaneConcurrency: 1,
        nowEpochMs: () => fixture.nowEpochMs,
        onRetryExhausted: createAppInboxRetryFinalizer({
            database: fixture.storage.sql,
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS
        })
    });
    const results = new ResourceInboxResultsRepository(fixture.storage.sql);
    const appInbox = new RallarServerAppInbox({
        inboxQueueReader: reader,
        resourceInboxRepository: resources.entries,
        resourceInboxResultsRepository: results,
        database: fixture.storage.sql,
        wakeOwningQueue: () => undefined
    }, {
        serviceId: 'relic-inbox-test',
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        timing: options.timing,
        options: { nowEpochMs: () => fixture.nowEpochMs }
    });
    const dependencies = {
        appInbox,
        service: fixture.service
    };
    const inbox = new RelicGameInboxService(dependencies, {
        serviceId: 'relic-inbox-test',
        serverPeerId: 'default-qbox-server',
        nowEpochMs: () => fixture.nowEpochMs,
        timing: options.timing
    });
    appInbox.start();
    return Object.assign(fixture, { appInbox, inbox, reader, results, resources });
}

/** The persisted row key of the owner's request: the match is the context, and the request id is bound to its hunter. */
export function toRelicInboxTestKey(fixture: Awaited<ReturnType<typeof createInboxFixture>>, requestId = fixture.command.requestId) {
    const ownRequest = JSON.stringify({ principalId: fixture.owner.clientId, requestId });
    return {
        topicId: 'app:relic-hunters:mutate',
        contextId: fixture.ref.groupId,
        resourceId: createHash('sha256').update(ownRequest).digest('hex')
    };
}
