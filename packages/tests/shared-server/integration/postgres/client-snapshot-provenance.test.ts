import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import {
    toDomain,
    type ResourceInboxRow
} from '@shared-server/queuebox/postgres/resource-inbox-row-codec.ts';
import {
    WS_OUTBOX_PROVENANCE_NAMESPACE,
    WsOutboxProvenanceReader
} from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import { putAuthorisedWsTestTicket } from '../../rallar-system/client-state/authorised-ws-test-ticket.ts';
import { TEST_WS_CONNECTION_HOLDER_ID } from '../../rallar-system/client-state/connection-holder/test-support/test-ws-connection-holder.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresClient,
    requirePostgresDatabaseUrl,
    withPostgresClients
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import {
    createPostgresAppInboxWorkerRuntime,
    createPostgresAppInboxWorkerTrace
} from './test-support/postgres-app-inbox-worker-runtime.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

describe('Postgres client snapshot provenance transaction', () => {
    postgresIt.each(['commit', 'rollback'] as const)('keeps uncommitted row and proof private until %s', async (outcome) => {
        const sessionId = `proof-${crypto.randomUUID()}`;
        await withPostgresClients({
            namespace: null,
            clientCount: 2,
            createClient: async () => await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl())
        }, async (clients) => {
            const sql = requirePostgresClient(clients, 0);
            const observer = requirePostgresClient(clients, 1);
            const principalId = `principal-${crypto.randomUUID()}`;
            const scope = { applicationId: 'snapshot-provenance-test', workspaceId: sessionId };
            const now = Date.now();
            const authSession = {
                clientId: principalId,
                username: principalId,
                sessionId,
                accessToken: 'test-only',
                issuedAtEpochMs: now - 1_000,
                expiresAtEpochMs: now + 60_000
            };
            const begin = sql.begin.bind(sql);
            let observedUncommitted = false;
            const spy = vi.spyOn(sql, 'begin').mockImplementation(async (write) =>
                await begin(async (transaction) => {
                    const result = await write(transaction);
                    const proofs = await transaction<{ store_key: string; }[]>`
                select store_key from runtime_state_store where store_namespace = ${WS_OUTBOX_PROVENANCE_NAMESPACE}
                and store_value::jsonb->'target'->>'peerId' = ${sessionId}
            `;
                    if (proofs.length > 0 && !observedUncommitted) {
                        observedUncommitted = true;
                        expect(
                            await observer`select store_key from runtime_state_store where store_namespace = ${WS_OUTBOX_PROVENANCE_NAMESPACE} and store_key = ${
                                proofs[0]!.store_key
                            }`
                        ).toEqual([]);
                        expect(
                            await observer`select ri_row_id from resource_inbox where ri_type_id = ${EnqueuedType.WS_OUTBOX} and ri_resource::jsonb->'targets'->>'toPeerId' = ${sessionId}`
                        ).toEqual([]);
                        if (outcome === 'rollback') {
                            throw new NonRetryableException('Injected mutation rollback');
                        }
                    }
                    return result;
                })
            );
            try {
                const runtime = createPostgresAppInboxWorkerRuntime({
                    sql,
                    serviceId: 'proof-server',
                    newLaneHeldRows: undefined,
                    atEpochMs: now,
                    trace: createPostgresAppInboxWorkerTrace()
                });
                await runtime.authSessions.putSession(authSession);
                const presentedTicket = await putAuthorisedWsTestTicket(runtime.authSessions, { session: authSession, generationVersion: 1 });
                const result = await runtime.runUntilCompletion(() =>
                    runtime.client.writeAuthorisedWsClientConnect({
                        authSession,
                        generationId: 'proof-generation',
                        ...presentedTicket,
                        holderId: TEST_WS_CONNECTION_HOLDER_ID,
                        traceId: 'trace-client-snapshot-provenance',
                        input: { ...scope, clientInstanceId: 'browser', connectedAtEpochMs: now, expiresAtEpochMs: now + 60_000 }
                    })
                );
                expect(observedUncommitted).toBe(true);
                const finalizedRows = await observer<ResourceInboxRow[]>`select * from resource_inbox where ri_type_id = ${EnqueuedType.APP_INBOX}
                and ri_resource like ${`%${sessionId}%`}`;
                expect(finalizedRows).toHaveLength(1);
                const finalized = toDomain(finalizedRows[0]!);
                expect(finalized.status).toBe(outcome === 'commit' ? EntityStatus.COMPLETED : EntityStatus.NON_RETRYABLE);
                expect(finalized.dequeueAudit.endTs?.epochNanoseconds).toBeGreaterThanOrEqual(finalized.dequeueAudit.startTs!.epochNanoseconds);
                const rows = await observer<
                    ResourceInboxRow[]
                >`select * from resource_inbox where ri_type_id = ${EnqueuedType.WS_OUTBOX} and ri_resource::jsonb->'targets'->>'toPeerId' = ${sessionId}`;
                const proofs = await observer<
                    { store_key: string; }[]
                >`select store_key from runtime_state_store where store_namespace = ${WS_OUTBOX_PROVENANCE_NAMESPACE} and store_value::jsonb->'target'->>'peerId' = ${sessionId}`;
                if (outcome === 'rollback') {
                    expect(result.left).toBeDefined();
                    expect(rows).toEqual([]);
                    expect(proofs).toEqual([]);
                    expect(await runtime.client.clientStateService.readSnapshot({ ...scope, principalId })).toBeUndefined();
                    return;
                }
                expect(result.right).toBeDefined();
                expect(rows).toHaveLength(1);
                expect(proofs).toHaveLength(1);
                const entry = toDomain(rows[0]!);
                const reader = new WsOutboxProvenanceReader({
                    repository: new PSqlRuntimeStateRepository(observer),
                    nowMs: Date.now,
                    readPrincipalSessionIds: async () => []
                });
                expect(await reader.readProducerProvenance(decodePersistedALMessage(entry.resource), entry)).toEqual({
                    admittedAudience: [sessionId],
                    recipientScope: scope,
                    admittedConnections: { [sessionId]: { generationId: 'proof-generation', generationVersion: 1 } }
                });
            }
            finally {
                spy.mockRestore();
            }
        });
    }, 60_000);
});
