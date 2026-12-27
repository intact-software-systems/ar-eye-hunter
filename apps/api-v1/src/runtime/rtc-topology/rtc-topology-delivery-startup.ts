import type {
    RtcTopologyReplayStreamRetirementPolicy
} from '@shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-contracts.ts';
import {
    RtcTopologyDeliveryStreamService,
    type RtcTopologyDeliveryStreamMaintenancePort,
    type RtcTopologyDeliveryStreamScheduler
} from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts';
import type { ApiV1TopologyDeliveryConfiguration } from '../../configuration/api-v1-configuration.ts';

/** An outage up to this long stops no server; the players of a server that alone lost the database move after it. */
const RIDDEN_OUT_OUTAGE_MS = 30_000;

/** Servers that lost the database together do not all stop at once, as it may come back right then. */
const UNREACHABLE_LIMIT_SPREAD_MS = 15_000;

interface ApiRtcTopologyDeliveryStartupOptions {
    readonly streamId: string;
    readonly repository: RtcTopologyDeliveryStreamMaintenancePort;
    readonly configuration: ApiV1TopologyDeliveryConfiguration;
    readonly streamRetirement: RtcTopologyReplayStreamRetirementPolicy;
    readonly isDatabaseReachable: (() => Promise<boolean>) | undefined;
    readonly scheduler?: RtcTopologyDeliveryStreamScheduler;
    readonly onCompactionFailure?: (error: Error) => void;
}

export interface ApiRtcTopologyDeliveryLifecycle {
    readonly readiness: Promise<void>;
    readonly healthFailure: Promise<never>;
    hasValidLease(): boolean;
    stop(): void;
}

/** Counted from the last answer of the database, which is up to one heartbeat old when an outage begins. */
export function computeDatabaseUnreachableLimitMs(heartbeatIntervalMs: number, spreadShare: number): number {
    return heartbeatIntervalMs + RIDDEN_OUT_OUTAGE_MS + spreadShare * UNREACHABLE_LIMIT_SPREAD_MS;
}

export function startApiRtcTopologyDelivery(
    options: ApiRtcTopologyDeliveryStartupOptions
): ApiRtcTopologyDeliveryLifecycle {
    let rejectHealthFailure: (error: Error) => void = () => undefined;
    const healthFailure = new Promise<never>((_resolve, reject) => {
        rejectHealthFailure = reject;
    });
    void healthFailure.catch(() => undefined);

    const service = new RtcTopologyDeliveryStreamService({
        streamId: options.streamId,
        repository: options.repository,
        policy: {
            heartbeatIntervalMs: options.configuration.heartbeatIntervalMs,
            leaseDurationMs: options.configuration.leaseDurationMs,
            compactionIntervalMs: options.configuration.compactionIntervalMs,
            compactionPageSize: options.configuration.compactionPageSize,
            consumerRetentionMs: options.configuration.consumerRetentionMs,
            streamRetirement: options.streamRetirement
        },
        scheduler: options.scheduler,
        reachability: options.isDatabaseReachable && {
            isReachable: options.isDatabaseReachable,
            limitMs: computeDatabaseUnreachableLimitMs(options.configuration.heartbeatIntervalMs, Math.random())
        },
        onHealthFailure: rejectHealthFailure,
        onCompactionFailure: options.onCompactionFailure
    });
    return {
        readiness: service.start(),
        healthFailure,
        hasValidLease: () => service.hasValidLease(),
        stop: () => service.stop()
    };
}
