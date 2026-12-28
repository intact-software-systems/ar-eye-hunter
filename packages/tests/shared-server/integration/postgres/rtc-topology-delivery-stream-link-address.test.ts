import { describe, expect, it } from 'vitest';

import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';

import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

/**
 * The one write outside AppInbox that D1267 approves: the registration insert, at process start, may carry the
 * process's link address. Nothing else may write the column.
 */
describe('the link address on an RTC topology delivery stream\'s lease row', () => {
    postgresIt('is written by the registration, and by nothing after it', async () => {
        const sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
        const streamId = crypto.randomUUID();
        const streams = new PSqlRtcTopologyDeliveryRepository(sql);
        const readAddress = async () =>
            (await sql<Array<{ link_address: string | null; }>>`
                select link_address from rtc_topology_delivery_stream where stream_id = ${streamId}
            `)[0]?.link_address;
        try {
            await streams.registerStream({ streamId, leaseDurationMs: 60_000, linkAddress: 'wss://10.0.0.2:8443' });
            expect(await readAddress()).toBe('wss://10.0.0.2:8443');

            await streams.registerStream({ streamId, leaseDurationMs: 60_000, linkAddress: 'wss://10.0.0.9:8443' });
            await streams.renewStreamLease({ streamId, leaseDurationMs: 60_000 });
            expect(await readAddress()).toBe('wss://10.0.0.2:8443');
        }
        finally {
            await sql`delete from rtc_topology_delivery_stream where stream_id = ${streamId}`;
            await sql.end();
        }
    });

    postgresIt('is null for a process that has no link address', async () => {
        const sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
        const streamId = crypto.randomUUID();
        try {
            await new PSqlRtcTopologyDeliveryRepository(sql).registerStream({ streamId, leaseDurationMs: 60_000 });
            expect(
                await sql`select link_address from rtc_topology_delivery_stream where stream_id = ${streamId}`
            ).toEqual([{ link_address: null }]);
        }
        finally {
            await sql`delete from rtc_topology_delivery_stream where stream_id = ${streamId}`;
            await sql.end();
        }
    });

    postgresIt('is a nullable text column in the migrated schema', async () => {
        const sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
        try {
            expect(
                await sql`
                    select data_type, is_nullable, column_default
                    from information_schema.columns
                    where table_schema = current_schema()
                      and table_name = 'rtc_topology_delivery_stream'
                      and column_name = 'link_address'
                `
            ).toEqual([{ data_type: 'text', is_nullable: 'YES', column_default: null }]);
        }
        finally {
            await sql.end();
        }
    });
});
