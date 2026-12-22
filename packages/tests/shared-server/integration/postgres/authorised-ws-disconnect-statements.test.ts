import { describe, expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import { toAuthorisedWsClientConnection } from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import {
    CLIENT_STATE_SESSIONS_NAMESPACE,
    CLIENT_STATE_WS_CONNECTION_CLOSE_GUARDS_NAMESPACE,
    CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE
} from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { putNumberedAuthorisedWsTestTicket } from '../../rallar-system/client-state/authorised-ws-test-ticket.ts';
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
    type PostgresAppInboxWorkerRuntime
} from './test-support/postgres-app-inbox-worker-runtime.ts';
import { readPostgresHeldGenerations } from './test-support/read-postgres-held-generations.ts';
import {
    recordPostgresStatements,
    type PostgresStatementLog,
    type RecordedPostgresStatement
} from './test-support/record-postgres-statements.ts';
import { toPostgresRunAuthSession } from './test-support/to-postgres-run-auth-session.ts';
import { waitForPostgresRunRowStatus } from './test-support/wait-for-postgres-run-row-status.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
/** What a disconnect of an active session issued before it released a holder record: its reads, and its transaction. */
const UNRECORDED_DISCONNECT_RUNTIME_STATE_READS = 6;
const UNRECORDED_DISCONNECT_TRANSACTION_STATEMENTS = 9;
const TICKET_GENERATION_VERSION = 11;

describe('Postgres authorised WebSocket disconnect statements', () => {
    postgresIt('releases the holder record with one read more and one statement more in its transaction', async () => {
        await withPostgresClients({
            namespace: null,
            clientCount: 2,
            createClient: async () => await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 4)
        }, async (clients) => {
            const setupSql = requirePostgresClient(clients, 0);
            const runId = crypto.randomUUID();
            try {
                await measureDisconnect(setupSql, requirePostgresClient(clients, 1), runId);
            }
            finally {
                await deletePostgresRunRows(setupSql, runId);
            }
            expect(await readPostgresRunRowCounts(setupSql, runId)).toEqual(NO_POSTGRES_RUN_ROWS);
        });
    }, 60_000);
});

async function measureDisconnect(setupSql: PSqlSql, sql: PSqlSql, runId: string): Promise<void> {
    const scope: StateScope = { applicationId: 'disconnect-statements-test', workspaceId: runId };
    const log: PostgresStatementLog = { statements: [], transactions: 0 };
    const runtime = createPostgresAppInboxWorkerRuntime({
        sql: recordPostgresStatements(sql, log, null),
        serviceId: 'disconnect-statements',
        newLaneHeldRows: undefined,
        atEpochMs: Date.now(),
        trace: createPostgresAppInboxWorkerTrace()
    });
    const connection = await connectMeasuredSocket(runtime, scope, runId);
    expect(await readPostgresHeldGenerations(setupSql, runId)).toEqual([connection.generationId]);
    log.statements.length = 0;

    await runtime.client.enqueueAuthorisedWsClientDisconnect({
        connection,
        generationVersion: TICKET_GENERATION_VERSION,
        disconnectedAtEpochMs: Date.now(),
        reason: 'socket-closed'
    });
    await runtime.dequeueUntilSettled(waitForPostgresRunRowStatus({
        sql: setupSql,
        namespace: CLIENT_STATE_SESSIONS_NAMESPACE,
        keyFragment: runId,
        status: 'disconnected',
        generationId: connection.generationId
    }));

    const transaction = requireDisconnectTransaction(log);
    const reads = log.statements.slice(0, log.statements.indexOf(transaction[0]!)).filter((statement) =>
        statement.transaction === null && statement.text.includes('runtime_state_store')
    );
    expect(reads.filter((statement) => namesValue(statement, CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE))).toHaveLength(1);
    expect(transaction.filter((statement) => namesValue(statement, CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE)).map(({ text }) => text.split(' ', 1)[0]))
        .toEqual(['delete']);
    expect(reads.length).toBe(UNRECORDED_DISCONNECT_RUNTIME_STATE_READS + 1);
    expect(transaction.length).toBe(UNRECORDED_DISCONNECT_TRANSACTION_STATEMENTS + 1);
    expect(await readPostgresHeldGenerations(setupSql, runId)).toEqual([]);
}

/** Bob's socket, connected through the runtime's worker before the measured disconnect. */
async function connectMeasuredSocket(
    runtime: PostgresAppInboxWorkerRuntime,
    scope: StateScope,
    runId: string
): Promise<ClientAuthorisedWsSessionConnectAppInboxPayload> {
    const authSession = toPostgresRunAuthSession('bob', runId, Date.now());
    await runtime.authSessions.putSession(authSession);
    const input = { ...scope, clientInstanceId: 'browser', connectedAtEpochMs: Date.now() };
    const connection = toAuthorisedWsClientConnection({ authSession, generationId: `${runId}-generation`, input });
    const connected = await runtime.runUntilCompletion(async () =>
        await runtime.client.writeAuthorisedWsClientConnect({
            authSession,
            generationId: connection.generationId,
            ticketDigest: await putNumberedAuthorisedWsTestTicket(runtime.authSessions, {
                session: authSession,
                ticket: `${runId}-ticket`,
                generationVersion: TICKET_GENERATION_VERSION
            }),
            holderId: runId,
            traceId: 'trace-authorised-ws-disconnect-statements',
            input
        })
    );
    expect(connected.right?.status).toBe('ok');
    return connection;
}

/** The disconnect's transaction is the one that writes the session's close guard. */
function requireDisconnectTransaction(log: PostgresStatementLog): readonly RecordedPostgresStatement[] {
    const closeWrite = log.statements.find((statement) =>
        statement.transaction !== null && namesValue(statement, CLIENT_STATE_WS_CONNECTION_CLOSE_GUARDS_NAMESPACE)
    );
    if (closeWrite === undefined) {
        throw new Error('The disconnect wrote no close guard inside a transaction');
    }
    return log.statements.filter(({ transaction }) => transaction === closeWrite.transaction);
}

function namesValue(statement: RecordedPostgresStatement, value: string): boolean {
    return JSON.stringify(statement.values).includes(value);
}
