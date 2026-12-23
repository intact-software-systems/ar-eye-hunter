import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import type { PSqlSql, PSqlTransactionWrite } from '@shared-server/postgres/p-sql-sql.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';

import { createDelayedPSqlSql } from '../../../../../../apps/api-v1/scripts/perf/alm-room-send/instance/create-delayed-p-sql-sql.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { createPostgresSqlCall } from '../test-support/create-postgres-sql-call.ts';

import {
    createReceiptEndAppInbox,
    type ReceiptEndAppInbox,
    type ReceiptOutcome
} from './receipt-end-app-inbox-prototype.ts';

export const RECEIPT_END_INSTANCE_COUNT = 3;
/** The pool the record's own measurement cells give each instance. */
const POOL_SIZE = 10;
const RECEIPT_NAMESPACE = 'receipt-end-measurement:receipt:record';

/** What every instance sent to the database: `roundTrips` is statements plus BEGIN and COMMIT of each transaction. */
export interface PostgresRoundTripCounts {
    statements: number;
    transactions: number;
}

/** The rows of the three tables a receipt command touches: live rows, and inserts and updates since the database was made. */
export interface ReceiptEndRowCounts {
    readonly resourceInboxRows: number;
    readonly resourceInboxResultRows: number;
    readonly runtimeStateRows: number;
    readonly inserts: number;
    readonly updates: number;
}

export interface ReceiptEndInstance {
    readonly record: ALReceiptRecord;
    readonly appInbox: ReceiptEndAppInbox;
}

/** Three instances on one database of the repetition's own, each on a pool of its own `delayMs` away. */
export interface ReceiptEndCluster {
    readonly instances: readonly ReceiptEndInstance[];
    readonly counts: PostgresRoundTripCounts;
    /** A record on an undelayed, uncounted handle, for preparing messages outside the measured span. */
    readonly preparation: ALReceiptRecord;
    readRowCounts(): Promise<ReceiptEndRowCounts>;
    close(): Promise<void>;
}

