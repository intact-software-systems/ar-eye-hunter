import type { PSqlSql } from '../../../../postgres/p-sql-sql.ts';
import { assertRtcTopologyDeliveryStreamId } from '../delivery/rtc-topology-delivery-validation.ts';

export interface RtcTopologyDeliveryStreamLinkPeer {
    readonly streamId: string;
    /** The address the peer's process published at its registration (D1267). */
    readonly address: string;
}

interface LinkPeerRow {
    readonly stream_id: string;
    readonly link_address: string;
}

/**
 * The other API processes a replica link may be held with: the streams whose lease has not expired by the
 * database's clock and whose row carries a link address. Of the rows with one address only the newest is a peer: one
 * process listens at an address, so a process that registered with it later has replaced the others, whose leases
 * have yet to expire. A read only; nothing here writes.
 */
export async function readRtcTopologyDeliveryStreamLinkPeers(
    sql: PSqlSql,
    input: { readonly ownStreamId: string; }
): Promise<readonly RtcTopologyDeliveryStreamLinkPeer[]> {
    assertRtcTopologyDeliveryStreamId(input.ownStreamId);
    const rows = await sql<LinkPeerRow[]>`
        select stream_id::text as stream_id, link_address
        from (
            select distinct on (link_address) stream_id, link_address
            from rtc_topology_delivery_stream
            where lease_expires_at > clock_timestamp()
              and link_address is not null
            order by link_address, created_at desc
        ) as newest
        where stream_id <> ${input.ownStreamId}
        order by stream_id
    `;
    return rows.map((row) => ({ streamId: row.stream_id, address: row.link_address }));
}
