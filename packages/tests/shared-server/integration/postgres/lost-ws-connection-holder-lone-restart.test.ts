import { describe, expect, it } from 'vitest';

import { WS_CONNECTION_HOLDER_LOSS_BOUND_MS } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-loss-bound.ts';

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

/** The sockets the lost instance A holds; in the late replacement the first of them reconnects through B. */
const LOST_HOLDER_SESSIONS = 20;
/** The sockets the replacement B holds itself, which it may not close. */
const REPLACEMENT_HOLDER_SESSIONS = 2;
/** How long past A's lapse, on the database clock, the late replacement starts: until then no instance polls. */
const REPLACEMENT_AFTER_LAPSE_MS = 3_000;
/**
 * A replacement that starts after the lapse finds A lapsed on its first pass, which runs at its start, so it stores
 * every close's two commands there. The bound is two poll intervals, for a first pass that fails, plus 3 s for the
 * pass's reads and enqueues on a loaded machine. AppInbox runs the stored commands at its own pace, which a busy
 * machine stretched past 19 s for these 20 sockets, so their completion is held only to the loss bound.
 */
const FIRST_PASSES_STORE_BOUND_MS = 2 * POLL_INTERVAL_MS + 3_000;

type LoneRestartCluster = LostHolderCluster<'a' | 'b'>;

describe('A lone server\'s restart on PostgreSQL', () => {
    postgresIt(
        'a replacement started after the lost server lapsed closes its sockets once on its first passes, dated at the lapse',
        async () => {
            await withLoneRestartCluster(async (cluster) => {
                const { a, b } = cluster.instances;
                const { lost, own } = await connectLostSockets(cluster);
                await loseHolder(cluster, a);
                const lapsedAtEpochMs = await readFirstLapse(cluster, a);
                await waitForDatabaseClock(cluster.setupSql, lapsedAtEpochMs + REPLACEMENT_AFTER_LAPSE_MS);

                await registerHolderStream(cluster, b);
                const [reconnecting] = lost;
                if (reconnecting === undefined) {
                    throw new Error('Expected a socket to reconnect');
                }
                const reconnected = toReconnectedSocket(reconnecting, await readDatabaseEpochMs(cluster.setupSql));
                await connectThrough(cluster, b, [...own, reconnected]);
                const observations: LostHolderPollObservations = { failures: [], absentHolderIds: [] };
                const polls = createLostHolderPolls([b], observations);
                const pollStartedAtEpochMs = await readDatabaseEpochMs(cluster.setupSql);
                expect(pollStartedAtEpochMs - lapsedAtEpochMs).toBeGreaterThan(REPLACEMENT_AFTER_LAPSE_MS);
                polls.start();
                try {
                    const closedAll = waitForServerLostCloses(cluster, { lost: a, closes: lost.length });
                    const [storedAtEpochMs, lastClosedAtEpochMs] = await Promise.all([
                        readServerLostClosesStoredAt(cluster, lost.length),
                        b.runtime.dequeueUntilSettled(closedAll)
                    ]);
                    expect(storedAtEpochMs - pollStartedAtEpochMs).toBeLessThan(FIRST_PASSES_STORE_BOUND_MS);
                    expect(lastClosedAtEpochMs - pollStartedAtEpochMs).toBeLessThan(WS_CONNECTION_HOLDER_LOSS_BOUND_MS);

                    await expectLostSocketsClosedOnce(cluster, { closed: lost.slice(1), closes: lost.length, lapsedAtEpochMs });
                    await expectReconnectedUnder(cluster, b, reconnected);
                    await expectReplacementUntouched(cluster, own, observations);
                }
                finally {
                    await polls.stop();
                }
            });
        },
        120_000
    );

    postgresIt(
        'a replacement polling while the lost server\'s lease is live closes nothing until the lapse, then its sockets once within the bound',
        async () => {
            await withLoneRestartCluster(async (cluster) => {
                const { a, b } = cluster.instances;
                const { lost, own } = await connectLostSockets(cluster);
                await registerHolderStream(cluster, b);
                await connectThrough(cluster, b, own);
                await loseHolder(cluster, a);
                const observations: LostHolderPollObservations = { failures: [], absentHolderIds: [] };
                const polls = createLostHolderPolls([b], observations);
                polls.start();
                try {
                    const closedAll = waitForServerLostCloses(cluster, { lost: a, closes: lost.length });
                    const [lapse, lastClosedAtEpochMs] = await Promise.all([
                        readLapseAfterNoCloses(cluster, a),
                        b.runtime.dequeueUntilSettled(closedAll)
                    ]);
                    expect(lapse.statesBefore).toEqual(expect.arrayContaining(['live', 'lapsing']));
                    expect(lastClosedAtEpochMs - lapse.lapsedAtEpochMs).toBeLessThan(WS_CONNECTION_HOLDER_LOSS_BOUND_MS);

                    await expectLostSocketsClosedOnce(cluster, { closed: lost, closes: lost.length, lapsedAtEpochMs: lapse.lapsedAtEpochMs });
                    await expectReplacementUntouched(cluster, own, observations);
                }
                finally {
                    await polls.stop();
                }
            });
        },
        120_000
    );
});

