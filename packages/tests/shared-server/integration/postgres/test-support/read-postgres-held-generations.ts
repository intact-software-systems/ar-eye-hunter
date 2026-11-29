import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createWsConnectionHolderRecordReader } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record-reader.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';

/** The socket generations one holder's live records name, in storage-key order, as a survivor would page them. */
export async function readPostgresHeldGenerations(sql: PSqlSql, holderId: string): Promise<readonly string[]> {
    const page = await createWsConnectionHolderRecordReader({ repository: new PSqlRuntimeStateRepository(sql), nowMs: Date.now })
        .readHolderPage({ holderId, afterKey: null, limit: 100 });
    return page.records.map((entry) => entry.record.connection.generationId);
}
