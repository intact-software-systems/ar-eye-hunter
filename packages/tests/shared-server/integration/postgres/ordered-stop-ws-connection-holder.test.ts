import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { createWsConnectionHolderRecordReader } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record-reader.ts';
import { initWsLifecycle, type RallarWsLifecycleCloseInput } from '@shared-server/rallar-system/websocket/ws-lifecycle-service.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { createApiV1WsConnectionHolderLeases } from '../../../../../apps/api-v1/src/composition/create-api-v1-ws-connection-holder-leases.ts';
import {
    expectHeldSocketsUntouched,
    expectPresenceClosed,
    expectPresentUnder,
    expectReconnectedUnder,
    expectSessionsClosed,
    readClientStateRowCount,
    readCloseCommandCounts,
    readNamedConnections,
    readServerLostCommandCounts
} from './test-support/lost-ws-connection-holder-close-expectations.ts';
import {
    createLostHolderPolls,
    loseHolder,
    POLL_INTERVAL_MS,
    readDatabaseEpochMs,
    readFirstLapse,
    registerHolderStream,
    waitForDatabaseClock,
    waitMs,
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
/** Enough for B's worker to pass over the closes that wait and for the first players to come back through it. */
const CLOSE_DELAY_MS = 4_000;
const SOCKET_CLOSED = 'socket-closed';

type OrderedStopCluster = LostHolderCluster<'a' | 'b'>;

describe('An API process that stops in order on PostgreSQL', () => {
    postgresIt('leaves its players in their rooms; its own closes, run by a survivor, end only those who do not come back', async () => {
        await withLostHolderCluster({ applicationId: 'ordered-stop-survivor-test', instanceNames: ['a', 'b'] }, async (cluster) => {
            const { a, b } = cluster.instances;
            await registerHolderStream(cluster, a);
            await registerHolderStream(cluster, b);
            const stopped = await connectPlayers(cluster);
            const stoppedAtEpochMs = await stopInOrder(cluster, a, stopped);

            const returned = await returnThrough(cluster, b, stopped);
            await b.runtime.dequeueUntilSettled(waitMs(500));
            await expectHeldSocketsUntouched(cluster, { holders: [a], sockets: stopped.slice(RETURNING_SESSIONS) });
            expect(await readCloseCommandCounts(cluster, SOCKET_CLOSED)).toMatchObject({ disconnects: 0, cleanups: 0 });

            const rowsAtReturn = await readClientStateRowCounts(cluster, returned);
            await b.runtime.dequeueUntilSettled(waitForStoppedCloses(cluster));
            expect(await readClientStateRowCounts(cluster, returned)).toEqual(rowsAtReturn);
            expect(await readDatabaseEpochMs(cluster.setupSql)).toBeGreaterThanOrEqual(stoppedAtEpochMs + CLOSE_DELAY_MS);
            await expectOnlyTheMissingClosed(cluster, { stopped, returned, stoppedAtEpochMs });

            await loseHolder(cluster, a);
            await readFirstLapse(cluster, a);
            await expectNothingLeftToClose(cluster);
        });
    }, 60_000);

    postgresIt('with no survivor, the process started within the delay keeps the players who come back before it ends', async () => {
        await withLostHolderCluster({ applicationId: 'ordered-stop-restart-test', instanceNames: ['a', 'b'] }, async (cluster) => {
            const { a, b } = cluster.instances;
            await registerHolderStream(cluster, a);
            const stopped = await connectPlayers(cluster);
            const stoppedAtEpochMs = await stopInOrder(cluster, a, stopped);
            await waitMs(1_000);

            await registerHolderStream(cluster, b);
            const returned = await returnThrough(cluster, b, stopped);
            await b.runtime.dequeueUntilSettled(waitForStoppedCloses(cluster));

            await expectOnlyTheMissingClosed(cluster, { stopped, returned, stoppedAtEpochMs });
        });
    }, 60_000);

    postgresIt('with no survivor until after the delay, the next process ends all, and who comes back is present again', async () => {
        await withLostHolderCluster({ applicationId: 'ordered-stop-alone-test', instanceNames: ['a', 'b'] }, async (cluster) => {
            const { a, b } = cluster.instances;
            await registerHolderStream(cluster, a);
            const stopped = await connectPlayers(cluster);
            const stoppedAtEpochMs = await stopInOrder(cluster, a, stopped);
            await waitForDatabaseClock(cluster.setupSql, stoppedAtEpochMs + CLOSE_DELAY_MS + 500);
            await expectHeldSocketsUntouched(cluster, { holders: [a], sockets: stopped });

            await registerHolderStream(cluster, b);
            await b.runtime.dequeueUntilSettled(waitForStoppedCloses(cluster));
            await expectPresenceClosed(cluster, stopped, { atEpochMs: stoppedAtEpochMs, reason: SOCKET_CLOSED });
            const returned = await returnThrough(cluster, b, stopped);

            for (const player of returned) {
                await expectPresentUnder(cluster, b, player);
            }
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
 * Resolves at the instant every close is dated, once both commands of each are stored.
 */
async function stopInOrder(run: LostHolderRun, instance: LostHolderInstance, sockets: readonly HeldSocket[]): Promise<number> {
    const server = new JsonWebSocketServer();
    const stoppedAtEpochMs = await readDatabaseEpochMs(run.setupSql);
    const lifecycle = await startLifecycle(instance, server, stoppedAtEpochMs);
    for (const { authSession, generationId } of sockets) {
        const connection = server.createConnectionContext({
            id: authSession.sessionId,
            socket: OPEN_SOCKET,
            generationId,
            observedAtEpochMs: stoppedAtEpochMs - 100
        });
        server.registerConnection(connection, 1);
    }
    const closing = [...server.connections.values()];
    server.stopAcceptingConnections(1001, 'server-shutting-down');
    for (const connection of closing) {
        server.dispatchConnectionClose(connection, 1001, 'server-shutting-down');
    }
    await instance.runtime.dequeueUntilSettled(lifecycle.stop());
    expect(await readCloseCommandCounts(run, SOCKET_CLOSED)).toMatchObject({
        disconnects: 0,
        cleanups: 0,
        disconnectsOfAnyStatus: sockets.length,
        cleanupsOfAnyStatus: sockets.length
    });
    await expectHeldSocketsUntouched(run, { holders: [instance], sockets });
    return stoppedAtEpochMs;
}

const OPEN_SOCKET = { readyState: WebSocket.OPEN, close: () => undefined, send: () => 1 };

/** The lifecycle of the API's composition: its lease read and its two enqueues are the instance's own. */
async function startLifecycle(instance: LostHolderInstance, server: JsonWebSocketServer, nowEpochMs: number) {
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
        now: () => nowEpochMs,
        stoppedSocketCloseDelayMs: CLOSE_DELAY_MS,
        enqueueGroupSessionCleanup: async (close) => {
            await instance.runtime.group.enqueueGroupSessionCleanup(toClose(close), close.dueAtEpochMs);
        },
        enqueueClientSessionDisconnect: async (close) => {
            await instance.runtime.client.enqueueAuthorisedWsClientDisconnect(toClose(close), close.dueAtEpochMs);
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

interface OrderedStop {
    readonly stopped: readonly HeldSocket[];
    readonly returned: readonly HeldSocket[];
    readonly stoppedAtEpochMs: number;
}

async function readClientStateRowCounts(
    cluster: OrderedStopCluster,
    players: readonly HeldSocket[]
): Promise<readonly number[]> {
    return await Promise.all(
        players.map(({ authSession }) => readClientStateRowCount(cluster, authSession.sessionId))
    );
}

async function waitForStoppedCloses(cluster: OrderedStopCluster): Promise<void> {
    await vi.waitFor(async () => {
        expect(await readCloseCommandCounts(cluster, SOCKET_CLOSED)).toMatchObject({
            disconnects: STOPPED_HOLDER_SESSIONS,
            cleanups: STOPPED_HOLDER_SESSIONS
        });
    }, { timeout: 30_000, interval: 20 });
}

/** Each generation A held is closed once, dated at the stop, and no player who came back leaves a room. */
async function expectOnlyTheMissingClosed(
    cluster: OrderedStopCluster,
    { stopped, returned, stoppedAtEpochMs }: OrderedStop
): Promise<void> {
    const { a, b } = cluster.instances;
    const missing = stopped.slice(RETURNING_SESSIONS);
    const end = { atEpochMs: stoppedAtEpochMs, reason: SOCKET_CLOSED };
    await expectSessionsClosed(cluster, missing, end);
    await expectPresenceClosed(cluster, missing, end);
    const named = await readNamedConnections(cluster);
    for (const player of returned) {
        await expectReconnectedUnder(cluster, b, player);
        expect(named[player.authSession.sessionId]).toMatchObject({ generationId: player.generationId });
    }
    expect(await readPostgresHeldGenerations(cluster.setupSql, a.holderId)).toEqual([]);
}

/** B's poll runs after A's lapse and finds no record that A left. */
async function expectNothingLeftToClose(cluster: OrderedStopCluster): Promise<void> {
    const { b } = cluster.instances;
    const observations: LostHolderPollObservations = { failures: [], absentHolderIds: [] };
    const polls = createLostHolderPolls([b], observations);
    polls.start();
    await b.runtime.dequeueUntilSettled(waitMs(3 * POLL_INTERVAL_MS));
    await polls.stop();
    expect(await readServerLostCommandCounts(cluster)).toMatchObject({ disconnectsOfAnyStatus: 0, cleanupsOfAnyStatus: 0 });
    expect(observations).toEqual({ failures: [], absentHolderIds: [] });
}
