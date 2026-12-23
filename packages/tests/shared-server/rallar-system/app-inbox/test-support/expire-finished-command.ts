import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';

/**
 * Ends the retention of one finished command, as `finishedRetentionMs` after its completion does, and leaves its rows
 * for the sweep: its inbox row, its stored result and its idempotency record are expired and still in their tables.
 */
export async function expireFinishedCommand(sql: PSqlSql, requestId: string): Promise<void> {
    const pattern = `%${requestId}%`;
    await sql`update resource_inbox set expire_ts = (now() at time zone 'UTC') - interval '1 second'
              where ri_type_id = 'APP_INBOX' and ri_resource_id like ${pattern}`;
    await sql`update resource_inbox_results set expire_ts = (now() at time zone 'UTC') - interval '1 second'
              where ris_resource_id like ${pattern}`;
    await sql`update runtime_state_store set expire_at_ts = now() - interval '1 second'
              where store_namespace = 'client-state:idempotent' and store_key like ${pattern}`;
}
