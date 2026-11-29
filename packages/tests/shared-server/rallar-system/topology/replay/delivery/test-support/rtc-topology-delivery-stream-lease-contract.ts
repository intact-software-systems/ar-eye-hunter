import { expect, vi, type it } from 'vitest';

import { createPSqlCounterScope } from '@shared-server/postgres/create-p-sql-counter-scope.ts';
import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';
import { PSqlRtcTopologyReplayRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-repository.ts';
import { readRtcTopologyDeliveryStreamLeases } from '@shared-server/rallar-system/topology/replay/postgres/read-rtc-topology-delivery-stream-leases.ts';
import { API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT } from '../../../../../../../../apps/api-v1/src/composition/create-api-v1-ws-connection-holder-leases.ts';

const LIVE_LEASE_MS = 30_000;
/** Far wider than the reads and refused renewals a test makes, so a lapsing lease cannot lapse while it runs. */
const LAPSE_MARGIN_MS = 60_000;
const HOUR_MS = 3_600_000;
const LONG_LAPSED_AT = '2020-01-02T03:04:05.678Z';
const LONG_LAPSED_AT_EPOCH_MS = 1_577_934_245_678;

export interface RtcTopologyDeliveryStreamLeaseStore {
    readonly sql: PSqlSql;
    close(): Promise<void>;
}

export interface RtcTopologyDeliveryStreamLeaseContractInput {
    readonly test: typeof it | typeof it.skip;
    readonly openStore: () => Promise<RtcTopologyDeliveryStreamLeaseStore>;
}

/**
 * A stream's lease as the renewal judges it, and whether a lapse is past the margin a racing renewal commits within,
 * on PGlite and PostgreSQL alike.
 */
export function describeRtcTopologyDeliveryStreamLeaseContract(
    input: RtcTopologyDeliveryStreamLeaseContractInput
): void {
    input.test('reads live, lapsing inside the margin, lapsed at its instant past it, and absent', async () => {
        await withStreams(input, async ({ sql, live, lapsing, lapsed, longLapsed }) => {
            const never = crypto.randomUUID();

            expect(await readLeases(sql, [live, lapsing, lapsed.streamId, longLapsed, never])).toEqual([
                { streamId: live, state: 'live' },
                { streamId: lapsing, state: 'lapsing' },
                { streamId: lapsed.streamId, state: 'lapsed', lapsedAtEpochMs: lapsed.lapsedAtEpochMs },
                { streamId: longLapsed, state: 'lapsed', lapsedAtEpochMs: LONG_LAPSED_AT_EPOCH_MS },
                { streamId: never, state: 'absent' }
            ]);
        });
    });

    input.test('leaves a lapsing or lapsed lease as it was when its renewal is refused', async () => {
        await withStreams(input, async ({ sql, lapsing, lapsed }) => {
            const streams = new PSqlRtcTopologyDeliveryRepository(sql);
            const before = await readLeases(sql, [lapsing, lapsed.streamId]);

            for (const streamId of [lapsing, lapsed.streamId]) {
                expect(await streams.renewStreamLease({ streamId, leaseDurationMs: LIVE_LEASE_MS })).toEqual({
                    status: 'lease-lost'
                });
            }

            expect(await readLeases(sql, [lapsing, lapsed.streamId])).toEqual(before);
        });
    });

    input.test('answers several ids in their order with one statement', async () => {
        await withStreams(input, async ({ sql, live, lapsing, longLapsed }) => {
            const counted = createPSqlCounterScope(sql, { timesBeginWait: false });
            const ids = [longLapsed, live, lapsing];

            const leases = await readRtcTopologyDeliveryStreamLeases(counted, ids, LAPSE_MARGIN_MS);

            expect(leases.map((lease) => [lease.streamId, lease.state])).toEqual([
                [longLapsed, 'lapsed'],
                [live, 'live'],
                [lapsing, 'lapsing']
            ]);
            expect(counted.getExecutorCounters?.().statements).toBe(1);
        });
    });

    input.test('reads a lapsed empty stream absent once it is retired, and a live one live', async () => {
        await withStreams(input, async ({ sql, live, longLapsed }) => {
            await new PSqlRtcTopologyReplayRepository(sql).retireEmptyStreams({
                ...API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT,
                pageSize: 100
            });

            const remaining = await sql<Array<{ stream_id: string; }>>`
                select stream_id::text from rtc_topology_delivery_stream
                where stream_id = any(${[live, longLapsed]}::uuid[])
            `;
            expect(remaining.map((row) => row.stream_id)).toEqual([live]);
            expect(await readLeases(sql, [longLapsed, live])).toEqual([
                { streamId: longLapsed, state: 'absent' },
                { streamId: live, state: 'live' }
            ]);
        });
    });
}

/**
 * PGlite's database clock is the process clock it runs in, so only a separate server can tell a lease judged on the
 * process clock from one judged on the database's.
 */
export function describeRtcTopologyDeliveryStreamLeaseDatabaseClock(
    input: RtcTopologyDeliveryStreamLeaseContractInput
): void {
    input.test('judges the lease on the database clock, not the process clock', async () => {
        await withStreams(input, async ({ sql, live, lapsing }) => {
            const now = Date.now();
            const clock = vi.spyOn(Date, 'now');
            try {
                clock.mockReturnValue(now + HOUR_MS);
                expect((await readLeases(sql, [live]))[0]?.state).toBe('live');
                clock.mockReturnValue(now - HOUR_MS);
                expect((await readLeases(sql, [lapsing]))[0]?.state).toBe('lapsing');
            }
            finally {
                clock.mockRestore();
            }
        });
    });
}

/** Registers each stream with a live lease, as a process registers its own at start. */
export async function registerTestRtcTopologyDeliveryStreams(sql: PSqlSql, streamIds: readonly string[]): Promise<void> {
    const streams = new PSqlRtcTopologyDeliveryRepository(sql);
    for (const streamId of streamIds) {
        expect((await streams.registerStream({ streamId, leaseDurationMs: LIVE_LEASE_MS })).status).toBe('registered');
    }
}

/** Moves a stream's lease expiry the given seconds before the database clock; answers the instant it lapsed. */
export async function lapseTestRtcTopologyDeliveryStream(
    sql: PSqlSql,
    streamId: string,
    lapsedSecondsAgo: number
): Promise<number> {
    const [row] = await sql<Array<{ lease_expires_at: Date; }>>`
        update rtc_topology_delivery_stream
        set lease_expires_at = clock_timestamp() - make_interval(secs => ${lapsedSecondsAgo})
        where stream_id = ${streamId}
        returning lease_expires_at
    `;
    if (row === undefined) {
        throw new Error(`Expected the stream row of ${streamId}`);
    }
    return new Date(row.lease_expires_at).getTime();
}

interface LapsedStream {
    readonly streamId: string;
    readonly lapsedAtEpochMs: number;
}

interface LeaseStreams {
    readonly sql: PSqlSql;
    readonly live: string;
    /** Lapsed a second ago: well inside the margin. */
    readonly lapsing: string;
    /** Lapsed two minutes ago: well past the margin. */
    readonly lapsed: LapsedStream;
    readonly longLapsed: string;
}

async function readLeases(sql: PSqlSql, streamIds: readonly string[]) {
    return await readRtcTopologyDeliveryStreamLeases(sql, streamIds, LAPSE_MARGIN_MS);
}

async function withStreams(
    input: RtcTopologyDeliveryStreamLeaseContractInput,
    test: (streams: LeaseStreams) => Promise<void>
): Promise<void> {
    const store = await input.openStore();
    const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    const [live, lapsing, lapsed, longLapsed] = ids as [string, string, string, string];
    try {
        await registerTestRtcTopologyDeliveryStreams(store.sql, ids);
        await lapseTestRtcTopologyDeliveryStream(store.sql, lapsing, 1);
        const lapsedAtEpochMs = await lapseTestRtcTopologyDeliveryStream(store.sql, lapsed, 120);
        await store.sql`
            update rtc_topology_delivery_stream
            set lease_expires_at = ${LONG_LAPSED_AT}::timestamptz
            where stream_id = ${longLapsed}
        `;
        await test({ sql: store.sql, live, lapsing, lapsed: { streamId: lapsed, lapsedAtEpochMs }, longLapsed });
    }
    finally {
        await store.sql`delete from rtc_topology_delivery_stream where stream_id = any(${ids}::uuid[])`;
        await store.close();
    }
}
