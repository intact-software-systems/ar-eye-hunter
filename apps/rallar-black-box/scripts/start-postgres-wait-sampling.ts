import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';

export interface PostgresWaitSampler {
    stop(): Promise<void>;
}

// For the disposable fleet database only. One read-only connection independent of all API pools.
export async function startPostgresWaitSampling(storage: string): Promise<PostgresWaitSampler> {
    const url = process.env.DATABASE_URL;
    if (!url) {
        throw new Error('PostgreSQL wait sampling requires DATABASE_URL');
    }
    const path = join(storage, 'postgres-waits.jsonl');
    await writeFile(path, '', { flag: 'wx', mode: 0o600 });
    const sql = postgres(url, { max: 1, connect_timeout: 5, connection: { statement_timeout: 3000 } });
    let stopped = false;
    async function sample(): Promise<void> {
        try {
            while (!stopped) {
                const [snapshot] = await sql`
                    select floor(extract(epoch from statement_timestamp()) * 1000)::float8 as "atEpochMs",
                           coalesce(json_agg(json_build_object(
                               'pid', pid,
                               'state', state,
                               'waitType', wait_event_type,
                               'waitEvent', wait_event,
                               'transactionAgeMs', extract(epoch from (statement_timestamp() - xact_start)) * 1000
                           )), '[]'::json) as sessions
                    from pg_stat_activity
                    where datname = current_database()
                      and backend_type = 'client backend'
                      and pid <> pg_backend_pid()
                      and state in ('active', 'idle in transaction', 'idle in transaction (aborted)')
                `;
                await appendFile(path, JSON.stringify(snapshot) + '\n');
                await delay(100);
            }
        }
        finally {
            await sql.end();
        }
    }
    // Observe failures immediately, then propagate them at the harness cleanup boundary.
    const running = Promise.allSettled([sample()]);
    return {
        async stop() {
            stopped = true;
            const [result] = await running;
            if (result.status === 'rejected') {
                throw result.reason;
            }
        }
    };
}
