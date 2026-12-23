import { expect } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { PresentedWsTicket } from '@shared-server/rallar-system/auth/ws-ticket/auth-ws-ticket-consumption.ts';
import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import {
    toAuthorisedWsClientConnectEnqueue,
    toAuthorisedWsClientConnection
} from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import { CLIENT_STATE_SESSIONS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import {
    toWsSessionLifecycleKey,
    WS_SESSION_CLOSE_HIGH_WATER_NAMESPACE,
    type WsSessionHighWaterScope
} from '@shared-server/rallar-system/websocket/ws-session-generation-computation.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { createWorkerHold, type WorkerHold } from '../../../../shared/alm/create-worker-hold.ts';
import { createTestInboxRowNumbers, type TestInboxRowNumbers } from '../../../rallar-system/app-inbox/test-support/create-test-inbox-row-numbers.ts';
import { putAuthorisedWsTestTicket } from '../../../rallar-system/client-state/authorised-ws-test-ticket.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresClient,
    requirePostgresDatabaseUrl,
    withPostgresClients,
    type PostgresSql
} from '../../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { deletePostgresRunRows, NO_POSTGRES_RUN_ROWS, readPostgresRunRowCounts } from './delete-postgres-run-rows.ts';
import {
    createPostgresAppInboxWorkerRuntime,
    createPostgresAppInboxWorkerTrace,
    type PostgresAppInboxWorkerRuntime,
    type PostgresAppInboxWorkerTrace
} from './postgres-app-inbox-worker-runtime.ts';
import { toPostgresRunAuthSession } from './to-postgres-run-auth-session.ts';
import { waitForPostgresRunRowStatus } from './wait-for-postgres-run-row-status.ts';

/** Far longer than an uncontended close takes: a raced close still running after it waits on a lock. */
export const CLOSE_BLOCKED_AFTER_MS = 10_000;

export interface WsCloseInterleavingConnectResult {
    readonly status: string | undefined;
    /** The connect's AppInbox resource id, which its attempts are traced under. */
    readonly resourceId: string;
}

/** One login, `bob`, whose socket closes while a command of its session waits between its read and its transaction. */
export interface WsCloseInterleavingRun {
    readonly setupSql: PSqlSql;
    /** Carried by the scope, session, tickets and holder id, so the run's rows can be found and removed. */
    readonly runId: string;
    readonly scope: StateScope;
    readonly authSession: IssuedAuthSession;
    /** Numbers the run's tickets: one issued later belongs to a newer connection. */
    readonly ticketRows: TestInboxRowNumbers;
    /** The ticket each connect presented, by its generation. */
    readonly presentedTickets: Map<string, PresentedWsTicket>;
    /** Holds its first mutation transaction once armed: after the held command's read, before its transaction. */
    readonly connecting: PostgresAppInboxWorkerRuntime;
    readonly connectingTrace: PostgresAppInboxWorkerTrace;
    readonly hold: WorkerHold;
    /** Another server's worker, which runs the socket's close while the held command waits. */
    readonly closing: PostgresAppInboxWorkerRuntime;
    /** Holds the closing worker's first mutation transaction once that worker is armed. */
    readonly closingHold: WorkerHold;
}

export async function withWsCloseInterleavingRun(test: (run: WsCloseInterleavingRun) => Promise<void>): Promise<void> {
    await withPostgresClients({
        namespace: null,
        clientCount: 3,
        createClient: async () => await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 4)
    }, async (clients) => {
        const run = createWsCloseInterleavingRun(clients);
        try {
            await run.connecting.authSessions.putSession(run.authSession);
            await test(run);
        }
        finally {
            run.hold.release();
            run.closingHold.release();
            await deletePostgresRunRows(run.setupSql, run.runId);
        }
        expect(await readPostgresRunRowCounts(run.setupSql, run.runId)).toEqual(NO_POSTGRES_RUN_ROWS);
    });
}

/** The run over three clients: setup, the held server's worker, and the closing server's worker. */
function createWsCloseInterleavingRun(clients: readonly PostgresSql[]): WsCloseInterleavingRun {
    const runId = crypto.randomUUID();
    const hold = createWorkerHold();
    const closingHold = createWorkerHold();
    const connectingTrace = createPostgresAppInboxWorkerTrace();
    return {
        setupSql: requirePostgresClient(clients, 0),
        runId,
        scope: { applicationId: 'ws-close-interleaving-test', workspaceId: runId },
        authSession: toPostgresRunAuthSession('bob', runId, Date.now()),
        ticketRows: createTestInboxRowNumbers(),
        presentedTickets: new Map(),
        connecting: createWorkerRuntime({
            sql: requirePostgresClient(clients, 1),
            serviceId: 'ws-close-interleaving-held',
            hold,
            trace: connectingTrace
        }),
        connectingTrace,
        hold,
        closing: createWorkerRuntime({
            sql: requirePostgresClient(clients, 2),
            serviceId: 'ws-close-interleaving-close',
            hold: closingHold,
            trace: createPostgresAppInboxWorkerTrace()
        }),
        closingHold
    };
}

export function toWsCloseInterleavingConnection(
    run: WsCloseInterleavingRun,
    generationId: string,
    connectedAtEpochMs: number
): ClientAuthorisedWsSessionConnectAppInboxPayload {
    return toAuthorisedWsClientConnection({
        authSession: run.authSession,
        generationId,
        input: { ...run.scope, clientInstanceId: 'browser', connectedAtEpochMs }
    });
}

