import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import {
    WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS,
    type WsConnectionHolderLease,
    type WsConnectionHolderLeaseReader
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';
import type { RtcTopologyDeliveryStreamLease } from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-contracts.ts';
import { readRtcTopologyDeliveryStreamLeases } from '@shared-server/rallar-system/topology/replay/postgres/read-rtc-topology-delivery-stream-leases.ts';

/**
 * A connection holder is the process whose topology delivery stream the holder id names, so its liveness lease is
 * that stream's lease: one lease and one fence. This composition is the only place that knows both features.
 */
export function createApiV1WsConnectionHolderLeases(database: PSqlSql): WsConnectionHolderLeaseReader {
    return {
        readHolderLeases: async (holderIds) =>
            (await readRtcTopologyDeliveryStreamLeases(database, holderIds, WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS))
                .map(toWsConnectionHolderLease)
    };
}

function toWsConnectionHolderLease(streamLease: RtcTopologyDeliveryStreamLease): WsConnectionHolderLease {
    const holderId = streamLease.streamId;
    return streamLease.state === 'lapsed'
        ? { holderId, state: 'lapsed', lapsedAtEpochMs: streamLease.lapsedAtEpochMs }
        : { holderId, state: streamLease.state };
}
