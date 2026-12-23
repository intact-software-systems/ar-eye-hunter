import { describe, expect, it } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { createPSqlNewerWsConnectionReader } from '@shared-server/rallar-system/client-state/connection-holder/postgres/create-p-sql-newer-ws-connection-reader.ts';
import type { WsSessionHolderReader } from '@shared-server/rallar-system/client-state/connection-holder/ws-session-holder-reader.ts';
import { toAuthenticatedClientMutationContextId } from '@shared-server/rallar-system/client-state/inbox/authenticated-client-mutation-ingress.ts';
import { toAuthorisedWsClientConnection } from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import type { ClientTransport } from '@shared/api/client-types.ts';

import { createApiV1WsSessionHolderReader } from '../../../../../apps/api-v1/src/composition/create-api-v1-ws-connection-holder-leases.ts';
import {
    registerHolderStream,
    withLostHolderCluster,
    type LostHolderCluster,
    type LostHolderInstance,
    type LostHolderRun
} from './test-support/lost-ws-connection-holder-cluster.ts';
import {
    toHeldSocket,
    toReconnectedSocket,
    writeSocketConnectTicket,
    type HeldSocket
} from './test-support/lost-ws-connection-holder-sockets.ts';
import { unwrapAppInboxResult } from './test-support/postgres-group-app-inbox-mutation.ts';
import { readPostgresHeldGenerations } from './test-support/read-postgres-held-generations.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

type HolderCluster = LostHolderCluster<'a' | 'b' | 'c'>;

const HTTP_GENERATION_ID = 'http-generation';

/** What the caller of an HTTP connect says of its own connection. */
interface HttpConnect {
    readonly authSession: IssuedAuthSession;
    readonly transport: ClientTransport | undefined;
    readonly connectionId: string | undefined;
}

interface HttpConnectNaming extends Pick<HttpConnect, 'transport' | 'connectionId'> {
    readonly named: string;
    readonly isTakenForSocket: boolean;
}

describe('The holder records of one session that moves between instances, on PostgreSQL', () => {
    postgresIt('keeps a superseded generation\'s record until that generation\'s own disconnect', async () => {
        await withHolderCluster(async (cluster) => {
            const { a, b, c } = cluster.instances;
            const first = toHeldSocket(cluster, 'player');
            const second = toReconnectedSocket(first, first.connectedAtEpochMs + 100);
            const third: HeldSocket = { ...second, generationId: 'player-generation-3', ticketGenerationVersion: 3 };

            expect(await connect(cluster, a, first)).toBe('ok');
            expect(await connect(cluster, b, second)).toBe('ok');
            expect(await readHeldByInstance(cluster)).toEqual([[first.generationId], [second.generationId], []]);

            // The direct predecessor goes; the socket before it is still open, and its record still says so.
            await disconnect(cluster, b, second);
            expect(await readHeldByInstance(cluster)).toEqual([[first.generationId], [], []]);

            expect(await connect(cluster, c, third)).toBe('ok');
            expect(await readHeldByInstance(cluster)).toEqual([[first.generationId], [], [third.generationId]]);

            await disconnect(cluster, a, first);
            expect(await readHeldByInstance(cluster)).toEqual([[], [], [third.generationId]]);
        });
    }, 60_000);

    postgresIt('answers an older connect that commits after a newer one inactive and records no holder for it', async () => {
        await withHolderCluster(async (cluster) => {
            const { a, b } = cluster.instances;
            const older = toHeldSocket(cluster, 'player');
            const newer = toReconnectedSocket(older, older.connectedAtEpochMs + 100);

            expect(await connect(cluster, b, newer)).toBe('ok');
            expect(await connect(cluster, a, older)).toBe('inactive');
            expect(await readHeldByInstance(cluster)).toEqual([[], [newer.generationId], []]);
        });
    }, 60_000);
});

