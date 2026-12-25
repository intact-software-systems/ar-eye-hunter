import { describe, expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { RTC_TOPOLOGY_REPLAY_COMPACTION_PAGE_SIZE } from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-policy.ts';
import { PSqlRtcTopologyReplayRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-repository.ts';

import { API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT } from '../../../../../apps/api-v1/src/composition/create-api-v1-ws-connection-holder-leases.ts';
import {
    expectHeldSocketsUntouched,
    expectPresenceClosedAtLapse,
    expectReconnectedUnder,
    expectSessionsClosedAtLapse,
    readServerLostCommandCounts,
    waitForServerLostCloses
} from './test-support/lost-ws-connection-holder-close-expectations.ts';
import {
    CONNECT_COMPLETION_WAIT_MS,
    createLostHolderPolls,
    loseHolder,
    readFirstLapse,
    registerHolderStream,
    sumStateWork,
    waitForDatabaseClock,
    withLostHolderCluster,
    type LostHolderCluster,
    type LostHolderPollObservations,
    type LostHolderPolls
} from './test-support/lost-ws-connection-holder-cluster.ts';
import {
    connectThrough,
    seedRooms,
    toHeldSocket,
    toHeldSockets,
    toReconnectedSocket,
    writeSocketConnectTicket,
    type HeldSocket
} from './test-support/lost-ws-connection-holder-sockets.ts';
import {
    createPostgresAppInboxWorkerRuntime,
    createPostgresAppInboxWorkerTrace
} from './test-support/postgres-app-inbox-worker-runtime.ts';
import { readPostgresHeldGenerations } from './test-support/read-postgres-held-generations.ts';
import type { PostgresStateWork } from './test-support/record-postgres-statements.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

/** The sockets the lost instance B holds; the first of them reconnects through C before B is lost. */
const LOST_HOLDER_SESSIONS = 1_000;
/** The sockets each survivor holds itself, which neither survivor may close. */
const SURVIVOR_HOLDER_SESSIONS = 2;
/**
 * The state work the survivors may spend on one of the lost sockets, all in the same two rooms (D1341). Measured: 23.0
 * statements, at most 2,591 rows and 562 stored values, the same with the closes four times slower.
 */
const CLOSE_STATE_WORK_BOUND: PostgresStateWork = { statements: 25, rows: 2_850, storedValues: 650 };
const RETIRE_AFTER_LAPSE_MS = 3_000;
/** A reconnect opens a new socket after the browser's first socket opened. */
const RECONNECT_AFTER_SOCKET_MS = 100;

type ThreeInstanceCluster = LostHolderCluster<'a' | 'b' | 'c'>;

describe('A lost server\'s sockets on PostgreSQL with three instances', () => {
    postgresIt(
        'closes every socket the lost instance held once, at its lapse and with bounded reads, and retires its stream only afterwards',
        async () => {
            await withLostHolderCluster({ applicationId: 'lost-ws-connection-holder-closes-test', instanceNames: ['a', 'b', 'c'] }, async (cluster) => {
                const { a, b, c } = cluster.instances;
                for (const instance of [a, b, c]) {
                    await registerHolderStream(cluster, instance);
                }
                const { lost, survivors, reconnected } = await connectRunSockets(cluster);
                const observations: LostHolderPollObservations = { failures: [], absentHolderIds: [] };
                const polls = createLostHolderPolls([a, c], observations);
                const workBefore = sumStateWork([a, c]);
                polls.start();
                try {
                    await loseHolder(cluster, b);
                    const closedAll = waitForServerLostCloses(cluster, { lost: b, closes: lost.length });
                    const [lapsedAtEpochMs] = await Promise.all([
                        readFirstLapse(cluster, b),
                        a.runtime.dequeueUntilSettled(closedAll),
                        c.runtime.dequeueUntilSettled(closedAll)
                    ]);
                    expectCloseWorkWithinBound(workBefore, sumStateWork([a, c]), lost.length);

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
                    await expectReconnectedUnder(cluster, c, reconnected);
                    await expectHeldSocketsUntouched(cluster, { holders: [a, c], sockets: survivors });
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

interface RunSockets {
    /** B's sockets; the first of them reconnected through C before B is lost, as `reconnected`. */
    readonly lost: readonly HeldSocket[];
    readonly survivors: readonly HeldSocket[];
    readonly reconnected: HeldSocket;
}

function expectCloseWorkWithinBound(before: PostgresStateWork, after: PostgresStateWork, closes: number): void {
    for (const kind of ['statements', 'rows', 'storedValues'] as const) {
        const perClose = (after[kind] - before[kind]) / closes;
        expect(perClose, `${kind} per close`).toBeGreaterThan(0);
        expect(perClose, `${kind} per close`).toBeLessThanOrEqual(CLOSE_STATE_WORK_BOUND[kind]);
    }
}

/** Every socket of the run connected through its holder, each with its presence in both rooms. */
async function connectRunSockets(cluster: ThreeInstanceCluster): Promise<RunSockets> {
    const { a, b, c } = cluster.instances;
    const lost = toHeldSockets(cluster, 'player', LOST_HOLDER_SESSIONS);
    const survivors = [
        ...toHeldSockets(cluster, 'survivor-a', SURVIVOR_HOLDER_SESSIONS),
        ...toHeldSockets(cluster, 'survivor-c', SURVIVOR_HOLDER_SESSIONS)
    ];
    const [reconnecting] = lost;
    if (reconnecting === undefined) {
        throw new Error('Expected a socket to reconnect');
    }
    const reconnected = toReconnectedSocket(reconnecting, reconnecting.connectedAtEpochMs + RECONNECT_AFTER_SOCKET_MS);
    await seedRooms(cluster, [...lost, ...survivors]);
    await connectThrough(cluster, b, lost);
    await connectThrough(cluster, a, survivors.slice(0, SURVIVOR_HOLDER_SESSIONS));
    await connectThrough(cluster, c, [...survivors.slice(SURVIVOR_HOLDER_SESSIONS), reconnected]);
    return { lost, survivors, reconnected };
}

/**
 * A connect the lost instance accepted and whose fence read its lease live before it was lost, committed only now:
 * its runtime reads every holder live, as that read did.
 */
async function connectLate(cluster: ThreeInstanceCluster, socket: HeldSocket): Promise<void> {
    const { b } = cluster.instances;
    const late = {
        ...b,
        runtime: createPostgresAppInboxWorkerRuntime({
            sql: b.sql,
            serviceId: `lost-holder-late-${b.holderId}`,
            atEpochMs: cluster.atEpochMs,
            newLaneHeldRows: undefined,
            completionWaitMs: CONNECT_COMPLETION_WAIT_MS,
            trace: createPostgresAppInboxWorkerTrace()
        })
    };
    const result = await late.runtime.runUntilCompletion(await writeSocketConnectTicket(cluster, late, socket));
    expect(result.right?.status).toBe('ok');
    expect(await readPostgresHeldGenerations(cluster.setupSql, b.holderId)).toEqual([socket.generationId]);
}

/**
 * A connect B accepted before it was lost commits only past the retirement floor. With no survivor polling, its record
 * is written and keeps B's stream through a retirement run; once a survivor's poll has closed it, B's stream retires.
 */
async function expectLateRecordHoldsLostStream(
    cluster: ThreeInstanceCluster,
    polls: LostHolderPolls,
    { lapsedAtEpochMs, closedBefore }: Readonly<{ lapsedAtEpochMs: number; closedBefore: number; }>
): Promise<HeldSocket> {
    const { a, b, c } = cluster.instances;
    await waitForDatabaseClock(cluster.setupSql, lapsedAtEpochMs + RETIRE_AFTER_LAPSE_MS);
    const late = toHeldSocket(cluster, 'late-0');
    await polls.stop();
    await connectLate(cluster, late);
    await retireLapsedStreams(cluster.setupSql);
    expect(await readRemainingStreams(cluster)).toEqual([a.holderId, b.holderId, c.holderId]);

    polls.start();
    const closedLate = waitForServerLostCloses(cluster, { lost: b, closes: closedBefore + 1 });
    await Promise.all([a.runtime.dequeueUntilSettled(closedLate), c.runtime.dequeueUntilSettled(closedLate)]);
    await retireLapsedStreams(cluster.setupSql);
    expect(await readRemainingStreams(cluster)).toEqual([a.holderId, c.holderId]);
    return late;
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

async function readRemainingStreams(cluster: ThreeInstanceCluster): Promise<readonly string[]> {
    const { a, b, c } = cluster.instances;
    const streamIds = [a.holderId, b.holderId, c.holderId];
    const rows = await cluster.setupSql<{ stream_id: string; }[]>`
        select stream_id::text from rtc_topology_delivery_stream where stream_id = any(${streamIds}::uuid[])
    `;
    const remaining = new Set(rows.map((row) => row.stream_id));
    return streamIds.filter((streamId) => remaining.has(streamId));
}
