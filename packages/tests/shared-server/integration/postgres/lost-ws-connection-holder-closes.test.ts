import { describe, expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { startLostWsConnectionHolderReconciliation } from '@shared-server/rallar-system/client-state/connection-holder/start-lost-ws-connection-holder-reconciliation.ts';
import { WS_CONNECTION_HOLDER_LOSS_BOUND_MS } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-loss-bound.ts';
import { createWsConnectionHolderRecordReader } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record-reader.ts';
import { CLIENT_STATE_SESSIONS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { RTC_TOPOLOGY_REPLAY_COMPACTION_PAGE_SIZE } from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-policy.ts';
import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';
import { PSqlRtcTopologyReplayRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { ClientSession } from '@shared/api/client-types.ts';
import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';

import {
    API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT,
    createApiV1WsConnectionHolderLeases
} from '../../../../../apps/api-v1/src/composition/create-api-v1-ws-connection-holder-leases.ts';
import { putAuthorisedWsTestTicket } from '../../rallar-system/client-state/authorised-ws-test-ticket.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { createPostgresTestRequestIdFactory } from './test-support/create-postgres-test-request-id-factory.ts';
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
import { unwrapAppInboxResult } from './test-support/postgres-group-app-inbox-mutation.ts';
import { seedGroup, toPresenceConnectCommand } from './test-support/postgres-group-formation-fixture.ts';
import { readPostgresHeldGenerations } from './test-support/read-postgres-held-generations.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

/** The sockets the lost instance B holds; the first of them reconnects through C before B is lost. */
const LOST_HOLDER_SESSIONS = 1_000;
/** The sockets each survivor holds itself, which neither survivor may close. */
const SURVIVOR_HOLDER_SESSIONS = 2;
/** The ruled CI half of the 90 s bound: every close B's lapse enqueues completes within it. */
const CI_DRAIN_BOUND_MS = WS_CONNECTION_HOLDER_LOSS_BOUND_MS / 2;
const ROOM_IDS = ['room-1', 'room-2'] as const;
/** B's last renewal leaves it this lease, and it renews no more: it is lost there. */
const LOST_LEASE_MS = 2_000;
/** Long enough that no lease lapses while the sessions connect; A and C keep it to the end. */
const LIVE_LEASE_MS = 10 * 60 * 1_000;
const POLL_INTERVAL_MS = 200;
const RETIRE_AFTER_LAPSE_MS = 3_000;
/** Each browser joins its rooms after its socket opened; a reconnect opens a new socket later still. */
const PRESENCE_AFTER_SOCKET_MS = 50;
const RECONNECT_AFTER_SOCKET_MS = 100;
const PRESENCE_LEASE_MS = 30 * 60 * 1_000;
const CONNECT_BATCH_SIZE = 25;
const SERVER_LOST = 'server-lost';

interface LostHolderInstance {
    readonly holderId: string;
    readonly sql: PostgresSql;
    readonly runtime: PostgresAppInboxWorkerRuntime;
}

interface LostHolderCluster {
    /** Carried by every scope, session and request id the run writes, so its rows can be found and removed. */
    readonly runId: string;
    readonly setupSql: PostgresSql;
    readonly scope: StateScope;
    /** The database's clock when the run began: every socket and presence of the run is dated from it. */
    readonly atEpochMs: number;
    readonly a: LostHolderInstance;
    readonly b: LostHolderInstance;
    readonly c: LostHolderInstance;
    readonly requestIdFor: (semanticId: string) => string;
}

/** One socket generation of one login, as the holder that accepted it records it. */
interface HeldSocket {
    readonly authSession: IssuedAuthSession;
    readonly generationId: string;
    readonly connectedAtEpochMs: number;
}

interface SurvivorObservations {
    readonly failures: Error[];
    readonly absentHolderIds: string[];
}

describe('A lost server\'s sockets on PostgreSQL with three instances', () => {
    postgresIt(
        'closes every socket the lost instance held once, at its lapse and within the bound, and retires its stream only afterwards',
        async () => {
            await withLostHolderCluster(async (cluster) => {
                const { a, b, c } = cluster;
                const { lost, survivors, reconnected } = await connectRunSockets(cluster);
                const observations: SurvivorObservations = { failures: [], absentHolderIds: [] };
                const polls = createSurvivorPolls([a, c], observations);
                polls.start();
                try {
                    // B's last renewal: it is lost here, and its lease lapses 2 s later, never renewed again.
                    await new PSqlRtcTopologyDeliveryRepository(cluster.setupSql).renewStreamLease({ streamId: b.holderId, leaseDurationMs: LOST_LEASE_MS });
                    const closedAll = waitForServerLostCloses(cluster, lost.length);
                    const [lapsedAtEpochMs, lastClosedAtEpochMs] = await Promise.all([
                        readFirstLapse(cluster),
                        a.runtime.dequeueUntilSettled(closedAll),
                        c.runtime.dequeueUntilSettled(closedAll)
                    ]);
                    expect(lastClosedAtEpochMs - lapsedAtEpochMs).toBeLessThan(CI_DRAIN_BOUND_MS);

                    const late = await expectLateRecordHoldsLostStream(cluster, polls, { lapsedAtEpochMs, closedBefore: lost.length });
                    const closes = lost.length + 1;
                    expect(await readServerLostCommandCounts(cluster)).toMatchObject({
                        disconnects: closes,
                        cleanups: closes,
                        disconnectsOfAnyStatus: closes,
                        cleanupsOfAnyStatus: closes
                    });
                    await expectSessionsClosedAtLapse(cluster, [...lost.slice(1), late], lapsedAtEpochMs);
                    await expectPresenceClosedAtLapse(cluster, lost.slice(1), lapsedAtEpochMs);
                    await expectReconnectedUnderC(cluster, reconnected);
                    await expectSurvivorsUntouched(cluster, survivors);
                    expect(await readPostgresHeldGenerations(cluster.setupSql, b.holderId)).toEqual([]);
                    expect(observations.failures).toEqual([]);
                    expect(observations.absentHolderIds).not.toContain(b.holderId);
                }
                finally {
                    await polls.stop();
                }
            });
        },
        600_000
    );
});

async function withLostHolderCluster(test: (cluster: LostHolderCluster) => Promise<void>): Promise<void> {
    const databaseUrl = requirePostgresDatabaseUrl();
    const setupSql = await createRuntimeStatePostgresSql(databaseUrl, 4);
    const runId = crypto.randomUUID();
    // Each instance has its own pool, as each API process has.
    const holders = await Promise.all(['a', 'b', 'c'].map(async () => ({
        holderId: crypto.randomUUID(),
        sql: await createRuntimeStatePostgresSql(databaseUrl, 8)
    })));
    const holderIds = holders.map((holder) => holder.holderId);
    try {
        const atEpochMs = await readDatabaseEpochMs(setupSql);
        const [a, b, c] = holders.map((holder) => createInstance({ ...holder, atEpochMs }));
        if (a === undefined || b === undefined || c === undefined) {
            throw new Error('Expected three instances');
        }
        for (const holderId of holderIds) {
            const registered = await new PSqlRtcTopologyDeliveryRepository(setupSql).registerStream({ streamId: holderId, leaseDurationMs: LIVE_LEASE_MS });
            expect(registered.status).toBe('registered');
        }
        await test({
            runId,
            setupSql,
            scope: { applicationId: 'lost-ws-connection-holder-closes-test', workspaceId: runId },
            atEpochMs,
            a,
            b,
            c,
            requestIdFor: createPostgresTestRequestIdFactory(runId)
        });
    }
    finally {
        await deletePostgresRunRows(setupSql, runId);
        await setupSql`delete from rtc_topology_delivery_stream where stream_id = any(${holderIds}::uuid[])`;
        expect(await readPostgresRunRowCounts(setupSql, runId)).toEqual(NO_POSTGRES_RUN_ROWS);
        await Promise.all([setupSql, ...holders.map((holder) => holder.sql)].map(async (sql) => await sql.end()));
    }
}

interface RunSockets {
    /** B's sockets; the first of them reconnected through C before B is lost, as `reconnected`. */
    readonly lost: readonly HeldSocket[];
    readonly survivors: readonly HeldSocket[];
    readonly reconnected: HeldSocket;
}

/** Every socket of the run connected through its holder, each with its presence in both rooms. */
async function connectRunSockets(cluster: LostHolderCluster): Promise<RunSockets> {
    const lost = toHeldSockets(cluster, 'player', LOST_HOLDER_SESSIONS);
    const survivors = [
        ...toHeldSockets(cluster, 'survivor-a', SURVIVOR_HOLDER_SESSIONS),
        ...toHeldSockets(cluster, 'survivor-c', SURVIVOR_HOLDER_SESSIONS)
    ];
    const [reconnecting] = lost;
    if (reconnecting === undefined) {
        throw new Error('Expected a socket to reconnect');
    }
    const reconnected = toReconnectedSocket(reconnecting);
    await seedRooms(cluster, [...lost, ...survivors]);
    await connectThrough(cluster, cluster.b, lost);
    await connectThrough(cluster, cluster.a, survivors.slice(0, SURVIVOR_HOLDER_SESSIONS));
    await connectThrough(cluster, cluster.c, [...survivors.slice(SURVIVOR_HOLDER_SESSIONS), reconnected]);
    return { lost, survivors, reconnected };
}

/** One API process: its holder id is its stream, and its connects read holder leases as the API reads them. */
function createInstance(input: Readonly<{ holderId: string; sql: PostgresSql; atEpochMs: number; }>): LostHolderInstance {
    return {
        holderId: input.holderId,
        sql: input.sql,
        runtime: createPostgresAppInboxWorkerRuntime({
            sql: input.sql,
            serviceId: `lost-holder-${input.holderId}`,
            atEpochMs: input.atEpochMs,
            newLaneConcurrency: 8,
            newLaneHeldRows: undefined,
            holderLeases: createApiV1WsConnectionHolderLeases(input.sql),
            trace: createPostgresAppInboxWorkerTrace()
        })
    };
}

function toHeldSockets(cluster: LostHolderCluster, name: string, count: number): readonly HeldSocket[] {
    return Array.from({ length: count }, (_unused, index) => toHeldSocket(cluster, `${name}-${index}`));
}

/** A principal's one login and its first socket, opened when the run began. */
function toHeldSocket(cluster: LostHolderCluster, principalId: string): HeldSocket {
    return {
        authSession: {
            clientId: principalId,
            username: principalId,
            sessionId: `${principalId}-${cluster.runId}`,
            accessToken: `${principalId}-lost-holder-token`,
            issuedAtEpochMs: cluster.atEpochMs - 1_000,
            expiresAtEpochMs: cluster.atEpochMs + 60 * 60 * 1_000
        },
        generationId: `${principalId}-generation-1`,
        connectedAtEpochMs: cluster.atEpochMs
    };
}

function toReconnectedSocket(socket: HeldSocket): HeldSocket {
    return {
        ...socket,
        generationId: socket.generationId.replace(/-1$/, '-2'),
        connectedAtEpochMs: socket.connectedAtEpochMs + RECONNECT_AFTER_SOCKET_MS
    };
}

async function seedRooms(cluster: LostHolderCluster, sockets: readonly HeldSocket[]): Promise<void> {
    for (const groupId of ROOM_IDS) {
        await seedGroup({
            sql: cluster.setupSql,
            groupRef: { ...cluster.scope, groupId },
            maxMembers: null,
            activeMemberIds: sockets.map((socket) => socket.authSession.clientId),
            atEpochMs: cluster.atEpochMs,
            requestIdFor: (semanticId) => cluster.requestIdFor(`${groupId}-${semanticId}`)
        });
    }
}

/** Each socket's connect through the instance, then its presence in both rooms, a batch at a time. */
async function connectThrough(
    cluster: LostHolderCluster,
    instance: LostHolderInstance,
    sockets: readonly HeldSocket[]
): Promise<void> {
    for (let start = 0; start < sockets.length; start += CONNECT_BATCH_SIZE) {
        const batch = sockets.slice(start, start + CONNECT_BATCH_SIZE);
        const connects = await Promise.all(batch.map(async (socket) => await toSocketConnect(cluster, instance, socket)));
        const results = await instance.runtime.runUntilAllCompletion(connects);
        expect(results.map((result) => result.right?.status)).toEqual(batch.map(() => 'ok'));
        // One room at a time: a session's presence in two rooms shares its principal's rows, so they would conflict.
        for (const groupId of ROOM_IDS) {
            const presences = batch.map((socket) => toPresenceConnect(cluster, instance, { socket, groupId }));
            for (const result of await instance.runtime.runUntilAllCompletion(presences)) {
                expect(unwrapAppInboxResult(result)).not.toMatchObject({ status: 'inactive' });
            }
        }
    }
}

async function toSocketConnect(cluster: LostHolderCluster, instance: LostHolderInstance, socket: HeldSocket) {
    await instance.runtime.authSessions.putSession(socket.authSession);
    const ticketDigest = await putAuthorisedWsTestTicket(instance.runtime.authSessions, socket.authSession, `${socket.generationId}-${cluster.runId}`);
    return async () =>
        await instance.runtime.client.writeAuthorisedWsClientConnect({
            authSession: socket.authSession,
            generationId: socket.generationId,
            ticketDigest,
            holderId: instance.holderId,
            traceId: 'trace-lost-ws-connection-holder-closes',
            input: { ...cluster.scope, clientInstanceId: 'browser', connectedAtEpochMs: socket.connectedAtEpochMs }
        });
}

function toPresenceConnect(
    cluster: LostHolderCluster,
    instance: LostHolderInstance,
    { socket, groupId }: Readonly<{ socket: HeldSocket; groupId: string; }>
) {
    const connectedAtEpochMs = socket.connectedAtEpochMs + PRESENCE_AFTER_SOCKET_MS;
    const command = toPresenceConnectCommand({
        runtime: instance.runtime,
        groupRef: { ...cluster.scope, groupId },
        authority: socket.authSession,
        generationId: `${socket.generationId}-presence`,
        connectionGenerationId: socket.generationId,
        connectedAtEpochMs,
        expiresAtEpochMs: connectedAtEpochMs + PRESENCE_LEASE_MS,
        requestId: cluster.requestIdFor(`${groupId}-presence-${socket.generationId}`)
    });
    return async () => await instance.runtime.group.processAuthenticatedGroupEntryUntilCompletion(command.enqueue, socket.authSession);
}

/**
 * A connect the lost instance accepted and whose fence read its lease live before it was lost, committed only now:
 * its runtime reads every holder live, as that read did.
 */
async function connectLate(cluster: LostHolderCluster, socket: HeldSocket): Promise<void> {
    const late: LostHolderInstance = {
        ...cluster.b,
        runtime: createPostgresAppInboxWorkerRuntime({
            sql: cluster.b.sql,
            serviceId: `lost-holder-late-${cluster.b.holderId}`,
            atEpochMs: cluster.atEpochMs,
            newLaneHeldRows: undefined,
            trace: createPostgresAppInboxWorkerTrace()
        })
    };
    const result = await late.runtime.runUntilCompletion(await toSocketConnect(cluster, late, socket));
    expect(result.right?.status).toBe('ok');
    expect(await readPostgresHeldGenerations(cluster.setupSql, cluster.b.holderId)).toEqual([socket.generationId]);
}

/** A survivor's poll, wired as the API wires it but polling every 200 ms. */
function startSurvivorPoll(instance: LostHolderInstance, observations: SurvivorObservations): () => Promise<void> {
    return startLostWsConnectionHolderReconciliation({
        records: createWsConnectionHolderRecordReader({ repository: new PSqlRuntimeStateRepository(instance.sql), nowMs: Date.now }),
        leases: createApiV1WsConnectionHolderLeases(instance.sql),
        ownHolderId: instance.holderId,
        closes: { groupStateInboxService: instance.runtime.group, appClientInboxService: instance.runtime.client },
        timers: createDefaultBackgroundTimers(),
        intervalMs: POLL_INTERVAL_MS,
        onAbsentHolder: (holderId) => observations.absentHolderIds.push(holderId),
        onFailure: (error) => observations.failures.push(error)
    });
}

/** Both survivors' polls, which a phase stops while it needs B's records to stay as they are. */
interface SurvivorPolls {
    start(): void;
    /** Resolves once each poll's pass in flight has settled; a stopped poll can be started again. */
    stop(): Promise<void>;
}

function createSurvivorPolls(survivors: readonly LostHolderInstance[], observations: SurvivorObservations): SurvivorPolls {
    let running: readonly (() => Promise<void>)[] = [];
    return {
        start: () => {
            running = survivors.map((survivor) => startSurvivorPoll(survivor, observations));
        },
        stop: async () => {
            const stopping = running;
            running = [];
            await Promise.all(stopping.map(async (stop) => await stop()));
        }
    };
}

/**
 * A connect B accepted before it was lost commits only past the retirement floor. With no survivor polling, its record
 * is written and keeps B's stream through a retirement run; once a survivor's poll has closed it, B's stream retires.
 */
async function expectLateRecordHoldsLostStream(
    cluster: LostHolderCluster,
    polls: SurvivorPolls,
    { lapsedAtEpochMs, closedBefore }: Readonly<{ lapsedAtEpochMs: number; closedBefore: number; }>
): Promise<HeldSocket> {
    const { a, b, c } = cluster;
    await waitForDatabaseClock(cluster.setupSql, lapsedAtEpochMs + RETIRE_AFTER_LAPSE_MS);
    const late = toHeldSocket(cluster, 'late-0');
    await polls.stop();
    await connectLate(cluster, late);
    await retireLapsedStreams(cluster.setupSql);
    expect(await readRemainingStreams(cluster)).toEqual([a.holderId, b.holderId, c.holderId]);

    polls.start();
    const closedLate = waitForServerLostCloses(cluster, closedBefore + 1);
    await Promise.all([a.runtime.dequeueUntilSettled(closedLate), c.runtime.dequeueUntilSettled(closedLate)]);
    await retireLapsedStreams(cluster.setupSql);
    expect(await readRemainingStreams(cluster)).toEqual([a.holderId, c.holderId]);
    return late;
}

/** The instant B lapsed at, from the first lease read that finds it lapsed. */
async function readFirstLapse(cluster: LostHolderCluster): Promise<number> {
    const leases = createApiV1WsConnectionHolderLeases(cluster.setupSql);
    for (let attempt = 0; attempt < 400; attempt += 1) {
        const [lease] = await leases.readHolderLeases([cluster.b.holderId]);
        if (lease?.state === 'lapsed') {
            return lease.lapsedAtEpochMs;
        }
        await waitMs(25);
    }
    throw new Error('The lost instance never lapsed');
}

/**
 * Resolves at the database instant both commands of the given number of server-lost closes have completed and B holds
 * no record, failing once the loss bound has passed. One entry per command key holds both survivors' enqueues of one
 * close, so the counts are once each.
 */
async function waitForServerLostCloses(cluster: LostHolderCluster, closes: number): Promise<number> {
    const deadline = Date.now() + WS_CONNECTION_HOLDER_LOSS_BOUND_MS;
    let completed = await readServerLostCommandCounts(cluster);
    while (Date.now() < deadline) {
        if (completed.disconnects > closes || completed.cleanups > closes) {
            throw new Error(`More server-lost commands completed than closes: ${JSON.stringify(completed)}`);
        }
        if (
            completed.disconnects === closes && completed.cleanups === closes &&
            (await readPostgresHeldGenerations(cluster.setupSql, cluster.b.holderId)).length === 0
        ) {
            return completed.atEpochMs;
        }
        await waitMs(20);
        completed = await readServerLostCommandCounts(cluster);
    }
    throw new Error(`The ${closes} server-lost closes did not complete: ${JSON.stringify(completed)}`);
}

/** The run's server-lost commands: those completed, and every stored entry whatever its status. */
interface ServerLostCommandCounts {
    readonly disconnects: number;
    readonly cleanups: number;
    readonly disconnectsOfAnyStatus: number;
    readonly cleanupsOfAnyStatus: number;
    readonly atEpochMs: number;
}

/** A long key is stored as a sanitised prefix and a hash, so a command is found by the type and ids its message names. */
async function readServerLostCommandCounts(cluster: LostHolderCluster): Promise<ServerLostCommandCounts> {
    const [row] = await cluster.setupSql<ServerLostCommandCounts[]>`
        select count(*) filter (where ri_resource like '%CLIENT_AUTHORISED_WS_DISCONNECT%' and ri_status = 'COMPLETED')::int
                 as disconnects,
               count(*) filter (where ri_resource like '%GROUP_PRESENCE_SESSION_CLEANUP%' and ri_status = 'COMPLETED')::int
                 as cleanups,
               count(*) filter (where ri_resource like '%CLIENT_AUTHORISED_WS_DISCONNECT%')::int as "disconnectsOfAnyStatus",
               count(*) filter (where ri_resource like '%GROUP_PRESENCE_SESSION_CLEANUP%')::int as "cleanupsOfAnyStatus",
               floor(extract(epoch from clock_timestamp()) * 1000)::double precision as "atEpochMs"
        from resource_inbox
        where ri_type_id = 'APP_INBOX'
          and ri_resource like ${`%${cluster.runId}%`} and ri_resource like ${`%:${SERVER_LOST}%`}
    `;
    if (row === undefined) {
        throw new Error('The server-lost command count returned no row');
    }
    return row;
}

/** Each closed login's session ended once, as server-lost at the lapse, with one session-disconnected event. */
async function expectSessionsClosedAtLapse(
    cluster: LostHolderCluster,
    closed: readonly HeldSocket[],
    lapsedAtEpochMs: number
): Promise<void> {
    const sessionIds = closed.map((socket) => socket.authSession.sessionId);
    const sessions = await readClientSessions(cluster);
    expect(sessionIds.map((sessionId) => toClosedState(sessions.get(sessionId))))
        .toEqual(sessionIds.map(() => toServerLostState(lapsedAtEpochMs)));
    const events = await readClientDisconnectedEventCounts(cluster);
    expect(sessionIds.map((sessionId) => events.get(sessionId) ?? 0)).toEqual(sessionIds.map(() => 1));
}

/**
 * Each closed socket's presence in each room ended with it at the lapse, as server-lost. A cleanup's event names no
 * session, so each room's count of session-disconnected events, one per ended row, shows that each row ended once and
 * no other did.
 */
async function expectPresenceClosedAtLapse(
    cluster: LostHolderCluster,
    closed: readonly HeldSocket[],
    lapsedAtEpochMs: number
): Promise<void> {
    const sessionIds = closed.map((socket) => socket.authSession.sessionId);
    const expected = ROOM_IDS.flatMap((groupId) =>
        sessionIds.map((sessionId) =>
            toPresenceRow({ groupId, sessionId, status: 'disconnected', disconnectedAtEpochMs: lapsedAtEpochMs, disconnectReason: SERVER_LOST })
        )
    );
    const presence = await readPresenceSessions(cluster, sessionIds);
    expect(presence.map(toPresenceRow).toSorted()).toEqual(expected.toSorted());
    for (const groupId of ROOM_IDS) {
        expect(await readGroupDisconnectedEventCount(cluster, groupId)).toBe(closed.length);
    }
}

type ClosedState = Pick<ClientSession, 'status' | 'disconnectedAtEpochMs' | 'disconnectReason'>;

function toServerLostState(lapsedAtEpochMs: number): ClosedState {
    return { status: 'disconnected', disconnectedAtEpochMs: lapsedAtEpochMs, disconnectReason: SERVER_LOST };
}

/** One room's presence of one session, compared as a whole row. */
function toPresenceRow(
    row: Pick<GroupPresenceSession, 'groupId' | 'sessionId' | 'status' | 'disconnectedAtEpochMs' | 'disconnectReason'>
): string {
    return JSON.stringify([row.groupId, row.sessionId, row.status, row.disconnectedAtEpochMs, row.disconnectReason]);
}

/** The login that reconnected through C before B was lost keeps its new socket, C's record of it and its presence. */
async function expectReconnectedUnderC(cluster: LostHolderCluster, reconnected: HeldSocket): Promise<void> {
    const { sessionId } = reconnected.authSession;
    expect((await readClientSessions(cluster)).get(sessionId)).toMatchObject({ status: 'active', generationId: reconnected.generationId });
    expect(await readPostgresHeldGenerations(cluster.setupSql, cluster.c.holderId)).toContain(reconnected.generationId);
    expect((await readPresenceSessions(cluster, [sessionId])).map((session) => [session.groupId, session.status, session.connectionGenerationId]))
        .toEqual(expect.arrayContaining(ROOM_IDS.map((groupId) => [groupId, 'active', reconnected.generationId])));
    expect((await readClientDisconnectedEventCounts(cluster)).get(sessionId)).toBeUndefined();
}

/** A's and C's own sockets are still open, held and present. */
async function expectSurvivorsUntouched(cluster: LostHolderCluster, survivors: readonly HeldSocket[]): Promise<void> {
    const sessions = await readClientSessions(cluster);
    expect(survivors.map((socket) => sessions.get(socket.authSession.sessionId)?.status)).toEqual(survivors.map(() => 'active'));
    const held = [
        ...await readPostgresHeldGenerations(cluster.setupSql, cluster.a.holderId),
        ...await readPostgresHeldGenerations(cluster.setupSql, cluster.c.holderId)
    ];
    expect(held).toEqual(expect.arrayContaining(survivors.map((socket) => socket.generationId)));
    const presence = await readPresenceSessions(cluster, survivors.map((socket) => socket.authSession.sessionId));
    expect(presence.map((session) => session.status)).toEqual(survivors.flatMap(() => ROOM_IDS.map(() => 'active')));
}

function toClosedState(session: ClosedState | undefined): ClosedState | undefined {
    return session === undefined
        ? undefined
        : { status: session.status, disconnectedAtEpochMs: session.disconnectedAtEpochMs, disconnectReason: session.disconnectReason };
}

async function readClientSessions(cluster: LostHolderCluster): Promise<ReadonlyMap<string, ClientSession>> {
    const rows = await cluster.setupSql<{ store_value: string; }[]>`
        select store_value from runtime_state_store
        where store_namespace = ${CLIENT_STATE_SESSIONS_NAMESPACE} and store_key like ${`%${cluster.runId}%`}
    `;
    const sessions = rows.map((row) => JSON.parse(row.store_value) as ClientSession);
    return new Map(sessions.map((session) => [session.sessionId, session]));
}

async function readPresenceSessions(cluster: LostHolderCluster, sessionIds: readonly string[]): Promise<readonly GroupPresenceSession[]> {
    return await toGroupStateRepository(cluster.setupSql).listPresenceSessionsForSessionIds(sessionIds);
}

async function readClientDisconnectedEventCounts(cluster: LostHolderCluster): Promise<ReadonlyMap<string, number>> {
    const rows = await cluster.setupSql<{ session_id: string; events: number; }[]>`
        select session_id, count(*)::int as events from client_state_events
        where application_id = ${cluster.scope.applicationId} and workspace_key like ${`%${cluster.runId}%`}
          and event_type = 'session-disconnected'
        group by session_id
    `;
    return new Map(rows.map((row) => [row.session_id, row.events]));
}

async function readGroupDisconnectedEventCount(cluster: LostHolderCluster, groupId: string): Promise<number> {
    const groupRef: GroupRef = { ...cluster.scope, groupId };
    const events = await toGroupStateRepository(cluster.setupSql).listEvents(groupRef);
    return events.filter((event) => event.eventType === 'session-disconnected').length;
}

function toGroupStateRepository(sql: PSqlSql): GroupStateRepository {
    return new GroupStateRepository(new PSqlRuntimeStateRepository(sql), new PSqlGroupStateEventRepository(sql));
}

async function retireLapsedStreams(sql: PSqlSql): Promise<void> {
    const replay = new PSqlRtcTopologyReplayRepository(sql);
    const retirement = {
        ...API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT,
        retireAfterLapseMs: RETIRE_AFTER_LAPSE_MS,
        pageSize: RTC_TOPOLOGY_REPLAY_COMPACTION_PAGE_SIZE
    };
    while ((await replay.retireEmptyStreams(retirement)).deletedStreamCount === RTC_TOPOLOGY_REPLAY_COMPACTION_PAGE_SIZE) {
        // Another run's lapsed streams fill the page; B may be on the next one.
    }
}

async function readRemainingStreams(cluster: LostHolderCluster): Promise<readonly string[]> {
    const streamIds = [cluster.a.holderId, cluster.b.holderId, cluster.c.holderId];
    const rows = await cluster.setupSql<{ stream_id: string; }[]>`
        select stream_id::text from rtc_topology_delivery_stream where stream_id = any(${streamIds}::uuid[])
    `;
    const remaining = new Set(rows.map((row) => row.stream_id));
    return streamIds.filter((streamId) => remaining.has(streamId));
}

async function readDatabaseEpochMs(sql: PSqlSql): Promise<number> {
    const [row] = await sql<{ epoch_ms: number; }[]>`select floor(extract(epoch from clock_timestamp()) * 1000)::double precision as epoch_ms`;
    if (row === undefined) {
        throw new Error('The database clock read returned no row');
    }
    return row.epoch_ms;
}

async function waitForDatabaseClock(sql: PSqlSql, epochMs: number): Promise<void> {
    while (await readDatabaseEpochMs(sql) <= epochMs) {
        await waitMs(50);
    }
}

function waitMs(delayMs: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, delayMs));
}
