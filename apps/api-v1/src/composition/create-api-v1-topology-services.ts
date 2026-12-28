import * as vivaldiService from '@shared-graph/vivaldi-service.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import {
    readPendingGroupPresenceSummaryWorkCount,
    type PendingGroupPresenceSummaryWorkReader
} from '@shared-server/rallar-system/group-state/presence/read-pending-group-presence-summary-work-count.ts';
import type {
    CachedGroupStateService
} from '@shared-server/rallar-system/group-state/snapshot/cached-group-state-service.ts';
import type { GroupFormationRttMutationSink } from '@shared-server/rallar-system/observability/formation-metrics.ts';
import type {
    RtcRttAppInboxCommand,
    RtcRttAppInboxDependencies,
    RtcRttPolicyInputs
} from '@shared-server/rallar-system/rtc-rtt/inbox/rtc-rtt-app-inbox-contracts.ts';
import { RtcRttRepository } from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-repository.ts';
import {
    RtcRttRefinementGate,
    type RtcRttRefinementGateConfig
} from '@shared-server/rallar-system/rtc-rtt/topic/rtc-rtt-refinement-gate.ts';
import { RtcRttRefinementService } from '@shared-server/rallar-system/rtc-rtt/topic/rtc-rtt-refinement-service.ts';
import type { GroupTopologyConfigMutationService } from '@shared-server/rallar-system/topology/config/group-topology-config-mutation-service.ts';
import type { GroupTopologyConfigQueryService } from '@shared-server/rallar-system/topology/config/group-topology-config-query-service.ts';
import { GroupTopologyConfigRepository } from '@shared-server/rallar-system/topology/config/persistence/group-topology-config-repository.ts';
import { readRtcDeadLinkReportsOfRoom } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-repository.ts';
import type { TopologyAppInboxMutationOwners } from '@shared-server/rallar-system/topology/inbox/topology-app-inbox-handler.ts';
import {
    createGroupTopologyMutationOwners,
    type GroupTopologyMutationOwners
} from '@shared-server/rallar-system/topology/mutation/create-group-topology-mutation-owners.ts';
import { RtcTopologyOutboxWriter } from '@shared-server/rallar-system/topology/mutation/rtc-topology-outbox-writer.ts';
import {
    RTC_TOPOLOGY_ACCEPTED_SNAPSHOTS_NAMESPACE,
    RtcTopologySnapshotRepository
} from '@shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts';
import type { GroupTopologyPlanningService } from '@shared-server/rallar-system/topology/planning/group-topology-planning-service.ts';
import type { GroupTopologyReconfigureMutation } from '@shared-server/rallar-system/topology/reconfigure/group-topology-reconfigure-mutation.ts';
import {
    readPendingTopologyReplan,
    type PendingTopologyReplanReader
} from '@shared-server/rallar-system/topology/replay/work/rtc-topology-coalesced-group-revision-work.ts';
import {
    createGroupTopologyRuntimeOwners,
    type GroupTopologyRuntimeOwners
} from '@shared-server/rallar-system/topology/runtime/create-group-topology-runtime-owners.ts';
import {
    RallarRtcTopologyService,
    type RallarRtcTopologyServiceConfig
} from '@shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts';
import type { RuntimeStateRepositoryLike } from '@shared-server/runtime-state/runtime-state-repository.ts';
import type { RttMeasurementInfo } from '@shared/api/api-config.ts';
import { toWebRtcGroupKey } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import type { RtcTopologyAdminMetrics } from '@shared/rtc/rtc-topology-admin-metrics.ts';
import type { RtcTopologyReplayMetrics } from '@shared/rtc/rtc-topology-replay-metrics.ts';

import { RtcTopologyInputFingerprintRepository } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-input-fingerprint.ts';
import { createApiRtcTopologyAdminMetrics } from '../runtime/rtc-topology/create-api-rtc-topology-admin-metrics.ts';

export interface ApiV1TopologyReplayMetrics {
    readMetrics(): RtcTopologyReplayMetrics;
    resetMetrics(): void;
}

export interface CreateApiV1TopologyServicesInput {
    /** The durable queue-entry reader the coalesced pending-replan row lives in. */
    readonly pendingReplanReader: PendingTopologyReplanReader;
    /** The durable queue-entry reader the group's presence-summary work rows live in. */
    readonly pendingPresenceSummaryWorkReader: PendingGroupPresenceSummaryWorkReader;
    readonly runtimeStateRepository: RuntimeStateRepositoryLike;
    readonly groupStateRepository: GroupStateRepository;
    readonly groupStateService: Pick<CachedGroupStateService, 'readSnapshotAtLeast'>;
    readonly groupFormationRttMutation: GroupFormationRttMutationSink;
    readonly topologyOutboxWritten: () => void;
    readonly topologyReplayMetrics: ApiV1TopologyReplayMetrics;
    readonly adminClientIds: readonly string[];
    readonly rtcTopologyOptions: RallarRtcTopologyServiceConfig;
    readonly rttRefinementGateConfig: RtcRttRefinementGateConfig;
    readonly nowEpochMs: () => number;
    /** How long a topology command's mutation record and recompute outbox row stay after its capture. */
    readonly finishedRetentionMs: number;
}

