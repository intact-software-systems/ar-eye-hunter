import { describe, expect, it } from 'vitest';

import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';
import { readRtcTopologyDeliveryStreamLinkPeers } from '@shared-server/rallar-system/topology/replay/postgres/read-rtc-topology-delivery-stream-link-peers.ts';

import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

describe('the link peers read from the RTC topology delivery stream leases', () => {
    /** Runs `test` with stream ids of its own, and reads of the peers that show only those. */
    async function withStreams(
        test: (streams: {
            readonly ids: readonly string[];
            register(streamId: string, linkAddress?: string, leaseDurationMs?: number): Promise<void>;
            readPeersOf(ownStreamId: string): Promise<ReadonlyArray<{ readonly streamId: string; readonly address: string; }>>;
        }) => Promise<void>
    ): Promise<void> {
        const sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
        const repository = new PSqlRtcTopologyDeliveryRepository(sql);
        const ids: readonly string[] = Array.from({ length: 4 }, () => crypto.randomUUID());
        try {
            await test({
                ids,
                register: async (streamId, linkAddress, leaseDurationMs = 60_000) => {
                    await repository.registerStream({ streamId, leaseDurationMs, ...(linkAddress === undefined ? {} : { linkAddress }) });
                    // The next row is newer, and a lease of 1 ms has expired.
                    await sql`select pg_sleep(0.01)`;
                },
                readPeersOf: async (ownStreamId) =>
                    (await readRtcTopologyDeliveryStreamLinkPeers(sql, { ownStreamId })).filter(({ streamId }) => ids.includes(streamId))
            });
        }
        finally {
            await sql`delete from rtc_topology_delivery_stream where stream_id = any(${ids}::uuid[])`;
            await sql.end();
        }
    }

    postgresIt('are the other streams whose lease is valid and whose row carries an address', async () => {
        await withStreams(async ({ ids, register, readPeersOf }) => {
            const [own, peer, lapsed, addressless] = ids as [string, string, string, string];
            await register(own, 'wss://10.0.0.1:8443');
            await register(peer, 'wss://10.0.0.2:8443');
            await register(lapsed, 'wss://10.0.0.3:8443', 1);
            await register(addressless);

            expect(await readPeersOf(own)).toEqual([{ streamId: peer, address: 'wss://10.0.0.2:8443' }]);
            expect(await readPeersOf(peer)).toEqual([{ streamId: own, address: 'wss://10.0.0.1:8443' }]);
        });
    });

    postgresIt('are, of the streams with a valid lease at one address, the newest: the others were replaced there', async () => {
        await withStreams(async ({ ids, register, readPeersOf }) => {
            const [replaced, own, peerReplaced, peer] = ids as [string, string, string, string];
            await register(replaced, 'wss://10.0.0.1:8443');
            await register(peerReplaced, 'wss://10.0.0.2:8443');
            await register(own, 'wss://10.0.0.1:8443');
            expect(await readPeersOf(own)).toEqual([{ streamId: peerReplaced, address: 'wss://10.0.0.2:8443' }]);

            await register(peer, 'wss://10.0.0.2:8443');
            expect(await readPeersOf(own)).toEqual([{ streamId: peer, address: 'wss://10.0.0.2:8443' }]);
        });
    });

    postgresIt('are not hidden by a newer stream at the address whose lease has expired', async () => {
        await withStreams(async ({ ids, register, readPeersOf }) => {
            const [own, peer, lapsed] = ids as [string, string, string, string];
            await register(own, 'wss://10.0.0.1:8443');
            await register(peer, 'wss://10.0.0.2:8443');
            await register(lapsed, 'wss://10.0.0.2:8443', 1);

            expect(await readPeersOf(own)).toEqual([{ streamId: peer, address: 'wss://10.0.0.2:8443' }]);
        });
    });
});
