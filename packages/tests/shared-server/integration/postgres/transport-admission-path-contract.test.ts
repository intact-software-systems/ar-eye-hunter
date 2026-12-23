import { expect, it } from 'vitest';

import { createPSqlALReceiptRecordStores } from '@shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts';
import {
    createPSqlALInboundRuntimeStores,
    createPSqlALOutboundRuntimeStores,
    toServerWsQBoxALRuntimeStoreId,
    type CreatePSqlALRuntimeStoresInput
} from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';

import {
    describeTransportAdmissionPathContract,
    type TransportAdmissionPathContract
} from '../../../shared/alm/transport-admission-path/transport-admission-path-contract.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import {
    deletePostgresRunRows,
    NO_POSTGRES_RUN_ROWS,
    readPostgresRunRowCounts
} from './test-support/delete-postgres-run-rows.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

/** Reads the namespace a store's production construction gives its backend, for a WS server named after the run. */
type ReadStoreNamespace = (input: CreatePSqlALRuntimeStoresInput) => string;

const readInboundNamespace: ReadStoreNamespace = (input) => createPSqlALInboundRuntimeStores(input).admissionStore.namespace;
const readOutboundNamespace: ReadStoreNamespace = (input) =>
    createPSqlALOutboundRuntimeStores({ ...input, decodePrepared: decodeALOutboundTransportMessage }).admissionStore
        .namespace;
const readReceiptRecordNamespace: ReadStoreNamespace = (input) => createPSqlALReceiptRecordStores(input).namespace;

/**
 * Each store on the path as its construction builds it: the namespace comes from the store's own factory, and the
 * subject's two backends, each on its own client, are the `PSqlAdmissionWorkBackend` that factory builds for it.
 */
async function withPostgresSubject(
    readNamespace: ReadStoreNamespace,
    run: (subject: TransportAdmissionPathContract.Subject) => Promise<void>
): Promise<void> {
    const runId = crypto.randomUUID();
    const clients: PostgresSql[] = [];
    try {
        clients.push(await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 10));
        clients.push(await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 10));
        const namespace = readNamespace({
            repository: new PSqlRuntimeStateRepository(clients[0]!),
            namespace: toServerWsQBoxALRuntimeStoreId(`contract-${runId}`),
            nowMs: Date.now,
            orderingTrackTtlMs: 60_000,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        try {
            const [first, second] = clients.map((sql) => new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now }));
            await run({ namespace, first: first!, second: second!, expireAtMs: Date.now() + 60_000 });
        }
        finally {
            await deletePostgresRunRows(clients[0]!, runId);
        }
        expect(await readPostgresRunRowCounts(clients[0]!, runId)).toEqual(NO_POSTGRES_RUN_ROWS);
    }
    finally {
        await Promise.all(clients.map(async (client) => await client.end()));
    }
}

describeTransportAdmissionPathContract({
    backendName: 'PostgreSQL',
    test: postgresIt,
    withSubject: {
        'alm-inbound-admission': (run) => withPostgresSubject(readInboundNamespace, run),
        'alm-outbound-admission': (run) => withPostgresSubject(readOutboundNamespace, run),
        'alm-receipt-record': (run) => withPostgresSubject(readReceiptRecordNamespace, run)
    }
});
