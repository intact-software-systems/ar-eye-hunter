import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import {
    WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS,
    type WsConnectionHolderLease,
    type WsConnectionHolderLeaseReader
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';
import {
    toWsConnectionHolderSessionKeyInfix,
    WS_CONNECTION_HOLDERS_KEY_PREFIX
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record.ts';
import type { WsSessionHolderReader } from '@shared-server/rallar-system/client-state/connection-holder/ws-session-holder-reader.ts';
import { CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import type {
    RtcTopologyReplayStreamRetirementPolicy
} from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-contracts.ts';
import type { RtcTopologyDeliveryStreamLease } from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-contracts.ts';
import {
    RTC_TOPOLOGY_DELIVERY_STREAM_HOLDER_RETENTION_CAP_MS,
    RTC_TOPOLOGY_DELIVERY_STREAM_RETIRE_AFTER_LAPSE_MS
} from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts';
import { isRtcTopologyDeliveryStreamId } from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-validation.ts';
import { readRtcTopologyDeliveryStreamLeases } from '@shared-server/rallar-system/topology/replay/postgres/read-rtc-topology-delivery-stream-leases.ts';
import { readRtcTopologyStreamHoldingRows } from '@shared-server/rallar-system/topology/replay/postgres/read-rtc-topology-stream-holding-rows.ts';
import { readAbsentRuntimeStateKeys } from '@shared-server/runtime-state/postgres/read-absent-runtime-state-keys.ts';
import { toExclusivePrefixEnd } from '@shared-server/runtime-state/postgres/runtime-state-sql-values.ts';

/**
 * A holder's lease is its stream's row, so a lapsed stream is kept while a live record of that holder remains: the
 * lease reads `lapsed` until the survivors' poll has closed those records, never `absent` before.
 */
export const API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT: RtcTopologyReplayStreamRetirementPolicy = {
    retireAfterLapseMs: RTC_TOPOLOGY_DELIVERY_STREAM_RETIRE_AFTER_LAPSE_MS,
    holderRetentionCapMs: RTC_TOPOLOGY_DELIVERY_STREAM_HOLDER_RETENTION_CAP_MS,
    holdingRows: {
        namespace: CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE,
        keyPrefixBeforeStreamId: WS_CONNECTION_HOLDERS_KEY_PREFIX,
        keyPrefixAfterStreamId: ':',
        keyPrefixEndAfterStreamId: ';'
    }
};

/**
 * A connection holder is the process whose topology delivery stream the holder id names, so its liveness lease is
 * that stream's lease: one lease and one fence. This composition is the only place that knows both features, so it
 * also decides that a holder id no stream can have reads `absent` and is not read: one stored record with such an id
 * would otherwise fail every survivor's every pass.
 */
export function createApiV1WsConnectionHolderLeases(database: PSqlSql): WsConnectionHolderLeaseReader {
    return {
        readHolderLeases: async (holderIds) => await readApiV1WsConnectionHolderLeases(database, holderIds)
    };
}

/** A session's holders are the streams its records name: one statement over the few stream rows, each a key range. */
export function createApiV1WsSessionHolderReader(database: PSqlSql): WsSessionHolderReader {
    return {
        readSessionHolderRecords: async (sessionId) => {
            const sessionKeyInfix = toWsConnectionHolderSessionKeyInfix(sessionId);
            const rows = await readRtcTopologyStreamHoldingRows(database, {
                ...API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT.holdingRows,
                keyPrefixAfterStreamId: sessionKeyInfix,
                keyPrefixEndAfterStreamId: toExclusivePrefixEnd(sessionKeyInfix)
            });
            return rows.map((row) => ({ holderId: row.streamId, recordKey: row.storeKey }));
        },
        readDeletedRecordKeys: async (recordKeys) =>
            await readAbsentRuntimeStateKeys(database, CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE, recordKeys)
    };
}

async function readApiV1WsConnectionHolderLeases(
    database: PSqlSql,
    holderIds: readonly string[]
): Promise<readonly WsConnectionHolderLease[]> {
    const streamIds = holderIds.filter(isRtcTopologyDeliveryStreamId);
    const streamLeases = await readRtcTopologyDeliveryStreamLeases(
        database,
        streamIds,
        WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS
    );
    const streamLeaseById = new Map(streamLeases.map((streamLease) => [streamLease.streamId, streamLease]));
    return holderIds.map((holderId) => {
        const streamLease = streamLeaseById.get(holderId);
        return streamLease === undefined ? { holderId, state: 'absent' } : toWsConnectionHolderLease(streamLease);
    });
}

function toWsConnectionHolderLease(streamLease: RtcTopologyDeliveryStreamLease): WsConnectionHolderLease {
    const holderId = streamLease.streamId;
    return streamLease.state === 'lapsed'
        ? { holderId, state: 'lapsed', lapsedAtEpochMs: streamLease.lapsedAtEpochMs }
        : { holderId, state: streamLease.state };
}
