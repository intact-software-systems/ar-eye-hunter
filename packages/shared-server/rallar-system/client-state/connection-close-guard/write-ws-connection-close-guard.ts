import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import type { RuntimeStateConditionalWrite } from '../../../runtime-state/compute-runtime-state-conditional-write.ts';
import { requireConditionalWrite } from '../../../runtime-state/optimistic-runtime-state-write.ts';
import { writeRuntimeStateConditional } from '../../../runtime-state/postgres/write-runtime-state-conditional.ts';

/**
 * A disconnect's conditional write of its session's close guard, inside the disconnect's own transaction. A guard that
 * another connect or close wrote since the read is a conflict, which rolls the attempt back for a fresh read.
 */
export async function writeWsConnectionCloseGuard(
    transaction: PSqlSql,
    write: RuntimeStateConditionalWrite
): Promise<void> {
    requireConditionalWrite(await writeRuntimeStateConditional(transaction, write));
}
