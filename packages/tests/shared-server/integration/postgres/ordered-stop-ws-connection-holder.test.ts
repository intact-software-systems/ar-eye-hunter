import { describe, expect, it, onTestFinished } from 'vitest';

import { createWsConnectionHolderRecordReader } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record-reader.ts';
import { initWsLifecycle, type RallarWsLifecycleCloseInput } from '@shared-server/rallar-system/websocket/ws-lifecycle-service.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { createApiV1WsConnectionHolderLeases } from '../../../../../apps/api-v1/src/composition/create-api-v1-ws-connection-holder-leases.ts';
import {
    expectHeldSocketsUntouched,
    expectPresenceClosedAtLapse,
    expectReconnectedUnder,
    expectSessionsClosedAtLapse,
    readServerLostCommandCounts,
    waitForServerLostCloses
} from './test-support/lost-ws-connection-holder-close-expectations.ts';
import {
    createLostHolderPolls,
    loseHolder,
    readDatabaseEpochMs,
    readFirstLapse,
    registerHolderStream,
    waitForDatabaseClock,
    withLostHolderCluster,
    type LostHolderCluster,
    type LostHolderInstance,
    type LostHolderPollObservations,
    type LostHolderRun
} from './test-support/lost-ws-connection-holder-cluster.ts';
import { connectThrough, seedRooms, toHeldSockets, toReconnectedSocket, type HeldSocket } from './test-support/lost-ws-connection-holder-sockets.ts';
import { readPostgresHeldGenerations } from './test-support/read-postgres-held-generations.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

/** The sockets the stopping instance A holds: the first two players come back through B, the others never do. */
const STOPPED_HOLDER_SESSIONS = 6;
const RETURNING_SESSIONS = 2;
/** How long past A's lapse, on the database clock, the replacement starts where no instance survives the stop. */
const REPLACEMENT_AFTER_LAPSE_MS = 3_000;

type OrderedStopCluster = LostHolderCluster<'a' | 'b'>;

interface OrderedStop {
    readonly stopped: readonly HeldSocket[];
    readonly lapsedAtEpochMs: number;
}

describe('An API process that stops in order on PostgreSQL', () => {
    postgresIt('leaves its players in their rooms; a survivor closes only those who do not come back', async () => {
        await withLostHolderCluster({ applicationId: 'ordered-stop-survivor-test', instanceNames: ['a', 'b'] }, async (cluster) => {
            const { a, b } = cluster.instances;
            await registerHolderStream(cluster, a);
            await registerHolderStream(cluster, b);
            const stopped = await connectPlayers(cluster);
            await stopInOrder(cluster, a, stopped);
            await expectHeldSocketsUntouched(cluster, { holders: [a], sockets: stopped });

            await loseHolder(cluster, a);
            const returned = await returnThrough(cluster, b, stopped);
            await expectHeldSocketsUntouched(cluster, { holders: [a], sockets: stopped.slice(RETURNING_SESSIONS) });
            const lapsedAtEpochMs = await readFirstLapse(cluster, a);
            await expectOnlyTheMissingClosed(cluster, { stopped, lapsedAtEpochMs }, returned);
        });
    }, 60_000);

    postgresIt('with no survivor, the process started after the lapse keeps the players who return and closes the others', async () => {
        await withLostHolderCluster({ applicationId: 'ordered-stop-alone-test', instanceNames: ['a', 'b'] }, async (cluster) => {
            const { a, b } = cluster.instances;
            await registerHolderStream(cluster, a);
            const stopped = await connectPlayers(cluster);
            await stopInOrder(cluster, a, stopped);
            await loseHolder(cluster, a);
            const lapsedAtEpochMs = await readFirstLapse(cluster, a);
            await waitForDatabaseClock(cluster.setupSql, lapsedAtEpochMs + REPLACEMENT_AFTER_LAPSE_MS);
            await expectHeldSocketsUntouched(cluster, { holders: [a], sockets: stopped });

            await registerHolderStream(cluster, b);
            const returned = await returnThrough(cluster, b, stopped);
            await expectOnlyTheMissingClosed(cluster, { stopped, lapsedAtEpochMs }, returned);
        });
    }, 60_000);
});

/** A's players, each connected through A and present in both rooms. */
async function connectPlayers(cluster: OrderedStopCluster): Promise<readonly HeldSocket[]> {
    const players = toHeldSockets(cluster, 'player', STOPPED_HOLDER_SESSIONS);
    await seedRooms(cluster, players);
    await connectThrough(cluster, cluster.instances.a, players);
    return players;
}

/**
 * The instance's sockets close as its process stops in order, with its lease live and its queue worker still running.
 * What the lifecycle enqueues for them is completed before this resolves.
 */
