import { describe, expect, it } from 'vitest';

import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';
import { readRtcTopologyDeliveryStreamLinkPeers } from '@shared-server/rallar-system/topology/replay/postgres/read-rtc-topology-delivery-stream-link-peers.ts';

import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

describe('the link peers read from the RTC topology delivery stream leases', () => {
    postgresIt('are the other streams whose lease is valid and whose row carries an address', async () => {
        const sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
        const streams = new PSqlRtcTopologyDeliveryRepository(sql);
        const [own, peer, lapsed, addressless] = [0, 1, 2, 3].map(() => crypto.randomUUID()) as [string, string, string, string];
        const mine = (rows: ReadonlyArray<{ streamId: string; }>) => rows.filter((row) => [own, peer, lapsed, addressless].includes(row.streamId));
        try {
            await streams.registerStream({ streamId: own, leaseDurationMs: 60_000, linkAddress: 'wss://10.0.0.1:8443' });
            await streams.registerStream({ streamId: peer, leaseDurationMs: 60_000, linkAddress: 'wss://10.0.0.2:8443' });
            await streams.registerStream({ streamId: lapsed, leaseDurationMs: 1, linkAddress: 'wss://10.0.0.3:8443' });
            await streams.registerStream({ streamId: addressless, leaseDurationMs: 60_000 });
            await sql`select pg_sleep(0.01)`;

            expect(mine(await readRtcTopologyDeliveryStreamLinkPeers(sql, { ownStreamId: own }))).toEqual([
                { streamId: peer, address: 'wss://10.0.0.2:8443' }
            ]);
            expect(mine(await readRtcTopologyDeliveryStreamLinkPeers(sql, { ownStreamId: peer }))).toEqual([
                { streamId: own, address: 'wss://10.0.0.1:8443' }
            ]);
        }
        finally {
            await sql`delete from rtc_topology_delivery_stream where stream_id = any(${[own, peer, lapsed, addressless]}::uuid[])`;
            await sql.end();
        }
    });
});
