import { describe, expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import { toAuthorisedWsClientConnection } from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import { CLIENT_STATE_SESSIONS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import { WS_SESSION_CLOSE_HIGH_WATER_NAMESPACE } from '@shared-server/rallar-system/websocket/ws-session-generation-computation.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { createWorkerHold, type WorkerHold } from '../../../shared/alm/create-worker-hold.ts';
import { putAuthorisedWsTestTicket } from '../../rallar-system/client-state/authorised-ws-test-ticket.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresClient,
    requirePostgresDatabaseUrl,
    withPostgresClients
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import {
    deletePostgresRunRows,
    NO_POSTGRES_RUN_ROWS,
    readPostgresRunRowCounts
} from './test-support/delete-postgres-run-rows.ts';
import {
    createPostgresAppInboxWorkerRuntime,
    createPostgresAppInboxWorkerTrace,
    type PostgresAppInboxWorkerRuntime,
    type PostgresAppInboxWorkerTrace
} from './test-support/postgres-app-inbox-worker-runtime.ts';
import { awaitHoldArrival } from './test-support/race-past-held-commit.ts';
import { readPostgresHeldGenerations } from './test-support/read-postgres-held-generations.ts';
import { toPostgresRunAuthSession } from './test-support/to-postgres-run-auth-session.ts';
import { waitForPostgresRunRowStatus } from './test-support/wait-for-postgres-run-row-status.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

interface ConnectPastCloseRun {
    readonly setupSql: PSqlSql;
    /** Carried by the scope, session, tickets and holder id, so the run's rows can be found and removed. */
    readonly runId: string;
    readonly scope: StateScope;
    readonly authSession: IssuedAuthSession;
    /** Holds its first mutation transaction once armed: after the connect's read, before its commit. */
    readonly connecting: PostgresAppInboxWorkerRuntime;
    readonly connectingTrace: PostgresAppInboxWorkerTrace;
    readonly hold: WorkerHold;
    /** Another server's worker, which runs the socket's close while the connect is held. */
    readonly closing: PostgresAppInboxWorkerRuntime;
}

describe('Postgres authorised WebSocket connect and close interleaving', () => {
    postgresIt(
        'rolls back a connect whose close commits between its read and its commit, answers it inactive, and leaves no row under the dead generation',
        async () => {
            await withConnectPastCloseRun(async (run) => {
                expect(await connectPastClose(run, `${run.runId}-dead`)).toBe('inactive');

                expect(await readActiveSessionGenerations(run)).toEqual([]);
                expect(await readPostgresHeldGenerations(run.setupSql, run.runId)).toEqual([]);
            });
        },
        60_000
    );

    postgresIt(
        'rolls back a reconnect whose close commits between its read and its commit, and leaves the earlier generation active',
        async () => {
            await withConnectPastCloseRun(async (run) => {
                const earlierGenerationId = `${run.runId}-earlier`;
                await connectEarlierGeneration(run, earlierGenerationId);

                expect(await connectPastClose(run, `${run.runId}-dead`)).toBe('inactive');

                expect(await readActiveSessionGenerations(run)).toEqual([earlierGenerationId]);
                expect(await readPostgresHeldGenerations(run.setupSql, run.runId)).toEqual([earlierGenerationId]);
            });
        },
        60_000
    );
});

async function withConnectPastCloseRun(test: (run: ConnectPastCloseRun) => Promise<void>): Promise<void> {
    await withPostgresClients({
        namespace: null,
        clientCount: 3,
        createClient: async () => await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 4)
    }, async (clients) => {
        const setupSql = requirePostgresClient(clients, 0);
        const runId = crypto.randomUUID();
        const hold = createWorkerHold();
        const connectingTrace = createPostgresAppInboxWorkerTrace();
        try {
            const run: ConnectPastCloseRun = {
                setupSql,
                runId,
                scope: { applicationId: 'connect-past-close-test', workspaceId: runId },
                authSession: toPostgresRunAuthSession('bob', runId, Date.now()),
                connecting: createWorkerRuntime({
                    sql: requirePostgresClient(clients, 1),
                    serviceId: 'connect-past-close-connect',
                    hold,
                    trace: connectingTrace
                }),
                connectingTrace,
                hold,
                closing: createWorkerRuntime({
                    sql: requirePostgresClient(clients, 2),
                    serviceId: 'connect-past-close-close',
                    hold: null,
                    trace: createPostgresAppInboxWorkerTrace()
                })
            };
            await run.connecting.authSessions.putSession(run.authSession);
            await test(run);
        }
        finally {
            hold.release();
            await deletePostgresRunRows(setupSql, runId);
        }
        expect(await readPostgresRunRowCounts(setupSql, runId)).toEqual(NO_POSTGRES_RUN_ROWS);
    });
}

interface CreateWorkerRuntimeInput {
    readonly sql: PSqlSql;
    readonly serviceId: string;
    readonly hold: WorkerHold | null;
    readonly trace: PostgresAppInboxWorkerTrace;
}

function createWorkerRuntime(input: CreateWorkerRuntimeInput): PostgresAppInboxWorkerRuntime {
    const hold = input.hold;
    return createPostgresAppInboxWorkerRuntime({
        sql: input.sql,
        serviceId: input.serviceId,
        newLaneHeldRows: undefined,
        atEpochMs: Date.now(),
        beforeMutationTransaction: hold === null ? undefined : () => hold.arrive(),
        trace: input.trace
    });
}

/** The session's earlier socket generation, connected and committed by the closing server's worker. */
async function connectEarlierGeneration(run: ConnectPastCloseRun, generationId: string): Promise<void> {
    const connection = toConnection(run, generationId, Date.now() - 500);
    const status = await run.closing.runUntilCompletion(async () => await writeConnect(run.closing, run, connection));
    expect(status).toBe('ok');
}

/** The connect reads, its socket's close commits on the other worker, then the connect's transaction runs. */
async function connectPastClose(run: ConnectPastCloseRun, generationId: string): Promise<string | undefined> {
    const connection = toConnection(run, generationId, Date.now());
    run.connecting.armBarrier();
    const connected = run.connecting.runUntilCompletion(async () => await writeConnect(run.connecting, run, connection));
    await awaitHoldArrival(run.hold, connected);
    await run.closing.client.enqueueAuthorisedWsClientDisconnect({
        connection,
        disconnectedAtEpochMs: Date.now(),
        reason: 'socket-closed'
    });
    await run.closing.dequeueUntilSettled(waitForPostgresRunRowStatus({
        sql: run.setupSql,
        namespace: WS_SESSION_CLOSE_HIGH_WATER_NAMESPACE,
        runId: run.runId,
        status: 'closed'
    }));
    run.hold.release();
    const status = await connected;
    expect(run.connectingTrace.attempts.filter((attempt) => attempt.classification === 'retryable')).toHaveLength(1);
    return status;
}

function toConnection(
    run: ConnectPastCloseRun,
    generationId: string,
    connectedAtEpochMs: number
): ClientAuthorisedWsSessionConnectAppInboxPayload {
    return toAuthorisedWsClientConnection({
        authSession: run.authSession,
        generationId,
        input: { ...run.scope, clientInstanceId: 'browser', connectedAtEpochMs }
    });
}

async function writeConnect(
    runtime: PostgresAppInboxWorkerRuntime,
    run: ConnectPastCloseRun,
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload
): Promise<string | undefined> {
    const result = await runtime.client.writeAuthorisedWsClientConnect({
        authSession: run.authSession,
        generationId: connection.generationId,
        ticketDigest: await putAuthorisedWsTestTicket(runtime.authSessions, run.authSession, connection.generationId),
        holderId: run.runId,
        traceId: 'trace-authorised-ws-connect-past-close',
        input: { ...run.scope, clientInstanceId: connection.clientInstanceId, connectedAtEpochMs: connection.generationStartedAtEpochMs }
    });
    return result.right?.status;
}

async function readActiveSessionGenerations(run: ConnectPastCloseRun): Promise<readonly string[]> {
    const rows = await run.setupSql<Array<{ generation_id: string; }>>`
        select store_value::jsonb ->> 'generationId' as generation_id
        from runtime_state_store
        where store_namespace = ${CLIENT_STATE_SESSIONS_NAMESPACE}
          and store_key like ${`%${run.runId}%`}
          and store_value::jsonb ->> 'status' = 'active'
    `;
    return rows.map((row) => row.generation_id);
}
