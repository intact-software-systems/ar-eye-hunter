import { PSqlFragment } from '../../../../postgres/p-sql-fragment.ts';
import type { PSqlSql } from '../../../../postgres/p-sql-sql.ts';
import type { RtcTopologyReplayStreamHoldingRows } from '../consumer/rtc-topology-replay-contracts.ts';

export interface RtcTopologyStreamHoldingRow {
    readonly streamId: string;
    readonly storeKey: string;
}

/** Every live holding row whose stream row exists, the stream live or lapsed: one bounded key-range probe per stream row. */
export async function readRtcTopologyStreamHoldingRows(
    sql: PSqlSql,
    holdingRows: RtcTopologyReplayStreamHoldingRows
): Promise<readonly RtcTopologyStreamHoldingRow[]> {
    const statement = PSqlFragment.of`
      select stream.stream_id::text as stream_id, held.store_key
      from rtc_topology_delivery_stream as stream
      cross join lateral (${toLiveHoldingRows(holdingRows)}) as held
    `;
    const rows = await sql<Readonly<{ stream_id: string; store_key: string; }>[]>(...statement.toStatement());
    return rows.map((row) => ({ streamId: row.stream_id, storeKey: row.store_key }));
}

/** True for the row of the statement's `stream` alias while a live holding row names it. */
export function toLiveHoldingRowPredicate(holdingRows: RtcTopologyReplayStreamHoldingRows): PSqlFragment<string> {
    return PSqlFragment.of`exists (${toLiveHoldingRows(holdingRows)})`;
}

function toLiveHoldingRows(holdingRows: RtcTopologyReplayStreamHoldingRows): PSqlFragment<string> {
    return PSqlFragment.of`
              select holding.store_key
              from runtime_state_store as holding
              where holding.store_namespace = ${holdingRows.namespace}
                and holding.store_key collate "C" >=
                    ${holdingRows.keyPrefixBeforeStreamId} || stream.stream_id::text ||
                    ${holdingRows.keyPrefixAfterStreamId}
                and holding.store_key collate "C" <
                    ${holdingRows.keyPrefixBeforeStreamId} || stream.stream_id::text ||
                    ${holdingRows.keyPrefixEndAfterStreamId}
                and holding.expire_at_ts > clock_timestamp()`;
}