/** Stores the socket's ticket and writes its connect through the runtime's worker, answering its status and resource id. */
export async function writeWsCloseInterleavingConnect(
    runtime: PostgresAppInboxWorkerRuntime,
    run: WsCloseInterleavingRun,
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload
): Promise<WsCloseInterleavingConnectResult> {
    const presentedTicket = await putAuthorisedWsTestTicket(runtime.authSessions, {
        session: run.authSession,
        ticket: connection.generationId,
        generationVersion: run.ticketRows.issueTicketGenerationVersion()
    });
    run.presentedTickets.set(connection.generationId, presentedTicket);
    const request = {
        authSession: run.authSession,
        generationId: connection.generationId,
        ...presentedTicket,
        holderId: run.runId,
        traceId: 'trace-ws-close-interleaving',
        input: { ...run.scope, clientInstanceId: connection.clientInstanceId, connectedAtEpochMs: connection.generationStartedAtEpochMs }
    };
    const { resourceId } = toAuthorisedWsClientConnectEnqueue(request);
    if (resourceId === undefined) {
        throw new TypeError('The connect enqueue names no resource id');
    }
    const result = await runtime.client.writeAuthorisedWsClientConnect(request);
    return { status: result.right?.status, resourceId };
}

/** The socket's connect, committed by the closing server's worker. */
export async function connectWsCloseInterleavingSocket(
    run: WsCloseInterleavingRun,
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload
): Promise<void> {
    const result = await run.closing.runUntilCompletion(async () => await writeWsCloseInterleavingConnect(run.closing, run, connection));
    expect(result.status).toBe('ok');
}

/** The socket's client disconnect, committed by the closing worker. */
export async function writeWsCloseInterleavingClientClose(
    run: WsCloseInterleavingRun,
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload,
    disconnectedAtEpochMs: number
): Promise<void> {
    const { key } = await run.closing.client.enqueueAuthorisedWsClientDisconnect({
        connection,
        disconnectedAtEpochMs,
        reason: 'socket-closed'
    });
    await run.closing.dequeueUntilSettled(waitForCompletedInboxRow(run, key.resourceId));
}

/** The upgrade route's abandon of a connect it never saw the outcome of, committed by the closing worker. */
export async function writeWsCloseInterleavingConnectAbandon(
    run: WsCloseInterleavingRun,
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload
): Promise<void> {
    const presentedTicket = run.presentedTickets.get(connection.generationId);
    if (presentedTicket === undefined) {
        throw new Error('An abandon names the ticket its connect presented');
    }
    const { key } = await run.closing.client.enqueueAuthorisedWsClientConnectAbandon({
        connection,
        ...presentedTicket,
        disconnectedAtEpochMs: Date.now(),
        reason: 'websocket-connect-failed'
    });
    await run.closing.dequeueUntilSettled(waitForCompletedInboxRow(run, key.resourceId));
}

export async function waitForCompletedInboxRow(run: WsCloseInterleavingRun, resourceId: string): Promise<void> {
    for (let attempt = 0; attempt < 2_000; attempt += 1) {
        const [row] = await run.setupSql<Array<{ status: string; }>>`
            select ri_status as status from resource_inbox where ri_resource_id = ${resourceId}
        `;
        if (row?.status === 'COMPLETED') {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`The command ${resourceId} never completed`);
}

/** The socket's group presence cleanup, committed by the closing worker. */
export async function writeWsCloseInterleavingGroupCleanup(
    run: WsCloseInterleavingRun,
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload,
    disconnectedAtEpochMs: number
): Promise<void> {
    await run.closing.group.enqueueGroupSessionCleanup({ connection, disconnectedAtEpochMs, reason: 'socket-closed' });
    await run.closing.dequeueUntilSettled(waitForClosedHighWater(run, connection.generationId, {
        kind: 'group',
        ...run.scope,
        principalId: connection.principalId
    }));
}

export async function readActiveClientSessionGenerations(run: WsCloseInterleavingRun): Promise<readonly string[]> {
    const rows = await run.setupSql<Array<{ generation_id: string; }>>`
        select store_value::jsonb ->> 'generationId' as generation_id
        from runtime_state_store
        where store_namespace = ${CLIENT_STATE_SESSIONS_NAMESPACE}
          and store_key like ${`%${run.runId}%`}
          and store_value::jsonb ->> 'status' = 'active'
    `;
    return rows.map((row) => row.generation_id);
}

interface CreateWorkerRuntimeInput {
    readonly sql: PSqlSql;
    readonly serviceId: string;
    readonly hold: WorkerHold;
    readonly trace: PostgresAppInboxWorkerTrace;
}

function createWorkerRuntime(input: CreateWorkerRuntimeInput): PostgresAppInboxWorkerRuntime {
    return createPostgresAppInboxWorkerRuntime({
        sql: input.sql,
        serviceId: input.serviceId,
        newLaneHeldRows: undefined,
        atEpochMs: Date.now(),
        beforeMutationTransaction: () => input.hold.arrive(),
        trace: input.trace
    });
}

/** Waits until the scope's close row records this generation's close, not merely any close. */
async function waitForClosedHighWater(
    run: WsCloseInterleavingRun,
    generationId: string,
    scope: WsSessionHighWaterScope
): Promise<void> {
    await waitForPostgresRunRowStatus({
        sql: run.setupSql,
        namespace: WS_SESSION_CLOSE_HIGH_WATER_NAMESPACE,
        keyFragment: toWsSessionLifecycleKey({ scope, sessionId: run.authSession.sessionId }),
        status: 'closed',
        generationId
    });
}
