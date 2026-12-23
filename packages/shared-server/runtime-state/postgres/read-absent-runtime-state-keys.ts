import { PSqlFragment } from '../../postgres/p-sql-fragment.ts';
import type { PSqlSql } from '../../postgres/p-sql-sql.ts';

/** Those of a namespace's keys that have no row, live or expired: one primary-key probe per key. */
export async function readAbsentRuntimeStateKeys(
    sql: PSqlSql,
    namespace: string,
    keys: readonly string[]
): Promise<readonly string[]> {
    const statement = PSqlFragment.of`
      select requested.store_key
      from unnest(${keys}::text[]) as requested(store_key)
      where not exists (
              select 1
              from runtime_state_store as stored
              where stored.store_namespace = ${namespace}
                and stored.store_key = requested.store_key
            )
    `.toPlannedPerExecution();
    const rows = await sql<Readonly<{ store_key: string; }>[]>(...statement.toStatement());
    return rows.map((row) => row.store_key);
}
