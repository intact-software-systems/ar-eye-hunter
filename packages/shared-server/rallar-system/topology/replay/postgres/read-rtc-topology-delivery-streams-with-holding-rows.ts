import { PSqlFragment } from '../../../../postgres/p-sql-fragment.ts';
import type { PSqlSql } from '../../../../postgres/p-sql-sql.ts';
import type { RtcTopologyReplayStreamHoldingRows } from '../consumer/rtc-topology-replay-contracts.ts';

/** Every stream, live or lapsed, that a live holding row names: one bounded key-range probe per stream row. */
export async function readRtcTopologyDeliveryStreamsWithHoldingRows(
    sql: PSqlSql,
    holdingRows: RtcTopologyReplayStreamHoldingRows
): Promise<readonly string[]> {
    const statement = PSqlFragment.of`
      select stream.stream_id::text as stream_id
      from rtc_topology_delivery_stream as stream
      where ${toLiveHoldingRowPredicate(holdingRows)}
    `;
    const rows = await sql<Readonly<{ stream_id: string; }>[]>(...statement.toStatement());
    return rows.map((row) => row.stream_id);
}

/** True for the row of the statement's `stream` alias while a live holding row names it. */
export function toLiveHoldingRowPredicate(holdingRows: RtcTopologyReplayStreamHoldingRows): PSqlFragment<string> {
    return PSqlFragment.of`exists (
              select 1
              from runtime_state_store as holding
              where holding.store_namespace = ${holdingRows.namespace}
                and holding.store_key collate "C" >=
                    ${holdingRows.keyPrefixBeforeStreamId} || stream.stream_id::text ||
                    ${holdingRows.keyPrefixAfterStreamId}
                and holding.store_key collate "C" <
                    ${holdingRows.keyPrefixBeforeStreamId} || stream.stream_id::text ||
                    ${holdingRows.keyPrefixEndAfterStreamId}
                and holding.expire_at_ts > clock_timestamp()
            )`;
}
