import { readFile } from 'node:fs/promises';

import { Temporal } from '@js-temporal/polyfill';
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createPostgresTimestampWithoutTimeZoneTextType } from '@shared-server/postgres/postgres-timestamp-without-time-zone.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { createResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { requirePostgresDatabaseUrl } from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { toPSqlSql } from './test-support/postgres-sql-adapter.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

const SINGLE_VALUE_MIGRATION = new URL(
    '../../../../../apps/api-v1/prisma/migrations/20261222120000_trans_inbox_seq_single_value/migration.sql',
    import.meta.url
);

/** One server's database connection: a session of its own over the test's schema. */
interface InboxConnection {
    /** Enqueues a new inbox row over this connection and answers its row number. */
    enqueue(resourceId: string): Promise<number>;
    /** Runs a migration file's statements over this connection. */
    applyMigration(statements: string): Promise<void>;
    close(): Promise<void>;
}

interface InboxSequenceRun {
    readonly sql: PSqlSql;
    connect(): InboxConnection;
}

describe('Postgres resource inbox row numbers', () => {
    postgresIt('numbers the rows of two connections that insert in turn in insert order', async () => {
        await withInboxSequence(async ({ connect }) => {
            const [a, b] = [connect(), connect()];

            const rowNumbers = [await a.enqueue('row-1'), await b.enqueue('row-2'), await a.enqueue('row-3'), await b.enqueue('row-4')];

            expect(rowNumbers).toEqual([1000, 1001, 1002, 1003]);
        });
    });

    // Changing the cache gives the sequence a new file, and a session drops its cached block when it next sees that. So a
    // server connected before the migration needs no reconnect, and the block's other 99 numbers are never used.
    postgresIt('drops the block a connection cached before the single-value migration at its next insert', async () => {
        await withInboxSequence(async ({ sql, connect }) => {
            await sql`alter sequence trans_inbox_seq cache 100`;
            const openedBefore = connect();
            expect(await openedBefore.enqueue('row-1')).toBe(1000);

            await connect().applyMigration(await readFile(SINGLE_VALUE_MIGRATION, 'utf8'));

            const openedAfter = connect();
            const rowNumbers = [
                await openedAfter.enqueue('row-2'),
                await openedBefore.enqueue('row-3'),
                await openedAfter.enqueue('row-4')
            ];
            expect(rowNumbers).toEqual([1100, 1101, 1102]);
        });
    });
});

async function withInboxSequence(verify: (run: InboxSequenceRun) => Promise<void>): Promise<void> {
    const storage = await createResourceInboxTestStorage('resource_inbox_row_numbers');
    const connections: InboxConnection[] = [];
    try {
        const [row] = await storage.sql<{ schema: string; }[]>`select current_schema() as schema`;
        await verify({
            sql: storage.sql,
            connect: () => {
                const connection = createInboxConnection(row!.schema);
                connections.push(connection);
                return connection;
            }
        });
    }
    finally {
        await Promise.all(connections.map(async (connection) => await connection.close()));
        await storage.close();
    }
}

function createInboxConnection(schema: string): InboxConnection {
    const client = postgres(requirePostgresDatabaseUrl(), {
        max: 1,
        connection: { search_path: schema },
        types: { timestampWithoutTimeZone: createPostgresTimestampWithoutTimeZoneTextType() }
    });
    const sql = toPSqlSql(client);
    const queue = new PSqlQueueBox(createPSqlResourceInboxRepository(sql, () => new Date()), Temporal.Now.instant);
    return {
        enqueue: async (resourceId) => {
            await queue.enqueue(toInboxEntry(resourceId));
            const [row] = await sql<{ id: string; }[]>`
                select ri_row_id::text as id from resource_inbox where ri_resource_id = ${resourceId}`;
            return Number(row!.id);
        },
        applyMigration: async (statements) => {
            await client.unsafe(statements);
        },
        close: async () => await client.end()
    };
}

function toInboxEntry(resourceId: string): ResourceEntry {
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server-1',
        route: { topicId: 'app-inbox.test', resourceId, contextId: 'context-1' },
        toPeerId: 'server-1',
        typeId: 'app-inbox.test.v1',
        resource: { resourceId },
        options: { ttlMs: 60_000 }
    });
    return QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.APP_INBOX, Temporal.Now.instant());
}