describe('The holders of one session a committed connect reads, on PostgreSQL', () => {
    postgresIt('names every process with a record of the session, the reader included, and no other', async () => {
        await withHolderCluster(async (cluster) => {
            const { a, b, c } = cluster.instances;
            const holders = createApiV1WsSessionHolderReader(cluster.setupSql);
            const first = toHeldSocket(cluster, 'player');
            const second = toReconnectedSocket(first, first.connectedAtEpochMs + 100);
            await connect(cluster, a, first);
            expect(await readHolderIds(holders, first.authSession.sessionId)).toEqual([a.holderId]);

            await connect(cluster, b, second);
            // One session's id starts with the other's: a key range must end at its separator.
            const longer = toHeldSocket(cluster, 'player-2');
            await connect(cluster, c, { ...longer, authSession: { ...longer.authSession, sessionId: `${first.authSession.sessionId}-more` } });
            expect((await readHolderIds(holders, first.authSession.sessionId)).toSorted()).toEqual([a.holderId, b.holderId].toSorted());

            const records = await holders.readSessionHolderRecords(first.authSession.sessionId);
            const recordKeyOf = (holderId: string) => records.find((record) => record.holderId === holderId)!.recordKey;
            expect(await holders.readDeletedRecordKeys(records.map((record) => record.recordKey))).toEqual([]);

            await disconnect(cluster, b, second);
            expect(await holders.readDeletedRecordKeys(records.map((record) => record.recordKey))).toEqual([recordKeyOf(b.holderId)]);
            expect(await readHolderIds(holders, first.authSession.sessionId)).toEqual([a.holderId]);
        });
    }, 60_000);

    postgresIt('leaves out an expired record and a holder whose lease row is gone', async () => {
        await withHolderCluster(async (cluster) => {
            const { a, b } = cluster.instances;
            const holders = createApiV1WsSessionHolderReader(cluster.setupSql);
            const first = toHeldSocket(cluster, 'player');
            const { sessionId } = first.authSession;
            await connect(cluster, a, first);
            await connect(cluster, b, toReconnectedSocket(first, first.connectedAtEpochMs + 100));

            await cluster.setupSql`delete from rtc_topology_delivery_stream where stream_id = ${a.holderId}`;
            expect(await readHolderIds(holders, sessionId)).toEqual([b.holderId]);

            await cluster.setupSql`
                update runtime_state_store set expire_at_ts = clock_timestamp()
                where store_key like ${`holder=${b.holderId}:%`}
            `;
            expect(await readHolderIds(holders, sessionId)).toEqual([]);
            // An expired record that is still stored says nothing of its connection's socket.
            const expired = await cluster.setupSql<{ store_key: string; }[]>`
                select store_key from runtime_state_store where store_key like ${`holder=${b.holderId}:%`}
            `;
            expect(await holders.readDeletedRecordKeys(expired.map((row) => row.store_key))).toEqual([]);
        });
    }, 60_000);
});

describe('The newer connections of the sessions a process holds, on PostgreSQL', () => {
    postgresIt('names a session whose row a newer WebSocket wrote, and whether that one still counts as open', async () => {
        await withHolderCluster(async (cluster) => {
            const { a, b } = cluster.instances;
            const reader = createPSqlNewerWsConnectionReader(cluster.setupSql);
            const older = toHeldSocket(cluster, 'player');
            const newer = toReconnectedSocket(older, older.connectedAtEpochMs + 100);
            const alone = toHeldSocket(cluster, 'player-alone');
            const { sessionId } = older.authSession;
            await connect(cluster, a, older);
            await connect(cluster, a, alone);
            const held = [
                { sessionId: 'no-such-session', generationVersion: 1 },
                { sessionId: alone.authSession.sessionId, generationVersion: alone.ticketGenerationVersion },
                { sessionId, generationVersion: older.ticketGenerationVersion }
            ];
            expect(await reader.readNewerConnections(held)).toEqual([]);

            await connect(cluster, b, newer);
            const newest = { sessionId, generationVersion: newer.ticketGenerationVersion };
            expect(await reader.readNewerConnections(held)).toEqual([{ ...newest, isCountedOpen: true }]);
            expect(await reader.readNewerConnections([newest])).toEqual([]);

            await disconnect(cluster, b, newer);
            expect(await reader.readNewerConnections(held)).toEqual([{ ...newest, isCountedOpen: false }]);
        });
    }, 60_000);

    postgresIt('takes the newest row of the session\'s scopes', async () => {
        await withHolderCluster(async (cluster) => {
            const { a, b } = cluster.instances;
            const reader = createPSqlNewerWsConnectionReader(cluster.setupSql);
            const older = toHeldSocket(cluster, 'player');
            const newer = toReconnectedSocket(older, older.connectedAtEpochMs + 100);
            const { sessionId } = older.authSession;
            const otherScope = { ...cluster, scope: { ...cluster.scope, applicationId: `${cluster.scope.applicationId}-other` } };
            await connect(cluster, a, older);
            await connect(otherScope, b, newer);
            const held = [{ sessionId, generationVersion: older.ticketGenerationVersion }];
            expect(await reader.readNewerConnections(held))
                .toEqual([{ sessionId, generationVersion: newer.ticketGenerationVersion, isCountedOpen: true }]);
        });
    }, 60_000);

    postgresIt.each<HttpConnectNaming>([
        { named: 'neither transport nor connection id', transport: undefined, connectionId: undefined, isTakenForSocket: false },
        { named: 'ws and another connection id', transport: 'ws', connectionId: 'caller-connection', isTakenForSocket: false },
        { named: 'its generation, not the transport', transport: undefined, connectionId: HTTP_GENERATION_ID, isTakenForSocket: false },
        // Only the caller's own values tell the two connects apart, and these are what a WebSocket connect stores.
        { named: 'ws and its generation', transport: 'ws', connectionId: HTTP_GENERATION_ID, isTakenForSocket: true }
    ])('takes an HTTP connect that names $named for a newer socket: $isTakenForSocket', async ({ transport, connectionId, isTakenForSocket }) => {
        await withHolderCluster(async (cluster) => {
            const { a } = cluster.instances;
            const reader = createPSqlNewerWsConnectionReader(cluster.setupSql);
            const older = toHeldSocket(cluster, 'player');
            const { sessionId } = older.authSession;
            await connect(cluster, a, older);

            const generationVersion = await connectOverHttp(cluster, a, { authSession: older.authSession, transport, connectionId });

            expect(generationVersion).toBeGreaterThan(older.ticketGenerationVersion);
            expect(await reader.readNewerConnections([{ sessionId, generationVersion: older.ticketGenerationVersion }]))
                .toEqual(isTakenForSocket ? [{ sessionId, generationVersion, isCountedOpen: true }] : []);
        });
    }, 60_000);
});

