import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { DEFAULT_APP_INBOX_WAIT_MAX_ELAPSED_MSECS } from '@shared-server/rallar-system/app-inbox/app-inbox-options.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { WS_AUTH_TICKETS_NAMESPACE } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import type { ClientStateWritten } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import { toAuthenticatedClientMutationContextId } from '@shared-server/rallar-system/client-state/inbox/authenticated-client-mutation-ingress.ts';
import type { AuthorisedWsClientMutationResult } from '@shared-server/rallar-system/client-state/inbox/client-state-inbox-result-codec.ts';
import { CLIENT_STATE_SESSIONS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import type { ClientSession } from '@shared/api/client-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { createAppInboxTestResilience } from '../../rallar-system/app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { expireFinishedCommand } from '../../rallar-system/app-inbox/test-support/expire-finished-command.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { createSqlAuthInboxTestService } from '../../rallar-system/auth/create-sql-auth-inbox-test-service.ts';
import {
    LIVE_WS_CONNECTION_HOLDER_LEASES,
    TEST_WS_CONNECTION_HOLDER_ID
} from '../../rallar-system/client-state/connection-holder/test-support/test-ws-connection-holder.ts';
import {
    createPostgresAppInboxWorkerServices,
    type PostgresAppInboxWorkerServices
} from './test-support/postgres-app-inbox-worker-services.ts';

const postgresDescribe = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? describe : describe.skip;
const SCOPE: StateScope = { applicationId: 'expired-request-generation-order', workspaceId: 'default' };

interface ExpiredRequestRuntime {
    readonly storage: ResourceInboxTestStorage;
    readonly services: PostgresAppInboxWorkerServices;
    readonly auth: AppAuthInboxService;
}

interface StoredRow {
    readonly source: string;
    readonly key: string;
    readonly value: string;
}

/**
 * The accepted limit of ordering a session's connections by inbox row numbers. A request sent again under its own id
 * after its retention ended, and before the sweep (every 15 s) removed its row, is stored over that row and keeps the
 * row's old number. Whatever it opens is then ordered where the first request was, so a session that connected in
 * between stays current. A new request id takes a new number.
 */
postgresDescribe('a request sent again over its own expired, unswept inbox row', () => {
    let runtime: ExpiredRequestRuntime;

    beforeAll(async () => {
        runtime = await createExpiredRequestRuntime();
    });
    afterAll(async () => await runtime.storage.close());

    it('issues a WebSocket ticket that opens nothing over a later connection, and a new request id recovers', async () => {
        const session = await putSession(runtime, 'ws-player');
        const first = await issueTicket(runtime, session, 'ticket-request-r');
        expect((await connectWs(runtime, session, { ticket: first, generationId: 'generation-1' })).status).toBe('ok');
        const second = await issueTicket(runtime, session, 'ticket-request-s');
        expect((await connectWs(runtime, session, { ticket: second, generationId: 'generation-2' })).status).toBe('ok');
        const numberOfR = await readRowNumber(runtime.storage.sql, 'ticket-request-r');
        const numberOfS = await readRowNumber(runtime.storage.sql, 'ticket-request-s');
        expect(numberOfS).toBeGreaterThan(numberOfR);

        await expireFinishedCommand(runtime.storage.sql, 'ticket-request-r');
        const reissued = await issueTicket(runtime, session, 'ticket-request-r');

        expect(await readRowNumber(runtime.storage.sql, 'ticket-request-r')).toBe(numberOfR);
        expect(await readTicketVersion(runtime, reissued)).toBe(numberOfR);
        const beforeConnect = await readStoredRows(runtime.storage.sql);

        expect(await connectWs(runtime, session, { ticket: reissued, generationId: 'generation-3' })).toEqual({
            status: 'inactive',
            sessionId: session.sessionId,
            generationId: 'generation-3'
        });

        const reissuedTicketKey = await hashAuthSecret(reissued);
        expect(beforeConnect.filter((row) => row.source === WS_AUTH_TICKETS_NAMESPACE)).toHaveLength(1);
        expect(beforeConnect.find((row) => row.source === WS_AUTH_TICKETS_NAMESPACE)?.value).toContain(reissuedTicketKey);
        expect(await readStoredRows(runtime.storage.sql))
            .toEqual(beforeConnect.filter((row) => row.source !== WS_AUTH_TICKETS_NAMESPACE));
        expect(await readCurrentSession(runtime.storage.sql, session)).toMatchObject({
            generationId: 'generation-2',
            generationVersion: numberOfS,
            status: 'active'
        });

        const recovered = await issueTicket(runtime, session, 'ticket-request-t');
        expect((await connectWs(runtime, session, { ticket: recovered, generationId: 'generation-4' })).status).toBe('ok');
        expect(await readCurrentSession(runtime.storage.sql, session)).toMatchObject({
            generationId: 'generation-4',
            generationVersion: await readRowNumber(runtime.storage.sql, 'ticket-request-t'),
            status: 'active'
        });
    }, 60_000);

    it('connects nothing over HTTP and says so only by its missing event, and a new request id recovers', async () => {
        const session = await putSession(runtime, 'http-player');
        expect((await connectHttp(runtime, session, 'http-request-r')).result.event?.eventType).toBe('session-connected');
        expect((await connectHttp(runtime, session, 'http-request-s')).result.event?.eventType).toBe('session-connected');
        const numberOfR = await readRowNumber(runtime.storage.sql, 'http-request-r');
        const numberOfS = await readRowNumber(runtime.storage.sql, 'http-request-s');
        expect(numberOfS).toBeGreaterThan(numberOfR);

        await expireFinishedCommand(runtime.storage.sql, 'http-request-r');
        const beforeConnect = await readStoredRows(runtime.storage.sql);
        const again = await connectHttp(runtime, session, 'http-request-r');

        expect(await readRowNumber(runtime.storage.sql, 'http-request-r')).toBe(numberOfR);
        expect(again).toMatchObject({
            status: 'ok',
            result: {
                event: null,
                snapshot: { activeSessions: [{ generationId: 'generation-of-http-request-s', generationVersion: numberOfS }] }
            }
        });
        expect(await readStoredRows(runtime.storage.sql)).toEqual(beforeConnect);

        expect((await connectHttp(runtime, session, 'http-request-t')).result.event?.eventType).toBe('session-connected');
        expect(await readCurrentSession(runtime.storage.sql, session)).toMatchObject({
            generationId: 'generation-of-http-request-t',
            generationVersion: await readRowNumber(runtime.storage.sql, 'http-request-t'),
            status: 'active'
        });
    }, 60_000);
});

async function createExpiredRequestRuntime(): Promise<ExpiredRequestRuntime> {
    const storage = await createResourceInboxTestStorage('expired_request_generation', 2);
    const services = createPostgresAppInboxWorkerServices({
        sql: storage.sql,
        transactionSql: storage.sql,
        serviceId: 'expired-request-order',
        atEpochMs: Date.now(),
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        newLaneConcurrency: 1,
        newLaneHeldRows: undefined,
        flightEntryListener: undefined,
        holderLeases: LIVE_WS_CONNECTION_HOLDER_LEASES,
        completionWaitMs: DEFAULT_APP_INBOX_WAIT_MAX_ELAPSED_MSECS,
        trace: { barrierWaitCount: 0, attempts: [] }
    });
    return { storage, services, auth: createSqlAuthInboxTestService({ sql: storage.sql, ...services }) };
}

async function putSession(runtime: ExpiredRequestRuntime, clientId: string): Promise<IssuedAuthSession> {
    const session: IssuedAuthSession = {
        clientId,
        username: clientId,
        sessionId: `${clientId}-session`,
        accessToken: `${clientId}-token`,
        issuedAtEpochMs: Date.now() - 1_000,
        expiresAtEpochMs: Date.now() + 60 * 60_000
    };
    await runtime.services.authSessions.putSession(session);
    return session;
}

/** Issues a ticket through the AUTH_WS_TICKET_ISSUE command, under a request id the client chose. */
async function issueTicket(runtime: ExpiredRequestRuntime, session: IssuedAuthSession, requestId: string): Promise<string> {
    const issued = await dequeueUntilSettled(
        runtime,
        runtime.auth.issueWebSocketTicket({ requestId, traceId: 'trace-expired-request', session, ttlMs: 30_000 })
    );
    if (issued.right === undefined) {
        throw new Error(`Ticket request ${requestId} failed: ${issued.left?.message}`);
    }
    return issued.right.ticket;
}

interface WsConnection {
    readonly ticket: string;
    readonly generationId: string;
}

async function connectWs(
    runtime: ExpiredRequestRuntime,
    session: IssuedAuthSession,
    { ticket, generationId }: WsConnection
): Promise<AuthorisedWsClientMutationResult> {
    const stored = await runtime.services.authSessions.findWebSocketTicketByDigestEntry(await hashAuthSecret(ticket));
    if (stored === undefined) {
        throw new Error(`The ticket of ${generationId} is not live`);
    }
    const written = await dequeueUntilSettled(
        runtime,
        runtime.services.client.writeAuthorisedWsClientConnect({
            authSession: session,
            generationId,
            ticketDigest: stored.value.ticketDigest,
            ticketIssuedAtEpochMs: stored.value.issuedAtEpochMs,
            holderId: TEST_WS_CONNECTION_HOLDER_ID,
            traceId: 'trace-expired-request',
            input: { ...SCOPE, connectedAtEpochMs: Date.now() }
        })
    );
    if (written.right === undefined) {
        throw new Error(`Connect of ${generationId} failed: ${written.left?.message}`);
    }
    return written.right;
}

/** One HTTP connect request: the same request id always names the same generation, as a client's re-send does. */
async function connectHttp(
    runtime: ExpiredRequestRuntime,
    session: IssuedAuthSession,
    requestId: string
): Promise<ClientStateWritten> {
    const written = await dequeueUntilSettled(
        runtime,
        runtime.services.client.writeAuthenticatedEntryUntilCompletion({
            traceId: 'trace-expired-request',
            type: AppInboxType.CLIENT_SESSION_CONNECT,
            topicId: AppInboxType.CLIENT_SESSION_CONNECT,
            resourceId: requestId,
            contextId: toAuthenticatedClientMutationContextId({
                scope: SCOPE,
                principalId: session.clientId,
                callerClientId: session.clientId,
                callerSessionId: session.sessionId
            }),
            senderId: session.clientId,
            data: {
                scope: SCOPE,
                principalId: session.clientId,
                clientInstanceId: session.clientId,
                sessionId: session.sessionId,
                request: {
                    generationId: `generation-of-${requestId}`,
                    expiresAtEpochMs: session.expiresAtEpochMs,
                    actorPrincipalId: session.clientId,
                    actorSessionId: session.sessionId,
                    requestId
                }
            }
        }, session)
    );
    if (written.right === undefined) {
        throw new Error(`HTTP connect ${requestId} failed: ${written.left?.message}`);
    }
    return written.right;
}

async function dequeueUntilSettled<T>({ services }: ExpiredRequestRuntime, pending: Promise<T>): Promise<T> {
    let settled = false;
    const observed = pending.finally(() => (settled = true));
    while (!settled) {
        await services.inbox.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience());
        await new Promise((resolve) => setTimeout(resolve, 1));
    }
    return await observed;
}