interface LostHolderLapse {
    readonly lapsedAtEpochMs: number;
    /** Each state the lost holder's lease read before it read lapsed, every one after a count that found no close. */
    readonly statesBefore: readonly string[];
}

/** Only A's stream is registered: B's process has not started. */
async function withLoneRestartCluster(test: (cluster: LoneRestartCluster) => Promise<void>): Promise<void> {
    await withLostHolderCluster({ applicationId: 'lost-ws-connection-holder-lone-restart-test', instanceNames: ['a', 'b'] }, async (cluster) => {
        await registerHolderStream(cluster, cluster.instances.a);
        await test(cluster);
    });
}

/** A's sockets connected through A, each with its presence in both rooms; B's own sockets are seeded, not connected. */
async function connectLostSockets(
    cluster: LoneRestartCluster
): Promise<Readonly<{ lost: readonly HeldSocket[]; own: readonly HeldSocket[]; }>> {
    const lost = toHeldSockets(cluster, 'player', LOST_HOLDER_SESSIONS);
    const own = toHeldSockets(cluster, 'replacement', REPLACEMENT_HOLDER_SESSIONS);
    await seedRooms(cluster, [...lost, ...own]);
    await connectThrough(cluster, cluster.instances.a, lost);
    return { lost, own };
}

/**
 * The lost holder's lapse, from the first lease read that finds it lapsed. Each read before it follows a count of the
 * run's server-lost commands: a close is enqueued only after a read found the lease lapsed, so one counted before a
 * read that found it live or lapsing would be a close before the lapse.
 */
async function readLapseAfterNoCloses(run: LostHolderRun, lost: LostHolderInstance): Promise<LostHolderLapse> {
    const leases = createApiV1WsConnectionHolderLeases(run.setupSql);
    const statesBefore: string[] = [];
    for (let attempt = 0; attempt < 400; attempt += 1) {
        const counts = await readServerLostCommandCounts(run);
        const [lease] = await leases.readHolderLeases([lost.holderId]);
        if (lease === undefined) {
            throw new Error('The lease read returned no lease');
        }
        if (lease.state === 'lapsed') {
            return { lapsedAtEpochMs: lease.lapsedAtEpochMs, statesBefore };
        }
        expect(counts, `server-lost commands while the lost holder read ${lease.state}`)
            .toMatchObject({ disconnectsOfAnyStatus: 0, cleanupsOfAnyStatus: 0 });
        statesBefore.push(lease.state);
        await waitMs(25);
    }
    throw new Error('The lost instance never lapsed');
}

/** The database instant both commands of every close are stored, whatever their status: what the poll's passes write. */
async function readServerLostClosesStoredAt(run: LostHolderRun, closes: number): Promise<number> {
    const deadline = Date.now() + WS_CONNECTION_HOLDER_LOSS_BOUND_MS;
    while (Date.now() < deadline) {
        const counts = await readServerLostCommandCounts(run);
        if (counts.disconnectsOfAnyStatus >= closes && counts.cleanupsOfAnyStatus >= closes) {
            return counts.atEpochMs;
        }
        await waitMs(20);
    }
    throw new Error(`The ${closes} server-lost closes were not stored`);
}

/** Each of A's generations closed once as server-lost at A's lapse; the closed sockets are those whose login did not move. */
async function expectLostSocketsClosedOnce(
    run: LostHolderRun,
    { closed, closes, lapsedAtEpochMs }: Readonly<{ closed: readonly HeldSocket[]; closes: number; lapsedAtEpochMs: number; }>
): Promise<void> {
    expect(await readServerLostCommandCounts(run)).toMatchObject({
        disconnects: closes,
        cleanups: closes,
        disconnectsOfAnyStatus: closes,
        cleanupsOfAnyStatus: closes
    });
    await expectSessionsClosedAtLapse(run, closed, lapsedAtEpochMs);
    await expectPresenceClosedAtLapse(run, closed, lapsedAtEpochMs);
}

/** B's own sockets stay open, held and present, its lease stays live, and its poll neither failed nor found a holder absent. */
async function expectReplacementUntouched(
    cluster: LoneRestartCluster,
    own: readonly HeldSocket[],
    observations: LostHolderPollObservations
): Promise<void> {
    const { a, b } = cluster.instances;
    await expectHeldSocketsUntouched(cluster, { holders: [b], sockets: own });
    expect(await readPostgresHeldGenerations(cluster.setupSql, a.holderId)).toEqual([]);
    expect(await createApiV1WsConnectionHolderLeases(cluster.setupSql).readHolderLeases([b.holderId])).toEqual([{ holderId: b.holderId, state: 'live' }]);
    expect(observations.failures).toEqual([]);
    expect(observations.absentHolderIds).toEqual([]);
}