async function readHolderIds(holders: WsSessionHolderReader, sessionId: string): Promise<readonly string[]> {
    return (await holders.readSessionHolderRecords(sessionId)).map((record) => record.holderId);
}

async function withHolderCluster(test: (cluster: HolderCluster) => Promise<void>): Promise<void> {
    await withLostHolderCluster({ applicationId: 'ws-session-holder-records-test', instanceNames: ['a', 'b', 'c'] }, async (cluster) => {
        for (const instance of Object.values(cluster.instances)) {
            await registerHolderStream(cluster, instance);
        }
        await test(cluster);
    });
}

async function connect(run: LostHolderRun, instance: LostHolderInstance, socket: HeldSocket): Promise<string | undefined> {
    const result = await instance.runtime.runUntilCompletion(await writeSocketConnectTicket(run, instance, socket));
    return result.right?.status;
}

/** An HTTP connect of the login's session, as the API's route enqueues it; answers the version the session's row then has. */
async function connectOverHttp(
    { scope, requestIdFor }: LostHolderRun,
    { runtime }: LostHolderInstance,
    { authSession, transport, connectionId }: HttpConnect
): Promise<number | undefined> {
    const { clientId, sessionId, expiresAtEpochMs } = authSession;
    const requestId = requestIdFor('http-connect');
    const written = unwrapAppInboxResult(
        await runtime.runUntilCompletion(async () =>
            await runtime.client.writeAuthenticatedEntryUntilCompletion({
                traceId: 'trace-ws-session-holder-records',
                type: AppInboxType.CLIENT_SESSION_CONNECT,
                topicId: AppInboxType.CLIENT_SESSION_CONNECT,
                resourceId: requestId,
                contextId: toAuthenticatedClientMutationContextId({ scope, principalId: clientId, callerClientId: clientId, callerSessionId: sessionId }),
                senderId: clientId,
                data: {
                    scope,
                    principalId: clientId,
                    clientInstanceId: 'browser',
                    sessionId,
                    request: {
                        generationId: HTTP_GENERATION_ID,
                        ...(transport === undefined ? {} : { transport }),
                        ...(connectionId === undefined ? {} : { connectionId }),
                        expiresAtEpochMs,
                        actorPrincipalId: clientId,
                        actorSessionId: sessionId,
                        requestId
                    }
                }
            }, authSession)
        )
    );
    return written.result.snapshot.activeSessions.find((session) => session.generationId === HTTP_GENERATION_ID)?.generationVersion;
}

/** The close of the socket itself, as its own process enqueues it. */
async function disconnect(run: LostHolderRun, instance: LostHolderInstance, socket: HeldSocket): Promise<void> {
    await instance.runtime.client.enqueueAuthorisedWsClientDisconnect({
        connection: toAuthorisedWsClientConnection({
            authSession: socket.authSession,
            generationId: socket.generationId,
            input: { ...run.scope, clientInstanceId: 'browser', connectedAtEpochMs: socket.connectedAtEpochMs }
        }),
        disconnectedAtEpochMs: Date.now(),
        reason: 'socket-closed'
    });
    await instance.runtime.dequeueUntilSettled(waitForNoHeldGeneration(run, instance, socket.generationId));
}

async function waitForNoHeldGeneration(run: LostHolderRun, instance: LostHolderInstance, generationId: string): Promise<void> {
    await expect.poll(async () => await readPostgresHeldGenerations(run.setupSql, instance.holderId), { timeout: 10_000 })
        .not.toContain(generationId);
}

async function readHeldByInstance(cluster: HolderCluster): Promise<readonly (readonly string[])[]> {
    const { a, b, c } = cluster.instances;
    return await Promise.all([a, b, c].map(async (instance) => await readPostgresHeldGenerations(cluster.setupSql, instance.holderId)));
}