export interface ApiV1TopologyServices {
    readonly rtcTopologyService: RallarRtcTopologyService;
    readonly rtcTopologyOptions: RallarRtcTopologyServiceConfig;
    readonly topologyQuery: GroupTopologyConfigQueryService;
    readonly topologyPlanning: GroupTopologyPlanningService;
    readonly readPlannedLayoutFingerprint: (ref: GroupRef) => Promise<string | null>;
    readonly readPendingPresenceSummaryWorkCount: (ref: GroupRef) => Promise<number>;
    readonly topologyConfigMutation: GroupTopologyConfigMutationService;
    readonly topologyReconfigureMutation: GroupTopologyReconfigureMutation;
    readonly topologyMutationOwners: TopologyAppInboxMutationOwners;
    readonly rtcRttMutationDependencies: RtcRttAppInboxDependencies;
    readonly topologyConfigRepository: GroupTopologyConfigRepository;
    readonly groupStateRepository: GroupStateRepository;
    readonly topologySnapshotRepository: RtcTopologySnapshotRepository;
    readonly rttRepository: RtcRttRepository;
    readonly rttRefinementGate: RtcRttRefinementGate;
    readonly rttRefinementService: RtcRttRefinementService;
    readonly adminClientIds: readonly string[];
    readonly readRtcTopologyMetrics: () => RtcTopologyAdminMetrics;
    readonly resetRtcTopologyMetrics: () => void;
}

export function createApiV1TopologyServices(
    input: CreateApiV1TopologyServicesInput
): ApiV1TopologyServices {
    const nowEpochMs = input.rtcTopologyOptions.now ?? input.nowEpochMs;
    const rtcTopologyOptions = {
        ...input.rtcTopologyOptions,
        now: nowEpochMs
    };
    const rtcTopologyService = new RallarRtcTopologyService(rtcTopologyOptions);
    const rttRefinementGate = new RtcRttRefinementGate(input.rttRefinementGateConfig);
    const rttRefinementService = new RtcRttRefinementService({
        gate: rttRefinementGate,
        nowEpochMs,
        observeRtt: vivaldiService.observeRtt,
        readPredictedNodeData: vivaldiService.readablePredictedNodeData
    });
    const stores = createTopologyStores({ input, nowEpochMs });
    const composition = { input, nowEpochMs, rtcTopologyOptions, rtcTopologyService, stores };
    const runtimeOwners = createTopologyRuntimeOwners(composition);
    const ownersComposition = { ...composition, runtimeOwners };
    const mutationOwners = createTopologyMutationOwners(ownersComposition);
    const rtcRttMutationDependencies = createRtcRttMutationDependencies(ownersComposition);

    const adminMetrics = createApiRtcTopologyAdminMetrics({
        planning: rtcTopologyService,
        replay: input.topologyReplayMetrics
    });
    return toApiV1TopologyServices({
        ...ownersComposition,
        rttRefinementGate,
        rttRefinementService,
        mutationOwners,
        rtcRttMutationDependencies,
        adminMetrics
    });
}

interface TopologyStores {
    readonly topologyConfigRepository: GroupTopologyConfigRepository;
    readonly groupStateRepository: GroupStateRepository;
    readonly topologySnapshotRepository: RtcTopologySnapshotRepository;
    readonly acceptedTopologySnapshotRepository: RtcTopologySnapshotRepository;
    readonly plannedLayoutFingerprints: RtcTopologyInputFingerprintRepository;
    readonly rttRepository: RtcRttRepository;
    readonly outboxWriter: RtcTopologyOutboxWriter;
}

interface TopologyStoresInput {
    readonly input: CreateApiV1TopologyServicesInput;
    readonly nowEpochMs: () => number;
}

interface TopologyComposition extends TopologyStoresInput {
    readonly rtcTopologyOptions: RallarRtcTopologyServiceConfig;
    readonly rtcTopologyService: RallarRtcTopologyService;
    readonly stores: TopologyStores;
}

interface TopologyOwnersComposition extends TopologyComposition {
    readonly runtimeOwners: GroupTopologyRuntimeOwners;
}

interface ApiV1TopologyServiceParts extends TopologyOwnersComposition {
    readonly rttRefinementGate: RtcRttRefinementGate;
    readonly rttRefinementService: RtcRttRefinementService;
    readonly mutationOwners: GroupTopologyMutationOwners;
    readonly rtcRttMutationDependencies: RtcRttAppInboxDependencies;
    readonly adminMetrics: Readonly<{ read(): RtcTopologyAdminMetrics; reset(): void; }>;
}

