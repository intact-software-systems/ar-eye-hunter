import { describe, expect, it } from 'vitest';

import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';
import { readRtcTopologyDeliveryStreamLeases } from '@shared-server/rallar-system/topology/replay/postgres/read-rtc-topology-delivery-stream-leases.ts';

import {
    describeRtcTopologyDeliveryStreamLeaseContract,
    describeRtcTopologyDeliveryStreamLeaseDatabaseClock
} from '../../rallar-system/topology/replay/delivery/test-support/rtc-topology-delivery-stream-lease-contract.ts';
import { describeRtcTopologyDeliveryStreamRetirementContract } from '../../rallar-system/topology/replay/delivery/test-support/rtc-topology-delivery-stream-retirement-contract.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

describe('RTC topology delivery stream lease on PostgreSQL', () => {
    const store = {
        test: postgresIt,
        openStore: async () => {
            const sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
            return { sql, close: async () => await sql.end() };
        }
    };

    describeRtcTopologyDeliveryStreamLeaseContract(store);
    describeRtcTopologyDeliveryStreamLeaseDatabaseClock(store);
    describeRtcTopologyDeliveryStreamRetirementContract(store);

    postgresIt('refuses a renewal queued behind a row lock until after expiry', async () => {
        const sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 2);
        const streamId = crypto.randomUUID();
        const streams = new PSqlRtcTopologyDeliveryRepository(sql);
        try {
            await streams.registerStream({ streamId, leaseDurationMs: 1_000 });
            const { renewal } = await sql.begin(async (transaction) => {
                await transaction`select stream_id from rtc_topology_delivery_stream where stream_id = ${streamId} for update`;
                const renewal = streams.renewStreamLease({ streamId, leaseDurationMs: 120_000 });
                await expect.poll(async () => {
                    const [wait] = await transaction<Array<{ blocked: boolean; }>>`
                        select exists (
                            select from pg_locks
                            where pg_backend_pid() = any(pg_blocking_pids(pid))
                        ) as blocked
                    `;
                    return wait?.blocked;
                }).toBe(true);
                await transaction`select pg_sleep(1)`;
                return { renewal };
            });
            expect(await renewal).toEqual({ status: 'lease-lost' });
            expect(await readRtcTopologyDeliveryStreamLeases(sql, [streamId], 0)).toMatchObject([{ state: 'lapsed' }]);
        }
        finally {
            await sql`delete from rtc_topology_delivery_stream where stream_id = ${streamId}`;
            await sql.end();
        }
    });

    postgresIt('defers loss while a successful renewal is waiting to commit', async () => {
        const sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 2);
        const streamId = crypto.randomUUID();
        try {
            await new PSqlRtcTopologyDeliveryRepository(sql).registerStream({ streamId, leaseDurationMs: 1_000 });
            await sql.begin(async (transaction) => {
                const streams = new PSqlRtcTopologyDeliveryRepository(transaction);
                const renewal = await streams.renewStreamLease({ streamId, leaseDurationMs: 120_000 });
                expect(renewal.status).toBe('renewed');
                await transaction`select pg_sleep(1)`;
                expect(await readRtcTopologyDeliveryStreamLeases(sql, [streamId], 0)).toEqual([{ streamId, state: 'lapsing' }]);
            });
            expect(await readRtcTopologyDeliveryStreamLeases(sql, [streamId], 0)).toEqual([{ streamId, state: 'live' }]);
        }
        finally {
            await sql`delete from rtc_topology_delivery_stream where stream_id = ${streamId}`;
            await sql.end();
        }
    });
});
