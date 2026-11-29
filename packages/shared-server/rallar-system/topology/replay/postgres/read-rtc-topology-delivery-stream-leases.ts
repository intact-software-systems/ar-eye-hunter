import type { PSqlSql } from '../../../../postgres/p-sql-sql.ts';
import type { RtcTopologyDeliveryStreamLease } from '../delivery/rtc-topology-delivery-contracts.ts';
import { assertRtcTopologyDeliveryStreamId } from '../delivery/rtc-topology-delivery-validation.ts';

interface StreamLeaseRow {
    readonly stream_id: string;
    readonly state: RtcTopologyDeliveryStreamLease['state'];
    readonly lapsed_at_epoch_ms: number | null;
}

/**
 * The streams' leases in the order of their ids, by one statement on one database instant. `live` is the renewal's
 * own predicate, so a stream read live could still renew at that instant and one read otherwise never can again. A
 * renewal racing the expiry commits within its one statement, so a stream is `lapsed` only once the margin has passed
 * since its expiry; it is `lapsing` before that.
 */
export async function readRtcTopologyDeliveryStreamLeases(
    sql: PSqlSql,
    streamIds: readonly string[],
    lapseMarginMs: number
): Promise<readonly RtcTopologyDeliveryStreamLease[]> {
    streamIds.forEach(assertRtcTopologyDeliveryStreamId);
    if (!Number.isSafeInteger(lapseMarginMs) || lapseMarginMs < 0) {
        throw new RangeError('RTC topology delivery stream lapse margin must be a non-negative safe integer');
    }
    const rows = await sql<StreamLeaseRow[]>`
        with database_clock as materialized (
          select clock_timestamp() as now
        )
        select
          requested.stream_id::text as stream_id,
          case
            when stream.stream_id is null then 'absent'
            when stream.lease_expires_at > database_clock.now then 'live'
            when stream.lease_expires_at >
                 database_clock.now - ${lapseMarginMs} * interval '1 millisecond' then 'lapsing'
            else 'lapsed'
          end as state,
          floor(extract(epoch from stream.lease_expires_at) * 1000)::double precision as lapsed_at_epoch_ms
        from unnest(${streamIds}::uuid[]) with ordinality as requested(stream_id, position)
        cross join database_clock
        left join rtc_topology_delivery_stream as stream
          on stream.stream_id = requested.stream_id
        order by requested.position
    `;
    return streamIds.map((streamId, index) => toStreamLease(streamId, rows[index]));
}

function toStreamLease(streamId: string, row: StreamLeaseRow | undefined): RtcTopologyDeliveryStreamLease {
    if (row?.stream_id !== streamId.toLowerCase()) {
        throw new TypeError(`RTC topology delivery stream lease read did not answer stream ${streamId} in its place`);
    }
    if (row.state !== 'lapsed') {
        return { streamId, state: row.state };
    }
    if (row.lapsed_at_epoch_ms === null) {
        throw new TypeError(`RTC topology delivery stream ${streamId} read lapsed without its expiry`);
    }
    return { streamId, state: 'lapsed', lapsedAtEpochMs: Number(row.lapsed_at_epoch_ms) };
}
