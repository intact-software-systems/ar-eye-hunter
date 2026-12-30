import type {
    AdminOperationBaseResponse,
    AdminOperationsAlmInboundLosses,
    AdminOperationsAlmReceiptDiagnostics,
    AdminOperationsAlmReceiptLosses,
    AdminOperationsCacheSizes,
    AdminOperationsDirectMessageCounts,
    AdminOperationsRealtimeResponse,
    AdminOperationsReplicaLinks,
    AdminOperationsRtcSignalCounts
} from '@shared/api/admin-operations-types.ts';
import type { RallarGroupFormationMetrics } from '@shared/rtc/group-formation-metrics.ts';
import type { RtcTopologyAdminMetrics } from '@shared/rtc/rtc-topology-admin-metrics.ts';
import type { WsQueueBoxServerCapacityCountsDto } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';

import type { RallarServerWsStatus } from '../websocket/router/rallar-server-ws-status.ts';
import type { AdminOperationReadRequest } from './admin-operation-request.ts';
import { createAdminOperationBaseResponse } from './admin-operation-response.ts';

export namespace ReadAdminRealtime {
    export interface Options {
        readonly nowEpochMs: () => number;
        readonly serverId?: string;
        readonly readWebSocketStatus: () => RallarServerWsStatus;
        readonly readRtcTopologyMetrics: () => RtcTopologyAdminMetrics;
        readonly readGroupFormationMetrics: () => RallarGroupFormationMetrics;
        readonly readAlmReceipts: () => AdminOperationsAlmReceiptDiagnostics;
        /** The receipts the WS server's receipt aggregation lost in this process. */
        readonly readAlmReceiptLosses: () => AdminOperationsAlmReceiptLosses;
        /** What the WS server's capacity gates refused in this process, and what became of each refusal's NACK. */
        readonly readAlmCapacity: () => WsQueueBoxServerCapacityCountsDto;
        /** The pending admissions the WS server's inbound runtime lost in this process. */
        readonly readAlmInboundLosses: () => AdminOperationsAlmInboundLosses;
        readonly readCacheSizes: () => AdminOperationsCacheSizes;
        /** The outbox rows that exhausted their attempts in this process, by type. */
        readonly readAppOutboxExhaustedRows: () => Readonly<Record<string, number>>;
        /** This process's links to the other API processes, and the inbound connections it refused. */
        readonly readReplicaLinks: () => AdminOperationsReplicaLinks;
        /** What this process did with RTC signals. */
        readonly readRtcSignalCounts: () => AdminOperationsRtcSignalCounts;
        /** What this process did with the messages applications sent as fast. */
        readonly readFastMessageCounts: () => AdminOperationsDirectMessageCounts;
        /** The unexpired delivered markers the WS server's shared inbound store holds, read from the store. */
        readonly readAlmDeliveredMarkers: () => Promise<number>;
    }

    /** The parts of the read that this process's own metric owners answer. */
    export type ProcessLocalMetrics = Omit<AdminOperationsRealtimeResponse, keyof AdminOperationBaseResponse | 'alm'>;
}

export class ReadAdminRealtime {
    private readonly options: ReadAdminRealtime.Options;

    constructor(options: ReadAdminRealtime.Options) {
        this.options = options;
    }

    /** Reads the process-local metrics at once, so a failing one throws before the store's marker count is read. */
    run(input: AdminOperationReadRequest): Promise<AdminOperationsRealtimeResponse> {
        const processLocal = {
            ...createAdminOperationBaseResponse({
                nowEpochMs: this.options.nowEpochMs,
                serverId: this.options.serverId,
                scope: input.scope,
                warnings: [
                    {
                        code: 'process-local-realtime',
                        message: 'Realtime metrics are process-local in multi-server deployments.',
                        source: 'ws'
                    }
                ]
            }),
            ...this.readProcessLocalMetrics()
        };
        return this.options.readAlmDeliveredMarkers().then((deliveredMarkers) => ({
            ...processLocal,
            alm: { deliveredMarkers, processLocal: false }
        }));
    }

    private readProcessLocalMetrics(): ReadAdminRealtime.ProcessLocalMetrics {
        return {
            websocket: toAdminWebSocketReading(this.options.readWebSocketStatus()),
            rtcTopology: {
                metrics: this.options.readRtcTopologyMetrics(),
                processLocal: true
            },
            groupFormation: {
                metrics: this.options.readGroupFormationMetrics(),
                processLocal: true
            },
            almReceipts: {
                diagnostics: this.options.readAlmReceipts(),
                losses: this.options.readAlmReceiptLosses(),
                processLocal: true
            },
            almCapacity: {
                counts: this.options.readAlmCapacity(),
                processLocal: true
            },
            almInbound: {
                losses: this.options.readAlmInboundLosses(),
                processLocal: true
            },
            caches: {
                ...this.options.readCacheSizes(),
                processLocal: true
            },
            appOutbox: {
                exhaustedRowsByType: this.options.readAppOutboxExhaustedRows(),
                processLocal: true
            },
            replicaLinks: this.options.readReplicaLinks(),
            rtcSignals: {
                counts: this.options.readRtcSignalCounts(),
                processLocal: true
            },
            fastMessages: {
                counts: this.options.readFastMessageCounts(),
                processLocal: true
            }
        };
    }
}

function toAdminWebSocketReading(status: RallarServerWsStatus): AdminOperationsRealtimeResponse['websocket'] {
    return {
        connectionCount: status.connectionCount,
        openConnectionCount: status.openConnectionCount,
        connectionIds: status.connectionIds.slice(0, 50),
        openConnectionIds: status.openConnectionIds.slice(0, 50)
    };
}
