import type postgres from 'postgres';

/** What the database's own statistics say it did since they were last reset. */
export interface DatabaseActivity {
    readonly transactions: number;
    /** Rows inserted, updated and deleted, of each table. */
    readonly rowsWritten: Readonly<Record<string, number>>;
}

/**
 * A backend that goes idle within a second of its last report keeps what it did since then for 10 s (PostgreSQL's
 * `PGSTAT_IDLE_INTERVAL`), so what a window reads sooner misses its last writes and has those of the time before it.
 */
export const DATABASE_ACTIVITY_SETTLE_MS = 11_000;

export async function readDatabaseActivity(sql: ReturnType<typeof postgres>): Promise<DatabaseActivity> {
    const [database] = await sql<{ transactions: string; }[]>`
        select (xact_commit + xact_rollback)::text as transactions
        from pg_stat_database where datname = current_database()
    `;
    const tables = await sql<{ name: string; rows_written: string; }[]>`
        select relname as name, (n_tup_ins + n_tup_upd + n_tup_del)::text as rows_written from pg_stat_user_tables
    `;
    return {
        transactions: Number(database!.transactions),
        rowsWritten: Object.fromEntries(tables.map((table) => [table.name, Number(table.rows_written)]))
    };
}

/** What happened between two reads; a table nothing was written to is left out. */
export function computeDatabaseActivitySince(after: DatabaseActivity, before: DatabaseActivity): DatabaseActivity {
    return {
        transactions: after.transactions - before.transactions,
        rowsWritten: Object.fromEntries(
            Object.entries(after.rowsWritten)
                .map(([name, count]): [string, number] => [name, count - (before.rowsWritten[name] ?? 0)])
                .filter(([, count]) => count > 0)
        )
    };
}