async function readRowNumber(sql: PSqlSql, requestId: string): Promise<number> {
    const rows = await sql<{ row_number: string; }[]>`
        select ri_row_id::text as row_number from resource_inbox
        where ri_type_id = 'APP_INBOX' and ri_resource_id like ${`%${requestId}%`}
    `;
    expect(rows).toHaveLength(1);
    return Number(rows[0]!.row_number);
}

async function readTicketVersion({ services }: ExpiredRequestRuntime, ticket: string): Promise<number | undefined> {
    const stored = await services.authSessions.findWebSocketTicketByDigestEntry(await hashAuthSecret(ticket));
    return stored?.value.generationVersion;
}

async function readCurrentSession(sql: PSqlSql, session: IssuedAuthSession): Promise<ClientSession | undefined> {
    const rows = await sql<{ store_value: string; }[]>`
        select store_value from runtime_state_store
        where store_namespace = ${CLIENT_STATE_SESSIONS_NAMESPACE} and store_key like ${`%${session.sessionId}%`}
    `;
    expect(rows).toHaveLength(1);
    return JSON.parse(rows[0]!.store_value) as ClientSession;
}

/** Every row a command can write beside its own inbox row and result: runtime state, client events and outbox rows. */
async function readStoredRows(sql: PSqlSql): Promise<readonly StoredRow[]> {
    return await sql<StoredRow[]>`
        select store_namespace as source, store_key as key, store_value || '@' || revision || '@' || expire_at_ts as value
        from runtime_state_store
        union all
        select 'client_state_events', to_jsonb(event)::text, '' from client_state_events event
        union all
        select ri_type_id, ri_resource_id, ri_resource from resource_inbox where ri_type_id <> 'APP_INBOX'
        order by 1, 2, 3
    `;
}
