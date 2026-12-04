import { describe, expect, it } from 'vitest';

import { RTC_TOPOLOGY_REPLAY_COMPACTION_PAGE_SIZE } from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-policy.ts';
import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';
import { PSqlRtcTopologyReplayRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-repository.ts';
import { API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT } from '../../../../../apps/api-v1/src/composition/create-api-v1-ws-connection-holder-leases.ts';

import { createPostgresSql, type PostgresSql } from '../../rallar-system/topology/concurrency/postgres-topology-concurrency-fixtures.ts';
import { lapseTestRtcTopologyDeliveryStream } from '../../rallar-system/topology/replay/delivery/test-support/rtc-topology-delivery-stream-lease-contract.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
const PAST_FLOOR_SECONDS = API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT.retireAfterLapseMs / 1_000 + 10;
const BLOCKED_WAIT_DEADLINE_MS = 10_000;

type CursorInsert = 'initializeConsumer' | 'discoverPublishers';

type Settled =
    | Readonly<{ status: 'fulfilled'; }>
    | Readonly<{ status: 'rejected'; code: string | undefined; message: string; }>;

/**
 * A consumer's cursor insert reads the stream rows at its statement's start and checks each cursor's foreign key at
 * the statement's end. A maintenance run that retires one of those streams in between commits first. A held duplicate
 * on a second publisher's cursor stalls the insert in between, so the order is fixed without timing.
 */
describe('Postgres RTC topology replay cursor insert against stream retirement', () => {
    for (const insert of ['initializeConsumer', 'discoverPublishers'] as const) {
        postgresIt(`${insert} completes when a run retires a stream between its read and its foreign-key check`, async () => {
            await withConnections(async (connections) => {
                const outcome = await runInterleaving(connections, insert);

                expect(outcome.retiredBeforeCheck).toBe(true);
                expect(outcome.settled).toEqual({ status: 'fulfilled' });
            });
        }, 30_000);
    }
});

interface Connections {
    readonly consumer: PostgresSql;
    readonly holder: PostgresSql;
    readonly maintenance: PostgresSql;
    readonly control: PostgresSql;
    readonly streamIds: string[];
}

interface InterleavingOutcome {
    readonly retiredBeforeCheck: boolean;
    readonly settled: Settled;
}

async function runInterleaving(connections: Connections, insert: CursorInsert): Promise<InterleavingOutcome> {
    const { consumer, holder, maintenance, control, streamIds } = connections;
    const [consumerStream, blockingPublisher, retiredPublisher] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    streamIds.push(consumerStream, blockingPublisher, retiredPublisher);
    const streams = new PSqlRtcTopologyDeliveryRepository(control);
    for (const streamId of streamIds) {
        await streams.registerStream({ streamId, leaseDurationMs: 60_000 });
    }
    await lapseTestRtcTopologyDeliveryStream(control, retiredPublisher, PAST_FLOOR_SECONDS);

    const hold = holdDuplicateCursor(holder, consumerStream, blockingPublisher);
    let settled: Promise<Settled> | undefined;
    try {
        const holderPid = await hold.pid;
        const replay = new PSqlRtcTopologyReplayRepository(consumer);
        settled = toSettled(replay[insert]({ consumerStreamId: consumerStream }));
        await waitUntilBlockedBy(control, holderPid);

        await new PSqlRtcTopologyReplayRepository(maintenance).retireEmptyStreams({
            ...API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT,
            pageSize: RTC_TOPOLOGY_REPLAY_COMPACTION_PAGE_SIZE
        });
        const retiredBeforeCheck = !(await readStreamExists(control, retiredPublisher));
        hold.rollBack();
        await hold.done;
        return { retiredBeforeCheck, settled: await settled };
    }
    finally {
        // An open holder keeps key-share locks that would stall the cleanup's stream delete and hide the real error.
        hold.rollBack();
        await Promise.allSettled([hold.done, settled]);
    }
}

interface HeldCursor {
    readonly pid: Promise<number>;
    readonly done: Promise<void>;
    rollBack(): void;
}

class HeldCursorRollback extends Error {}

/** Inserts the consumer's cursor on the blocking publisher in a transaction it keeps open until rolled back. */
function holdDuplicateCursor(sql: PostgresSql, consumerStream: string, blockingPublisher: string): HeldCursor {
    const pid = Promise.withResolvers<number>();
    const released = Promise.withResolvers<void>();
    const transaction = sql.begin(async (transactionSql) => {
        await transactionSql`
            insert into rtc_topology_replay_cursor (consumer_stream_id, publisher_stream_id, last_processed_sequence)
            values (${consumerStream}, ${blockingPublisher}, 0)
        `;
        const [row] = await transactionSql<Array<{ pid: number; }>>`select pg_backend_pid() as pid`;
        pid.resolve(row!.pid);
        await released.promise;
        throw new HeldCursorRollback();
    });
    transaction.catch(pid.reject);
    return { pid: pid.promise, done: awaitRolledBack(transaction), rollBack: () => released.resolve() };
}

async function awaitRolledBack<Result>(transaction: Promise<Result>): Promise<void> {
    try {
        await transaction;
    }
    catch (error) {
        if (!(error instanceof HeldCursorRollback)) {
            throw error;
        }
    }
}

async function waitUntilBlockedBy(sql: PostgresSql, holderPid: number): Promise<void> {
    const deadline = Date.now() + BLOCKED_WAIT_DEADLINE_MS;
    while (Date.now() < deadline) {
        const [row] = await sql<Array<{ blocked: boolean; }>>`
            select exists (
              select 1 from pg_stat_activity where ${holderPid}::int = any(pg_blocking_pids(pid))
            ) as blocked
        `;
        if (row!.blocked) {
            return;
        }
    }
    throw new Error(`No session waited on the held cursor of backend ${holderPid}`);
}

async function toSettled<Result>(attempt: Promise<Result>): Promise<Settled> {
    try {
        await attempt;
        return { status: 'fulfilled' };
    }
    catch (error) {
        const failure = error as Error & { code?: string; };
        return { status: 'rejected', code: failure.code, message: failure.message };
    }
}

async function readStreamExists(sql: PostgresSql, streamId: string): Promise<boolean> {
    const rows = await sql<Array<{ present: number; }>>`
        select 1 as present from rtc_topology_delivery_stream where stream_id = ${streamId}
    `;
    return rows.length > 0;
}

async function withConnections(run: (connections: Connections) => Promise<void>): Promise<void> {
    const databaseUrl = requireDatabaseUrl();
    const [consumer, holder, maintenance, control] = await Promise.all([
        createPostgresSql(databaseUrl),
        createPostgresSql(databaseUrl),
        createPostgresSql(databaseUrl),
        createPostgresSql(databaseUrl)
    ]);
    const streamIds: string[] = [];
    try {
        await run({ consumer, holder, maintenance, control, streamIds });
    }
    finally {
        if (streamIds.length > 0) {
            await control`
                delete from rtc_topology_replay_cursor
                where consumer_stream_id = any(${streamIds}::uuid[]) or publisher_stream_id = any(${streamIds}::uuid[])
            `;
            await control`delete from rtc_topology_delivery_stream where stream_id = any(${streamIds}::uuid[])`;
        }
        await Promise.all([consumer.end(), holder.end(), maintenance.end(), control.end()]);
    }
}

function requireDatabaseUrl(): string {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
        throw new Error('DATABASE_URL is required when Postgres integration is enabled');
    }
    return databaseUrl;
}