export interface ReceiptEndClusterInput {
    readonly delayMs: number;
    readonly onAppInboxCommitted: (msgId: string, outcome: ReceiptOutcome) => void;
    readonly onBackgroundCommitted: (commandId: string) => void;
    /** Wraps one instance's undelayed handle, for a statement trace; the identity elsewhere. */
    readonly toInstanceSql: (sql: PSqlSql) => PSqlSql;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * `DATABASE_URL` names a migrated database that nothing else is connected to; each cluster clones it, so a repetition
 * starts from the same empty tables and leaves nothing for the next one.
 */
export async function createReceiptEndCluster(input: ReceiptEndClusterInput): Promise<ReceiptEndCluster> {
    const template = new URL(requirePostgresDatabaseUrl());
    const templateName = template.pathname.slice(1);
    const databaseName = `receipt_end_${crypto.randomUUID().replaceAll('-', '')}`;
    const admin = await openAdminClient(template);
    await admin.unsafe(`create database ${databaseName} template ${templateName}`);
    // api-v1 opens its pools with JIT off (`api-v1-database-lifecycle.ts`): with it on, a table that has statistics
    // puts the record's batched read above `jit_above_cost`, and each read then compiles for about 100 ms.
    const measured = Object.assign(new URL(template), { pathname: `/${databaseName}` });
    measured.searchParams.set('jit', 'off');
    const databaseUrl = measured.toString();

    const counts: PostgresRoundTripCounts = { statements: 0, transactions: 0 };
    const clients: PostgresSql[] = [];
    const instances: ReceiptEndInstance[] = [];
    for (let index = 0; index < RECEIPT_END_INSTANCE_COUNT; index += 1) {
        const client = await createRuntimeStatePostgresSql(databaseUrl, POOL_SIZE);
        clients.push(client);
        const counted = countPostgresRoundTrips(input.toInstanceSql(client), counts);
        const sql = createDelayedPSqlSql({ sql: counted, delayMs: input.delayMs, sleep });
        instances.push({
            record: createRecord(sql),
            appInbox: createReceiptEndAppInbox({
                sql,
                namespace: RECEIPT_NAMESPACE,
                nowMs: Date.now,
                onCommitted: input.onAppInboxCommitted,
                onBackgroundCommitted: input.onBackgroundCommitted
            })
        });
    }
    const preparationClient = await createRuntimeStatePostgresSql(databaseUrl, POOL_SIZE);
    clients.push(preparationClient);
    const [setting] = await preparationClient<{ jit: string; }[]>`select current_setting('jit') as jit`;
    if (setting.jit !== 'off') {
        throw new Error(`The measured connections must run with JIT off as api-v1's do, and run with it ${setting.jit}`);
    }
    return {
        instances,
        counts,
        preparation: createRecord(preparationClient),
        readRowCounts: async () => await readRowCounts(preparationClient),
        close: async () => {
            // The clone is dropped whatever fails before it, so a failed repetition leaves no database behind.
            try {
                await Promise.allSettled(instances.map(async ({ appInbox }) => await appInbox.stop()));
                await Promise.allSettled(clients.map(async (client) => await client.end()));
            }
            finally {
                await admin.unsafe(`drop database ${databaseName} with (force)`);
                await admin.end();
            }
        }
    };
}

function createRecord(sql: PSqlSql): ALReceiptRecord {
    const backend = new PSqlAdmissionWorkBackend({ sql, namespace: RECEIPT_NAMESPACE, nowMs: Date.now });
    return new ALReceiptRecord({ backend, namespace: RECEIPT_NAMESPACE, nowMs: Date.now });
}

interface AdminClient {
    unsafe(text: string): PromiseLike<object>;
    end(): Promise<void>;
}

async function openAdminClient(template: URL): Promise<AdminClient> {
    const postgres = await import('postgres');
    return postgres.default(Object.assign(new URL(template), { pathname: '/postgres' }).toString(), { max: 1 });
}

/** Counts through the transactions and savepoints the handle opens; a savepoint is one statement. */
function countPostgresRoundTrips(source: PSqlSql, counts: PostgresRoundTripCounts): PSqlSql {
    const counting = createPostgresSqlCall(source, async (strings, ...values) => {
        counts.statements += 1;
        return await source(strings, ...values);
    });
    const savepoint = (source as Partial<{ savepoint: PSqlSql['begin']; }>).savepoint;
    return Object.assign(counting, {
        begin: async <T>(write: PSqlTransactionWrite<T>): Promise<T> => {
            counts.transactions += 1;
            return await source.begin(async (inner) => await write(countPostgresRoundTrips(inner, counts)));
        },
        ...(savepoint === undefined ? {} : {
            savepoint: async <T>(write: PSqlTransactionWrite<T>): Promise<T> => {
                counts.statements += 1;
                return await savepoint.call(
                    source,
                    async (inner: PSqlSql) => await write(countPostgresRoundTrips(inner, counts))
                ) as T;
            }
        })
    });
}

interface TableCountsRow {
    readonly relname: string;
    readonly live: string;
    readonly inserts: string;
    readonly updates: string;
}

async function readRowCounts(sql: PSqlSql): Promise<ReceiptEndRowCounts> {
    const live = await sql<readonly { relname: string; live: string; }[]>`
        select 'resource_inbox' as relname, count(*)::text as live from resource_inbox
        union all select 'resource_inbox_results', count(*)::text from resource_inbox_results
        union all select 'runtime_state_store', count(*)::text from runtime_state_store`;
    // The statistics collector reports a transaction's counts shortly after its commit.
    await sql`select pg_stat_force_next_flush()`;
    await sleep(1_500);
    const written = await sql<readonly Omit<TableCountsRow, 'live'>[]>`
        select relname, n_tup_ins::text as inserts, n_tup_upd::text as updates from pg_stat_user_tables
        where relname in ('resource_inbox', 'resource_inbox_results', 'runtime_state_store')`;
    const readLive = (name: string) => Number(live.find(({ relname }) => relname === name)?.live ?? 0);
    return {
        resourceInboxRows: readLive('resource_inbox'),
        resourceInboxResultRows: readLive('resource_inbox_results'),
        runtimeStateRows: readLive('runtime_state_store'),
        inserts: written.reduce((sum, row) => sum + Number(row.inserts), 0),
        updates: written.reduce((sum, row) => sum + Number(row.updates), 0)
    };
}
