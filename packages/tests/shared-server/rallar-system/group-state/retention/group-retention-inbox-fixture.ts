import { Temporal } from '@js-temporal/polyfill';

import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { createAppInboxRetryFinalizer } from '@shared-server/rallar-system/app-inbox/app-inbox-retry-finalization.ts';
import { GroupStateInboxService } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-service.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import type { RetentionDatabaseFixture } from './group-retention-database-fixture.ts';

export interface RetentionInboxFixture {
    readonly inbox: GroupStateInboxService;
    readonly reader: InboxQueueReader;
    readonly results: ResourceInboxResultsRepository;
    readonly queue: PSqlQueueBox;
}

export function createRetentionInbox(fixture: RetentionDatabaseFixture, retention = fixture.retention, timing?: RallarTimingSink): RetentionInboxFixture {
    const resources = createPSqlResourceInboxRepository(fixture.storage.sql, () => new Date(fixture.nowEpochMs));
    const queue = new PSqlQueueBox(resources, () => Temporal.Instant.fromEpochMilliseconds(fixture.nowEpochMs));
    const reader = new InboxQueueReader(queue, {
        newLaneConcurrency: 1,
        nowEpochMs: () => fixture.nowEpochMs,
        onRetryExhausted: createAppInboxRetryFinalizer({ database: fixture.storage.sql, finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS })
    });
    const results = new ResourceInboxResultsRepository(fixture.storage.sql);
    const inbox = new GroupStateInboxService({
        inboxQueueReader: reader,
        resourceInboxRepository: resources.entries,
        resourceInboxResultsRepository: results,
        database: fixture.storage.sql,
        groupStateService: { ...fixture.mutations, retention },
        resultReader: fixture.repository
    }, {
        serviceId: 'retention-inbox-test',
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        timing,
        options: { nowEpochMs: () => fixture.nowEpochMs }
    });
    return { inbox, reader, results, queue };
}
