import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import {
    createWsConnectionHolderRecordReader,
    type WsConnectionHolderPage
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record-reader.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';

const HELD_GENERATIONS_PAGE_LIMIT = 100;

/** Every socket generation one holder's live records name, in storage-key order, paged as a survivor pages them. */
export async function readPostgresHeldGenerations(sql: PSqlSql, holderId: string): Promise<readonly string[]> {
    const records = createWsConnectionHolderRecordReader({ repository: new PSqlRuntimeStateRepository(sql), nowMs: Date.now });
    const generationIds: string[] = [];
    let afterKey: string | null = null;
    do {
        const page: WsConnectionHolderPage = await records.readHolderPage({ holderId, afterKey, limit: HELD_GENERATIONS_PAGE_LIMIT });
        generationIds.push(...page.records.map((entry) => entry.record.connection.generationId));
        afterKey = page.nextAfterKey;
    }
    while (afterKey !== null);
    return generationIds;
}
