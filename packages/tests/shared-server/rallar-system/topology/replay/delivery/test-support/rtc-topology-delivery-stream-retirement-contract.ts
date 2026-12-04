import { expect } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { toWsConnectionHolderRecordKey } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record.ts';
import { CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import {
    RTC_TOPOLOGY_REPLAY_ANTI_ENTROPY_INTERVAL_MS,
    RTC_TOPOLOGY_REPLAY_COMPACTION_PAGE_SIZE,
    RTC_TOPOLOGY_REPLAY_MAX_ENTRIES_PER_TURN,
    RTC_TOPOLOGY_REPLAY_MAX_PAGES_PER_TURN,
    RTC_TOPOLOGY_REPLAY_PAGE_SIZE
} from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-policy.ts';
import { RtcTopologyReplayService } from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-service.ts';
import { PSqlRtcTopologyReplayRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-repository.ts';
import { API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT } from '../../../../../../../../apps/api-v1/src/composition/create-api-v1-ws-connection-holder-leases.ts';
import {
    lapseTestRtcTopologyDeliveryStream,
    registerTestRtcTopologyDeliveryStreams,
    type RtcTopologyDeliveryStreamLeaseContractInput
} from './rtc-topology-delivery-stream-lease-contract.ts';

const FLOOR_SECONDS = API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT.retireAfterLapseMs / 1_000;
const PAST_FLOOR_SECONDS = FLOOR_SECONDS + 10;
const UNDER_FLOOR_SECONDS = FLOOR_SECONDS / 2;
const PAST_CAP_SECONDS = API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT.holderRetentionCapMs / 1_000 + 60;
/** The latest a connect the lapsed process accepted writes its record, measured from the lapse. */
const LATE_RECORD_SECONDS = 55;
const LIVE_RECORD_SECONDS = 3_600;

interface RetirementStreams {
    readonly sql: PSqlSql;
    readonly stream: string;
    /** Registered live; a test lapses it when it needs a second lapsed stream. */
    readonly other: string;
}

/**
 * A lapsed empty stream is retired only once its lapse is past the floor and no live record of its holder names it,
 * or once its lapse is past the cap whatever records remain; on PGlite and PostgreSQL alike, with the API's policy.
 */
export function describeRtcTopologyDeliveryStreamRetirementContract(
    input: RtcTopologyDeliveryStreamLeaseContractInput
): void {
    input.test('keeps a stream lapsed less than the floor and retires one lapsed past it', async () => {
        await withStreams(input, async ({ sql, stream: young, other: old }) => {
            await lapseTestRtcTopologyDeliveryStream(sql, young, UNDER_FLOOR_SECONDS);
            await lapseTestRtcTopologyDeliveryStream(sql, old, PAST_FLOOR_SECONDS);

            await retireStreams(sql);

            expect(await readRemainingStreams(sql, [young, old])).toEqual([young]);
        });
    });

    input.test('keeps a stream past the floor while a live record names it and retires it once it is gone', async () => {
        await withStreams(input, async ({ sql, stream: held }) => {
            await lapseTestRtcTopologyDeliveryStream(sql, held, PAST_FLOOR_SECONDS);
            const key = toHolderRecordKey(held);
            await writeRecord(sql, { namespace: CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE, key, expiresInSeconds: LIVE_RECORD_SECONDS });

            await retireStreams(sql);
            expect(await readRemainingStreams(sql, [held])).toEqual([held]);

            await deleteRecord(sql, key);
            await retireStreams(sql);
            expect(await readRemainingStreams(sql, [held])).toEqual([]);
        });
    });

    input.test('is not held by another holder, another namespace, or an expired record', async () => {
        await withStreams(input, async ({ sql, stream, other }) => {
            await lapseTestRtcTopologyDeliveryStream(sql, stream, PAST_FLOOR_SECONDS);
            await writeRecord(sql, {
                namespace: CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE,
                key: toHolderRecordKey(other),
                expiresInSeconds: LIVE_RECORD_SECONDS
            });
            await writeRecord(sql, {
                namespace: CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE,
                key: toHolderRecordKey(`${stream}x`),
                expiresInSeconds: LIVE_RECORD_SECONDS
            });
            await writeRecord(sql, {
                namespace: 'retirement-contract:other-namespace',
                key: toHolderRecordKey(stream),
                expiresInSeconds: LIVE_RECORD_SECONDS
            });
            await writeRecord(sql, {
                namespace: CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE,
                key: toHolderRecordKey(stream),
                expiresInSeconds: -1
            });

            await retireStreams(sql);

            expect(await readRemainingStreams(sql, [stream, other])).toEqual([other]);
        });
    });

    input.test('retires a stream lapsed past the cap despite a live record', async () => {
        await withStreams(input, async ({ sql, stream: stuck }) => {
            await lapseTestRtcTopologyDeliveryStream(sql, stuck, PAST_CAP_SECONDS);
            await writeRecord(sql, {
                namespace: CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE,
                key: toHolderRecordKey(stuck),
                expiresInSeconds: LIVE_RECORD_SECONDS
            });

            await retireStreams(sql);

            expect(await readRemainingStreams(sql, [stuck])).toEqual([]);
        });
    });

    input.test('keeps a stream whose late connect wrote its record after the lapse, inside the floor', async () => {
        await withStreams(input, async ({ sql, stream }) => {
            await lapseTestRtcTopologyDeliveryStream(sql, stream, LATE_RECORD_SECONDS);
            await retireStreams(sql);
            expect(await readRemainingStreams(sql, [stream])).toEqual([stream]);
            await writeRecord(sql, {
                namespace: CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE,
                key: toHolderRecordKey(stream),
                expiresInSeconds: LIVE_RECORD_SECONDS
            });

            await lapseTestRtcTopologyDeliveryStream(sql, stream, PAST_FLOOR_SECONDS);
            await retireStreams(sql);

            expect(await readRemainingStreams(sql, [stream])).toEqual([stream]);
        });
    });

    input.test('gives a retained stream a cursor on each discovery and releases it on each run until retired', async () => {
        await withStreams(input, async ({ sql, stream: publisher, other: consumer }) => {
            const replay = new PSqlRtcTopologyReplayRepository(sql);
            await lapseTestRtcTopologyDeliveryStream(sql, publisher, PAST_FLOOR_SECONDS);
            const key = toHolderRecordKey(publisher);
            await writeRecord(sql, { namespace: CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE, key, expiresInSeconds: LIVE_RECORD_SECONDS });

            for (let run = 0; run < 2; run += 1) {
                const cursors = await replay.discoverPublishers({ consumerStreamId: consumer });
                expect(cursors.map((cursor) => cursor.publisherStreamId)).toContain(publisher);
                await retireStreams(sql);
                expect(await readRemainingStreams(sql, [publisher])).toEqual([publisher]);
                expect(await readCursorPublishers(sql, consumer)).not.toContain(publisher);
            }

            await replay.discoverPublishers({ consumerStreamId: consumer });
            await deleteRecord(sql, key);
            await retireStreams(sql);

            expect(await readRemainingStreams(sql, [publisher])).toEqual([]);
            expect(await readCursorPublishers(sql, consumer)).not.toContain(publisher);
        });
    });

    input.test('starts a consumer whose cursor a run releases between its discovery and its capture', async () => {
        await withStreams(input, async ({ sql, stream: publisher, other: consumer }) => {
            await lapseTestRtcTopologyDeliveryStream(sql, publisher, UNDER_FLOOR_SECONDS);
            const replay = new PSqlRtcTopologyReplayRepository(sql);
            const service = new RtcTopologyReplayService({
                consumerStreamId: consumer,
                repository: {
                    initializeConsumer: (consumerInput) => replay.initializeConsumer(consumerInput),
                    discoverPublishers: async (consumerInput) => {
                        const cursors = await replay.discoverPublishers(consumerInput);
                        await retireStreams(sql);
                        return cursors;
                    },
                    capturePage: (pageInput) => replay.capturePage(pageInput),
                    compareAndSetCursor: (casInput) => replay.compareAndSetCursor(casInput)
                },
                entryHandler: { handle: async () => ({ status: 'delivered' }) },
                hydrateGap: async () => undefined,
                policy: {
                    antiEntropyIntervalMs: RTC_TOPOLOGY_REPLAY_ANTI_ENTROPY_INTERVAL_MS,
                    pageSize: RTC_TOPOLOGY_REPLAY_PAGE_SIZE,
                    maxPagesPerTurn: RTC_TOPOLOGY_REPLAY_MAX_PAGES_PER_TURN,
                    maxEntriesPerTurn: RTC_TOPOLOGY_REPLAY_MAX_ENTRIES_PER_TURN
                },
                scheduler: { nowMs: () => performance.now(), repeat: () => () => undefined, yield: async () => undefined },
                onHealthFailure: (error) => {
                    throw error;
                }
            });

            await expect(service.start()).resolves.toBeUndefined();
            expect(await readRemainingStreams(sql, [publisher])).toEqual([publisher]);
            await service.stop();
        });
    });

    input.test('answers released for a capture after a run released the cursor, and after a run retired the stream', async () => {
        await withStreams(input, async ({ sql, stream: publisher, other: consumer }) => {
            const replay = new PSqlRtcTopologyReplayRepository(sql);
            const capture = { consumerStreamId: consumer, publisherStreamId: publisher, pageSize: RTC_TOPOLOGY_REPLAY_PAGE_SIZE };

            await lapseTestRtcTopologyDeliveryStream(sql, publisher, UNDER_FLOOR_SECONDS);
            await replay.discoverPublishers({ consumerStreamId: consumer });
            await retireStreams(sql);
            await expect(replay.capturePage(capture)).resolves.toEqual({ status: 'released' });
            expect(await readRemainingStreams(sql, [publisher])).toEqual([publisher]);

            await lapseTestRtcTopologyDeliveryStream(sql, publisher, PAST_FLOOR_SECONDS);
            await replay.discoverPublishers({ consumerStreamId: consumer });
            await retireStreams(sql);
            expect(await readRemainingStreams(sql, [publisher])).toEqual([]);
            await expect(replay.capturePage(capture)).resolves.toEqual({ status: 'released' });
        });
    });
}

function toHolderRecordKey(holderId: string): string {
    return toWsConnectionHolderRecordKey({ holderId, sessionId: 'retirement-session', generationId: 'generation-1' });
}

async function retireStreams(sql: PSqlSql): Promise<void> {
    await new PSqlRtcTopologyReplayRepository(sql).retireEmptyStreams({
        ...API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT,
        pageSize: RTC_TOPOLOGY_REPLAY_COMPACTION_PAGE_SIZE
    });
}

interface RecordWrite {
    readonly namespace: string;
    readonly key: string;
    readonly expiresInSeconds: number;
}

async function writeRecord(sql: PSqlSql, record: RecordWrite): Promise<void> {
    await sql`
        insert into runtime_state_store (store_namespace, store_key, store_value, expire_at_ts, updated_ts, revision)
        values (
          ${record.namespace},
          ${record.key},
          '{}',
          clock_timestamp() + make_interval(secs => ${record.expiresInSeconds}),
          clock_timestamp(),
          0
        )
    `;
}

async function deleteRecord(sql: PSqlSql, key: string): Promise<void> {
    await sql`
        delete from runtime_state_store
        where store_namespace = ${CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE} and store_key = ${key}
    `;
}

async function readRemainingStreams(sql: PSqlSql, streamIds: readonly string[]): Promise<readonly string[]> {
    const rows = await sql<Array<{ stream_id: string; }>>`
        select stream_id::text from rtc_topology_delivery_stream
        where stream_id = any(${streamIds}::uuid[])
    `;
    const remaining = new Set(rows.map((row) => row.stream_id));
    return streamIds.filter((streamId) => remaining.has(streamId));
}

async function readCursorPublishers(sql: PSqlSql, consumerStreamId: string): Promise<readonly string[]> {
    const rows = await sql<Array<{ publisher_stream_id: string; }>>`
        select publisher_stream_id::text from rtc_topology_replay_cursor
        where consumer_stream_id = ${consumerStreamId}
    `;
    return rows.map((row) => row.publisher_stream_id);
}

async function withStreams(
    input: RtcTopologyDeliveryStreamLeaseContractInput,
    test: (streams: RetirementStreams) => Promise<void>
): Promise<void> {
    const store = await input.openStore();
    const stream = crypto.randomUUID();
    const other = crypto.randomUUID();
    const streamIds = [stream, other];
    const holderKeyPatterns = streamIds.map((streamId) => `holder=${streamId}%`);
    try {
        await registerTestRtcTopologyDeliveryStreams(store.sql, streamIds);
        await test({ sql: store.sql, stream, other });
    }
    finally {
        await store.sql`
            delete from rtc_topology_replay_cursor
            where consumer_stream_id = any(${streamIds}::uuid[]) or publisher_stream_id = any(${streamIds}::uuid[])
        `;
        await store.sql`delete from rtc_topology_delivery_stream where stream_id = any(${streamIds}::uuid[])`;
        await store.sql`delete from runtime_state_store where store_key like any(${holderKeyPatterns}::text[])`;
        await store.close();
    }
}
