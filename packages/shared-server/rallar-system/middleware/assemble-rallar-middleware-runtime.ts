import type {
    CreateRallarMiddlewareOptions,
    RallarMiddlewareInboxServices,
    RallarMiddlewareInfrastructure
} from './rallar-middleware-construction.ts';
import type {
    RallarMiddlewareQueueRegistration,
    RegisteredRallarMiddlewareQueueHandle
} from './rallar-middleware-queue-registration.ts';
import type { RallarMiddlewareRuntime } from './rallar-middleware-runtime.ts';

export interface AssembleRallarMiddlewareRuntimeInput {
    readonly options: CreateRallarMiddlewareOptions;
    readonly queueRegistration: RallarMiddlewareQueueRegistration;
    readonly infrastructure: RallarMiddlewareInfrastructure;
    readonly inboxServices: RallarMiddlewareInboxServices;
    readonly registeredQueue: RegisteredRallarMiddlewareQueueHandle;
}

export function assembleRallarMiddlewareRuntime(
    input: AssembleRallarMiddlewareRuntimeInput
): RallarMiddlewareRuntime {
    const { options, infrastructure, inboxServices } = input;
    return {
        qboxEngine: input.queueRegistration.finalise(input.registeredQueue),
        wakeQueueEngine: infrastructure.wakeQueueEngine,
        wsQBoxServerService: infrastructure.wsQBoxServerService,
        stopReceivingClusterNotices: infrastructure.stopReceivingClusterNotices,
        inboxQueueReader: infrastructure.inboxQueueReader,
        outboxQueueReader: infrastructure.outboxQueueReader,
        appInboxResilience: infrastructure.appInboxResilience,
        appOutboxResilience: infrastructure.appOutboxResilience,
        ...inboxServices,
        groupStateService: inboxServices.groupStateInboxService.groupStateService,
        clientStateService: inboxServices.appClientInboxService.clientStateService,
        clientsRepository: options.clientsRepository,
        groupsRepository: options.groupsRepository,
        rtcTopologyPublicationRepository: options.rtcTopologyPublicationRepository,
        rtcTopologyExecutionRepository: options.rtcTopologyExecutionRepository,
        rtcTopologyDelivery: options.rtcTopologyDelivery,
        rtcTopologyReplay: options.rtcTopologyReplay,
        readiness: Promise.all([
            options.readiness ?? Promise.resolve(),
            infrastructure.queuePubSubBridgeReadiness,
            infrastructure.liveWsNoticeSubscriberReadiness
        ]).then(() => undefined),
        healthFailure: options.healthFailure
    };
}