function createTopologyStores({ input, nowEpochMs }: TopologyStoresInput): TopologyStores {
    const topologyConfigRepository = new GroupTopologyConfigRepository(
        input.runtimeStateRepository
    );
    const groupStateRepository = input.groupStateRepository;
    const topologySnapshotRepository = new RtcTopologySnapshotRepository(
        input.runtimeStateRepository
    );
    const acceptedTopologySnapshotRepository = new RtcTopologySnapshotRepository(
        input.runtimeStateRepository,
        RTC_TOPOLOGY_ACCEPTED_SNAPSHOTS_NAMESPACE
    );

    const plannedLayoutFingerprints = new RtcTopologyInputFingerprintRepository(input.runtimeStateRepository);
    const rttRepository = new RtcRttRepository(input.runtimeStateRepository, {
        now: nowEpochMs
    });
    const outboxWriter = new RtcTopologyOutboxWriter({
        recordWrite: input.topologyOutboxWritten
    });
    return {
        topologyConfigRepository,
        groupStateRepository,
        topologySnapshotRepository,
        acceptedTopologySnapshotRepository,
        plannedLayoutFingerprints,
        rttRepository,
        outboxWriter
    };
}

function createTopologyRuntimeOwners(composition: TopologyComposition): GroupTopologyRuntimeOwners {
    const { input, stores, rtcTopologyOptions } = composition;
    return createGroupTopologyRuntimeOwners({
        findGroupSnapshotByRef: (ref, cacheOptions) =>
            input.groupStateService.readSnapshotAtLeast(ref, cacheOptions ?? {}),
        readCurrentGroupSnapshot: async (ref) => await stores.groupStateRepository.readSnapshot(ref),
        readRttMeasurements: async (group) =>
            await stores.rttRepository.listMeasurementsForSessionIds(
                group.activeSessions.map((session) => session.sessionId)
            ),
        readDeadLinkReports: async (ref) => await readRtcDeadLinkReportsOfRoom(input.runtimeStateRepository, ref),
        configRepository: stores.topologyConfigRepository,
        topologyService: composition.rtcTopologyService,
        topologySnapshotRepository: stores.topologySnapshotRepository,
        acceptedTopologySnapshotRepository: stores.acceptedTopologySnapshotRepository,
        readPendingTopologyReplan: async (groupRef) =>
            await readPendingTopologyReplan(input.pendingReplanReader, groupRef),
        readLifecyclePolicy: async (ref) => await stores.groupStateRepository.readLifecyclePolicy(ref),
        serverDefaults: {
            ...rtcTopologyOptions,
            topologyKind: rtcTopologyOptions.topologyKind ?? 'auto'
        }
    });
}

function createTopologyMutationOwners(composition: TopologyOwnersComposition): GroupTopologyMutationOwners {
    const { input, stores, rtcTopologyOptions } = composition;
    return createGroupTopologyMutationOwners({
        groupStateRepository: stores.groupStateRepository,
        configRepository: stores.topologyConfigRepository,
        planning: composition.runtimeOwners.planning,
        serverDefaults: {
            ...rtcTopologyOptions,
            topologyKind: rtcTopologyOptions.topologyKind ?? 'auto'
        },
        nowEpochMs: composition.nowEpochMs,
        isPlatformAdmin: (principalId) => input.adminClientIds.includes(principalId),
        outboxWriter: stores.outboxWriter,
        finishedRetentionMs: input.finishedRetentionMs
    });
}

function createRtcRttMutationDependencies(composition: TopologyOwnersComposition): RtcRttAppInboxDependencies {
    return {
        repository: composition.stores.rttRepository,
        outboxWriter: composition.stores.outboxWriter,
        formationMetrics: composition.input.groupFormationRttMutation,
        readPolicyInputs: async (command) => await readRtcRttPolicyInputs(composition, command)
    };
}

async function readRtcRttPolicyInputs(
    composition: TopologyOwnersComposition,
    command: RtcRttAppInboxCommand
): Promise<RtcRttPolicyInputs> {
    const candidateGroups = await readRtcRttCandidateGroups(composition, command.rtt);
    const overlaySnapshotsByGroupKey = await readOverlaySnapshotsByGroupKey(
        composition.stores.topologySnapshotRepository,
        candidateGroups
    );
    return {
        candidateGroups,
        overlaySnapshotsByGroupKey,
        degreeLimit: await readRtcRttDegreeLimit(composition, candidateGroups)
    };
}

