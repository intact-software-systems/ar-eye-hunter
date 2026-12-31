import type { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import type { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type {
    CachedClientStateService
} from '@shared-server/rallar-system/client-state/snapshot/cached-client-state-service.ts';
import type {
    ClientRestSnapshotReadSelector
} from '@shared-server/rallar-system/client-state/snapshot/client-rest-snapshot-read-selector.ts';
import type { DirectMessageDelivery } from '@shared-server/rallar-system/communication/direct-message-delivery.ts';
import type {
    CachedGroupStateService
} from '@shared-server/rallar-system/group-state/snapshot/cached-group-state-service.ts';
import type {
    GroupRestSnapshotReadSelector
} from '@shared-server/rallar-system/group-state/snapshot/group-rest-snapshot-read-selector.ts';
import type {
    GroupStateCurrentSnapshotCache
} from '@shared-server/rallar-system/group-state/snapshot/group-state-current-snapshot-cache.ts';
import type { GroupStateMembershipCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-membership-cache.ts';
import type { RallarMiddlewareRuntime } from '@shared-server/rallar-system/middleware/rallar-middleware-runtime.ts';
import type { RallarAlmReceiptDiagnosticsRecorder } from '@shared-server/rallar-system/observability/alm-receipt-diagnostics.ts';
import type { RallarGroupFormationMetricsRecorder } from '@shared-server/rallar-system/observability/formation-metrics.ts';
import type { RtcDeadLinkReportInboxService } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-inbox-service.ts';
import type {
    RtcTopologyExecutionRepository
} from '@shared-server/rallar-system/topology/persistence/rtc-topology-execution-repository.ts';
import { type RtcTopologyPublicationRepository } from '@shared-server/rallar-system/topology/publication/rtc-topology-publication-repository.ts';
import type { ViewWatchService } from '@shared-server/rallar-system/view-watch/view-watch-service.ts';
import type { SessionRouteHandover } from '@shared-server/rallar-system/websocket/session-route/session-route-handover.ts';
import type { RuntimeStateRepositoryLike } from '@shared-server/runtime-state/runtime-state-repository.ts';
import type { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import type {
    AdminOperationsReplicaLinks,
    AdminOperationsRtcSignalCounts
} from '@shared/api/admin-operations-types.ts';
import type { WsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import type { WsQueueBoxServerReceiptLosses } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts';

import type { ApiV1BackgroundTaskLifecycle } from './api-v1-background-task-lifecycle.ts';
import type { ApiV1TopologyServices } from './create-api-v1-topology-services.ts';

export interface ApiV1Runtime extends
    Omit<
        RallarMiddlewareRuntime,
        | 'clientStateService'
        | 'groupStateService'
        | 'rtcTopologyPublicationRepository'
        | 'rtcTopologyExecutionRepository'
        | 'rtcTopologyDelivery'
        | 'rtcTopologyReplay'
        | 'appAuthInboxService'
    > {
    readonly clientStateService: CachedClientStateService;
    readonly groupStateService: CachedGroupStateService;
    readonly rtcTopologyPublicationRepository: RtcTopologyPublicationRepository;
    readonly rtcTopologyExecutionRepository: RtcTopologyExecutionRepository;
    readonly rtcTopologyDelivery: NonNullable<RallarMiddlewareRuntime['rtcTopologyDelivery']>;
    readonly rtcTopologyReplay: NonNullable<RallarMiddlewareRuntime['rtcTopologyReplay']>;
    readonly appAuthInboxService: AppAuthInboxService;
    readonly appInbox: RallarServerAppInbox;
    readonly viewWatches: ViewWatchService;
    /** Moves each session's socket between API processes: its claims, releases and the view of who serves whom. */
    readonly sessionRoutes: SessionRouteHandover;
    readonly authSessionRepository: AuthSessionRepository;
    readonly runtimeStateReader: Pick<RuntimeStateRepositoryLike, 'findEntry' | 'readRuntimeStateBatch'>;
    readonly passwordDerivationAdmission: AuthPasswordDerivationAdmission;
    readonly clientRestSnapshotReadSelector: ClientRestSnapshotReadSelector;
    readonly groupRestSnapshotReadSelector: GroupRestSnapshotReadSelector;
    readonly groupFormationMetrics: RallarGroupFormationMetricsRecorder;
    readonly almReceiptDiagnostics: RallarAlmReceiptDiagnosticsRecorder;
    /** The receipts the WS server's receipt aggregation lost in this process, which its admin read reports. */
    readonly almReceiptLosses: WsQueueBoxServerReceiptLosses;
    /** What the WS server's capacity gates count in this process, which its admin read reports. */
    readonly almCapacityCounts: WsQueueBoxServerCapacityCounts;
    /** The parks the WS server's inbound runtime lost in this process, which its admin read reports. */
    readonly almParkLosses: ALInboundParkLosses;
    /** The unexpired delivered markers the WS server's shared inbound store holds, read from the store. */
    readonly readAlmDeliveredMarkers: () => Promise<number>;
    /** This process's links to the other API processes, and what it refused, which its admin read reports. */
    readonly readReplicaLinks: () => AdminOperationsReplicaLinks;
    /** What became of the RTC signals this process took, which its admin read reports. */
    readonly readRtcSignalCounts: () => AdminOperationsRtcSignalCounts;
    /** The direct delivery of the messages applications send as fast, which the router hands them to. */
    readonly fastMessages: Pick<DirectMessageDelivery, 'accept' | 'getCounts'>;
    readonly groupCurrentSnapshotCache: GroupStateCurrentSnapshotCache;
    readonly groupMembershipCache: GroupStateMembershipCache;
    readonly backgroundTasks: ApiV1BackgroundTaskLifecycle;
    readonly topologyServices: ApiV1TopologyServices;
    readonly rtcDeadLinkReports: RtcDeadLinkReportInboxService;
}

export interface RequireApiV1RuntimeInput {
    readonly runtime: RallarMiddlewareRuntime;
    readonly appInbox: RallarServerAppInbox;
    readonly viewWatches: ViewWatchService;
    readonly sessionRoutes: SessionRouteHandover;
    readonly authSessionRepository: AuthSessionRepository;
    readonly runtimeStateReader: Pick<RuntimeStateRepositoryLike, 'findEntry' | 'readRuntimeStateBatch'>;
    readonly passwordDerivationAdmission: AuthPasswordDerivationAdmission;
    readonly clientRestSnapshotReadSelector: ClientRestSnapshotReadSelector;
    readonly groupRestSnapshotReadSelector: GroupRestSnapshotReadSelector;
    readonly groupFormationMetrics: RallarGroupFormationMetricsRecorder;
    readonly almReceiptDiagnostics: RallarAlmReceiptDiagnosticsRecorder;
    readonly almReceiptLosses: WsQueueBoxServerReceiptLosses;
    readonly almCapacityCounts: WsQueueBoxServerCapacityCounts;
    readonly almParkLosses: ALInboundParkLosses;
    readonly readAlmDeliveredMarkers: () => Promise<number>;
    readonly readReplicaLinks: () => AdminOperationsReplicaLinks;
    readonly readRtcSignalCounts: () => AdminOperationsRtcSignalCounts;
    readonly fastMessages: Pick<DirectMessageDelivery, 'accept' | 'getCounts'>;
    readonly groupCurrentSnapshotCache: GroupStateCurrentSnapshotCache;
    readonly groupMembershipCache: GroupStateMembershipCache;
    readonly backgroundTasks: ApiV1BackgroundTaskLifecycle;
    readonly topologyServices: ApiV1TopologyServices;
    readonly rtcDeadLinkReports: RtcDeadLinkReportInboxService;
}

export function requireApiV1Runtime(input: RequireApiV1RuntimeInput): ApiV1Runtime {
    const { runtime } = input;
    if (!isCachedClientStateService(runtime.clientStateService)) {
        throw new Error('API runtime requires the cached client state service');
    }
    if (!isCachedGroupStateService(runtime.groupStateService)) {
        throw new Error('API runtime requires the cached group state service');
    }
    if (!runtime.rtcTopologyPublicationRepository) {
        throw new Error('API runtime requires the RTC topology publication repository');
    }
    if (!runtime.rtcTopologyExecutionRepository) {
        throw new Error('API runtime requires the RTC topology execution repository');
    }
    if (!runtime.rtcTopologyDelivery) {
        throw new Error('API runtime requires RTC topology durable delivery');
    }
    if (!runtime.rtcTopologyReplay) {
        throw new Error('API runtime requires RTC topology durable replay');
    }
    if (!runtime.appAuthInboxService) {
        throw new Error('API runtime requires the auth AppInbox service');
    }

    return {
        ...runtime,
        appInbox: input.appInbox,
        viewWatches: input.viewWatches,
        sessionRoutes: input.sessionRoutes,
        stopReceivingClusterNotices: () => {
            runtime.stopReceivingClusterNotices();
            input.sessionRoutes.stopReceivingNotices();
        },
        clientStateService: runtime.clientStateService,
        groupStateService: runtime.groupStateService,
        rtcTopologyPublicationRepository: runtime.rtcTopologyPublicationRepository,
        rtcTopologyExecutionRepository: runtime.rtcTopologyExecutionRepository,
        rtcTopologyDelivery: runtime.rtcTopologyDelivery,
        rtcTopologyReplay: runtime.rtcTopologyReplay,
        appAuthInboxService: runtime.appAuthInboxService,
        authSessionRepository: input.authSessionRepository,
        runtimeStateReader: input.runtimeStateReader,
        passwordDerivationAdmission: input.passwordDerivationAdmission,
        clientRestSnapshotReadSelector: input.clientRestSnapshotReadSelector,
        groupRestSnapshotReadSelector: input.groupRestSnapshotReadSelector,
        groupFormationMetrics: input.groupFormationMetrics,
        almReceiptDiagnostics: input.almReceiptDiagnostics,
        almReceiptLosses: input.almReceiptLosses,
        almCapacityCounts: input.almCapacityCounts,
        almParkLosses: input.almParkLosses,
        readAlmDeliveredMarkers: input.readAlmDeliveredMarkers,
        readReplicaLinks: input.readReplicaLinks,
        readRtcSignalCounts: input.readRtcSignalCounts,
        fastMessages: input.fastMessages,
        groupCurrentSnapshotCache: input.groupCurrentSnapshotCache,
        groupMembershipCache: input.groupMembershipCache,
        backgroundTasks: input.backgroundTasks,
        topologyServices: input.topologyServices,
        rtcDeadLinkReports: input.rtcDeadLinkReports
    };
}

function isCachedClientStateService(
    service: RallarMiddlewareRuntime['clientStateService']
): service is CachedClientStateService {
    return 'observeSnapshot' in service;
}

function isCachedGroupStateService(
    service: RallarMiddlewareRuntime['groupStateService']
): service is CachedGroupStateService {
    return 'readCurrentSnapshot' in service;
}