async function stopInOrder(run: LostHolderRun, instance: LostHolderInstance, sockets: readonly HeldSocket[]): Promise<void> {
    const server = new JsonWebSocketServer();
    const closed: string[] = [];
    const lifecycle = await startLifecycle(instance, server, closed);
    for (const { authSession, generationId } of sockets) {
        const connection = server.createConnectionContext({ id: authSession.sessionId, socket: OPEN_SOCKET, generationId });
        server.registerConnection(connection, 1);
    }
    const closing = [...server.connections.values()];
    server.stopAcceptingConnections(1001, 'server-shutting-down');
    for (const connection of closing) {
        server.dispatchConnectionClose(connection, 1001, 'server-shutting-down');
    }
    await instance.runtime.dequeueUntilSettled(lifecycle.stop());
    expect(closed).toEqual([]);
    expect(await readServerLostCommandCounts(run)).toMatchObject({ disconnectsOfAnyStatus: 0, cleanupsOfAnyStatus: 0 });
}

const OPEN_SOCKET = { readyState: WebSocket.OPEN, close: () => undefined, send: () => 1 };

/**
 * The lifecycle of the API's composition: its lease read and its two enqueues are the instance's own. `closed` names
 * the generation of each close it enqueues.
 */
async function startLifecycle(instance: LostHolderInstance, server: JsonWebSocketServer, closed: string[]) {
    const leases = createApiV1WsConnectionHolderLeases(instance.sql);
    const records = createWsConnectionHolderRecordReader({ repository: new PSqlRuntimeStateRepository(instance.sql), nowMs: Date.now });
    const page = await records.readHolderPage({ holderId: instance.holderId, afterKey: null, limit: STOPPED_HOLDER_SESSIONS });
    const toClose = ({ generationId, disconnectedAtEpochMs, reason }: RallarWsLifecycleCloseInput) => {
        const held = page.records.find(({ record }) => record.connection.generationId === generationId);
        if (held === undefined) {
            throw new Error(`The instance holds no record of ${generationId}`);
        }
        return { connection: held.record.connection, disconnectedAtEpochMs, reason };
    };
    const lifecycle = initWsLifecycle({ socket: server }, {
        now: Date.now,
        enqueueGroupSessionCleanup: async (close) => {
            closed.push(close.generationId);
            await instance.runtime.group.enqueueGroupSessionCleanup(toClose(close));
        },
        enqueueClientSessionDisconnect: async (close) => {
            await instance.runtime.client.enqueueAuthorisedWsClientDisconnect(toClose(close));
        },
        hasCloseFacts: () => true,
        releaseCloseFacts: () => undefined,
        readHoldsLease: async () => (await leases.readHolderLeases([instance.holderId]))[0]?.state === 'live',
        onFirstCloseDroppedWithoutLease: () => undefined,
        retry: { delaysMs: [1], schedule: () => () => undefined }
    });
    onTestFinished(() => lifecycle.stop());
    return lifecycle;
}

/** The first players' pages reconnect through the instance and declare their presence on their new sockets. */
async function returnThrough(
    run: LostHolderRun,
    instance: LostHolderInstance,
    stopped: readonly HeldSocket[]
): Promise<readonly HeldSocket[]> {
    const atEpochMs = await readDatabaseEpochMs(run.setupSql);
    const returned = stopped.slice(0, RETURNING_SESSIONS).map((socket) => toReconnectedSocket(socket, atEpochMs));
    await connectThrough(run, instance, returned);
    return returned;
}

/** B's poll closes every generation A held once, dated at A's lapse, and no player who came back leaves a room. */
async function expectOnlyTheMissingClosed(
    cluster: OrderedStopCluster,
    { stopped, lapsedAtEpochMs }: OrderedStop,
    returned: readonly HeldSocket[]
): Promise<void> {
    const { a, b } = cluster.instances;
    const observations: LostHolderPollObservations = { failures: [], absentHolderIds: [] };
    const polls = createLostHolderPolls([b], observations);
    polls.start();
    try {
        await b.runtime.dequeueUntilSettled(waitForServerLostCloses(cluster, { lost: a, closes: stopped.length }));
    }
    finally {
        await polls.stop();
    }
    const missing = stopped.slice(RETURNING_SESSIONS);
    await expectSessionsClosedAtLapse(cluster, missing, lapsedAtEpochMs);
    await expectPresenceClosedAtLapse(cluster, missing, lapsedAtEpochMs);
    for (const player of returned) {
        await expectReconnectedUnder(cluster, b, player);
    }
    expect(await readPostgresHeldGenerations(cluster.setupSql, a.holderId)).toEqual([]);
    expect(observations).toEqual({ failures: [], absentHolderIds: [] });
}
