import type { RallarMiddlewareRuntime } from '@shared-server/rallar-system/middleware/rallar-middleware-runtime.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { RtcDeadLinkReportInboxService } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-inbox-service.ts';
import { RtcDeadLinkReportRepository } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-repository.ts';
import type { RtcTopologyPublicationRepository } from '@shared-server/rallar-system/topology/publication/rtc-topology-publication-repository.ts';

import type { ApiV1MutationRuntime } from '../../composition/create-api-v1-mutation-runtime.ts';
import type { ApiV1TopologyServices } from '../../composition/create-api-v1-topology-services.ts';

export interface CreateRtcDeadLinkReportInboxServiceInput {
    readonly runtime: Pick<RallarMiddlewareRuntime, 'inboxQueueReader' | 'wakeQueueEngine'>;
    readonly mutation: ApiV1MutationRuntime;
    readonly topology: Pick<ApiV1TopologyServices, 'topologySnapshotRepository'>;
    readonly topologyPublicationRepository: RtcTopologyPublicationRepository;
    readonly timing: RallarTimingSink | undefined;
    readonly nowEpochMs: () => number;
}

export function createRtcDeadLinkReportInboxService(
    input: CreateRtcDeadLinkReportInboxServiceInput
): RtcDeadLinkReportInboxService {
    const { runtime, mutation, topology } = input;
    return new RtcDeadLinkReportInboxService({
        inboxQueueReader: runtime.inboxQueueReader,
        resourceInboxRepository: mutation.resourceInboxRepository.entries,
        resourceInboxResultsRepository: mutation.resourceInboxResultsRepository,
        database: mutation.database,
        groupStateService: mutation.groupStateService,
        reports: new RtcDeadLinkReportRepository({
            runtimeStateRepository: mutation.runtimeStateRepository,
            groupStateRepository: mutation.groupsRepository,
            topologySnapshotRepository: topology.topologySnapshotRepository,
            topologyPublicationRepository: input.topologyPublicationRepository
        }),
        nowEpochMs: input.nowEpochMs
    }, {
        serviceId: mutation.serviceId,
        finishedRetentionMs: mutation.appInboxFinishedRetentionMs,
        timing: input.timing,
        options: mutation.appInboxOptions,
        wakeOwningQueue: runtime.wakeQueueEngine
    });
}
