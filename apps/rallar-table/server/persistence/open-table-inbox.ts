import { Temporal } from '@js-temporal/polyfill';
import { mkdir } from 'node:fs/promises';

import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import { registerApplicationQueueReaderTasks } from '@shared-server/rallar-system/middleware/rallar-middleware-queue-registration.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { bootstrapApiV1InMemorySchemaIfNeeded } from '../../../api-v1/src/db/in-memory-schema-bootstrap.ts';
import { createPGliteSqlClient, PGlite } from '../../../api-v1/src/db/pglite-sql-adapter.ts';

export async function openTableInbox(directory: string) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const raw = new PGlite(directory);
    try {
        await bootstrapApiV1InMemorySchemaIfNeeded(raw, { mode: 'pglite-file', schemaInitialization: 'auto' });
        return createTableInbox(raw);
    }
    catch (error) {
        await raw.close();
        throw error;
    }
}

interface TableInbox {
    readonly raw: PGlite;
    readonly database: ReturnType<typeof createPGliteSqlClient>;
    readonly engine: InboxOutboxEngine;
    readonly appInbox: RallarServerAppInbox;
}

function createTableInbox(raw: PGlite): TableInbox {
    const database = createPGliteSqlClient(raw);
    const entries = createPSqlResourceInboxRepository(database, () => new Date());
    const queue = new PSqlQueueBox(entries, Temporal.Now.instant);
    const inboxQueueReader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const engine = new InboxOutboxEngine();
    registerApplicationQueueReaderTasks({
        engine,
        inboxQueueReader,
        nowEpochMs: Date.now,
        outboxQueueReader: new OutboxQueueReader(queue, Temporal.Now.instant),
        appInboxResilience: createQueueResilience(),
        appOutboxResilience: createQueueResilience()
    });
    const appInbox = new RallarServerAppInbox({
        database,
        inboxQueueReader,
        resourceInboxRepository: entries.entries,
        resourceInboxResultsRepository: new ResourceInboxResultsRepository(database),
        wakeOwningQueue: () => engine.wakeAfterExternalWrite(InboxQueueReader.INBOX_DEQUEUE_TYPES)
    }, {
        serviceId: 'table-referee',
        finishedRetentionMs: 86400000,
        options: { waitRetryIntervalMsecs: 10, waitMaxRetryIntervalMsecs: 100 }
    });
    return { raw, database, engine, appInbox };
}

function createQueueResilience() {
    const duration = Temporal.Duration.from({ seconds: 10 });
    return ResourceInboxResilience.createDefault(new CircuitBreakerPolicy(5, duration, duration, duration));
}
