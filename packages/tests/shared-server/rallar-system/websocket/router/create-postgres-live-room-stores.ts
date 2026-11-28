import { createPSqlALReceiptRecordStores } from '@shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts';
import {
    createDefaultPSqlALInboundRuntimeStores,
    createDefaultPSqlALOutboundRuntimeStores
} from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';

import type { ReceiptCluster } from '../../../integration/postgres/test-support/create-receipt-cluster.ts';
import { recordPostgresStatements, type PostgresStatementLog } from '../../../integration/postgres/test-support/record-postgres-statements.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type TerminablePostgresSql
} from '../../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import type { LiveRoomInstanceStores } from './live-room-cluster-fixture.ts';

/**
 * One instance's PostgreSQL stores over the run's store id, on a client of its own, as one api-v1 process holds its
 * own pool. With a `recordLog`, the receipt record's stores sit on a second client whose every statement is recorded
 * there. The run's cleanup ends the clients and deletes the rows.
 */
export async function createPostgresLiveRoomStores(
    run: ReceiptCluster,
    recordLog: PostgresStatementLog | undefined
): Promise<LiveRoomInstanceStores> {
    const client = await openRunClient(run);
    const repository = new PSqlRuntimeStateRepository(client);
    const recordSql = recordLog === undefined ? client : recordPostgresStatements(await openRunClient(run), recordLog, null);
    return {
        inboundStores: createDefaultPSqlALInboundRuntimeStores({ repository, namespace: run.storeId }),
        receiptRecordStores: createPSqlALReceiptRecordStores({
            repository: new PSqlRuntimeStateRepository(recordSql),
            namespace: run.storeId,
            nowMs: Date.now
        }),
        outboundStores: createDefaultPSqlALOutboundRuntimeStores({
            repository,
            namespace: run.storeId,
            decodePrepared: decodeWsQueueBoxServerPreparedMessage
        }),
        volatileStores: undefined
    };
}

async function openRunClient(run: ReceiptCluster): Promise<TerminablePostgresSql> {
    const client = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 10);
    run.clients.push(client);
    return client;
}