async function readRtcRttCandidateGroups(
    composition: TopologyOwnersComposition,
    rtt: RttMeasurementInfo
): Promise<readonly GroupSnapshot[]> {
    const groupStateRepository = composition.stores.groupStateRepository;
    const groupRefs = await readReportingPairGroupRefs(
        groupStateRepository,
        rtt,
        composition.nowEpochMs()
    );
    // Acceptance judges pair liveness durably: AppInbox executes RTT
    // submits on any cluster server, and a server-local cache can lag
    // the joins it is judging, permanently rejecting valid evidence.
    return (
        await Promise.all(
            groupRefs.map((ref) => groupStateRepository.readSnapshot(ref))
        )
    ).filter((snapshot) => snapshot !== undefined);
}

async function readOverlaySnapshotsByGroupKey(
    topologySnapshotRepository: RtcTopologySnapshotRepository,
    candidateGroups: readonly GroupSnapshot[]
): Promise<ReadonlyMap<string, RallarOverlayTopologySnapshot>> {
    const overlaySnapshotsByGroupKey = new Map<string, RallarOverlayTopologySnapshot>();
    for (const group of candidateGroups) {
        const snapshot = await topologySnapshotRepository.findSnapshot(group.group);
        if (snapshot) {
            overlaySnapshotsByGroupKey.set(toWebRtcGroupKey(group.group), snapshot);
        }
    }
    return overlaySnapshotsByGroupKey;
}

// Acceptance must resolve the limit exactly as the read-side planning
// filter does (per-group effective config under the server reporting
// default), or evidence a raised per-group limit plans for is never
// stored and readiness can never cover the plan.
async function readRtcRttDegreeLimit(
    composition: TopologyOwnersComposition,
    candidateGroups: readonly GroupSnapshot[]
): Promise<number> {
    const { rtcTopologyService, rtcTopologyOptions } = composition;
    const groupDegreeLimits = await Promise.all(
        candidateGroups.map(async (group) => {
            const config = await composition.runtimeOwners.query.readConfig(group.group);
            return rtcTopologyService.readRttReportingDegreeLimit({
                ...config.effective,
                rttReportingDegreeLimit: rtcTopologyOptions.rttReportingDegreeLimit
            });
        })
    );
    return groupDegreeLimits.length > 0
        ? Math.max(...groupDegreeLimits)
        : rtcTopologyService.readRttReportingDegreeLimit();
}

function toApiV1TopologyServices(parts: ApiV1TopologyServiceParts): ApiV1TopologyServices {
    const { input, stores, mutationOwners } = parts;
    return {
        rtcTopologyService: parts.rtcTopologyService,
        rtcTopologyOptions: parts.rtcTopologyOptions,
        topologyQuery: parts.runtimeOwners.query,
        topologyPlanning: parts.runtimeOwners.planning,
        readPlannedLayoutFingerprint: (ref: GroupRef) => stores.plannedLayoutFingerprints.findFingerprint(ref),
        readPendingPresenceSummaryWorkCount: (ref: GroupRef) =>
            readPendingGroupPresenceSummaryWorkCount(input.pendingPresenceSummaryWorkReader, ref),
        topologyConfigMutation: mutationOwners.configMutation,
        topologyReconfigureMutation: mutationOwners.reconfigureMutation,
        topologyMutationOwners: {
            configMutationService: mutationOwners.configMutation,
            reconfigureMutation: mutationOwners.reconfigureMutation
        },
        rtcRttMutationDependencies: parts.rtcRttMutationDependencies,
        topologyConfigRepository: stores.topologyConfigRepository,
        groupStateRepository: stores.groupStateRepository,
        topologySnapshotRepository: stores.topologySnapshotRepository,
        rttRepository: stores.rttRepository,
        rttRefinementGate: parts.rttRefinementGate,
        rttRefinementService: parts.rttRefinementService,
        adminClientIds: input.adminClientIds,
        readRtcTopologyMetrics: parts.adminMetrics.read,
        resetRtcTopologyMetrics: parts.adminMetrics.reset
    };
}

async function readReportingPairGroupRefs(
    repository: GroupStateRepository,
    rtt: RttMeasurementInfo,
    nowEpochMs: number
): Promise<readonly GroupRef[]> {
    const activeSessions = (
        await repository.listPresenceSessionsForSessionIds([rtt.sessionIdFrom, rtt.sessionIdTo])
    ).filter((session) => session.status === 'active' && session.expiresAtEpochMs > nowEpochMs);
    const fromGroupKeys = new Set(
        activeSessions
            .filter((session) => session.sessionId === rtt.sessionIdFrom)
            .map((session) => toWebRtcGroupKey(session))
    );
    return activeSessions
        .filter((session) => session.sessionId === rtt.sessionIdTo && fromGroupKeys.has(toWebRtcGroupKey(session)))
        .map((session) => ({
            applicationId: session.applicationId,
            workspaceId: session.workspaceId,
            groupId: session.groupId
        }));
}
