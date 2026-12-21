import type { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import type { RtcTopologyReplayMetrics, RtcTopologyReplayWakeSource } from '@shared/rtc/rtc-topology-replay-metrics.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import type { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';

import type { AppAdminInboxService } from '../admin-operations/inbox/app-admin-inbox-service.ts';
import type { AppAuthInboxService } from '../auth/inbox/app-auth-inbox-service.ts';
import type { ClientStateService } from '../client-state/client-state-service-contracts.ts';
import type { AppClientInboxService } from '../client-state/inbox/app-client-inbox-service.ts';
import type { ClientStateRepository } from '../client-state/persistence/client-state-repository.ts';
import type { AppCrdtInboxService } from '../crdt/inbox/app-crdt-inbox-service.ts';
import type { GroupStateService } from '../group-state/group-state-service-contracts.ts';
import type { GroupStateInboxService } from '../group-state/inbox/group-state-inbox-service.ts';
import type { GroupStateRepository } from '../group-state/persistence/group-state-repository.ts';
import type { RtcRttInboxService } from '../rtc-rtt/inbox/rtc-rtt-inbox-service.ts';
import type { TopologyInboxService } from '../topology/inbox/topology-inbox-service.ts';
import type { RtcTopologyExecutionRepository } from '../topology/persistence/rtc-topology-execution-repository.ts';
import type { RtcTopologyPublicationRepository } from '../topology/publication/rtc-topology-publication-repository.ts';
import type { RtcTopologyDeliveryRuntime } from '../topology/replay/delivery/rtc-topology-delivery-runtime.ts';

export interface RtcTopologyReplayRuntime {
    wake(source: RtcTopologyReplayWakeSource): void;
    readMetrics(): RtcTopologyReplayMetrics;
    resetMetrics(): void;
}

export interface RallarMiddlewareRuntime {
    readonly qboxEngine: InboxOutboxEngine;
    /**
     * Announces rows an AppInbox-pipeline writer made durable in the inbox, outbox or WS outbox: every owner of
     * those queues drops its remembered readiness and the engine passes at once. A writer calls it after its commit.
     */
    readonly wakeQueueEngine: () => void;
    readonly wsQBoxServerService: WsQueueBoxServerService;
    /**
     * Drops each QueueBox cluster notice (another instance's WS outbox key) that arrives from now on, as a fenced
     * process does before it closes its sockets; a notice already received runs on. The live WS notice subscriber and
     * the AppInbox completion-notice subscriber keep receiving. A single instance, which joined no bridge, drops none.
     */
    readonly stopReceivingClusterNotices: () => void;
    readonly inboxQueueReader: InboxQueueReader;
    readonly outboxQueueReader: OutboxQueueReader;
    readonly appInboxResilience: ResourceInboxResilience;
    readonly appOutboxResilience: ResourceInboxResilience;
    readonly groupStateInboxService: GroupStateInboxService;
    readonly topologyInboxService: TopologyInboxService;
    readonly rtcRttInboxService: RtcRttInboxService;
    readonly appClientInboxService: AppClientInboxService;
    readonly appAuthInboxService?: AppAuthInboxService;
    readonly appAdminInboxService?: AppAdminInboxService;
    readonly appCrdtInboxService?: AppCrdtInboxService;
    readonly clientStateService: ClientStateService;
    readonly groupStateService: GroupStateService;
    readonly clientsRepository: ClientStateRepository;
    readonly groupsRepository: GroupStateRepository;
    readonly rtcTopologyPublicationRepository?: RtcTopologyPublicationRepository;
    readonly rtcTopologyExecutionRepository?: RtcTopologyExecutionRepository;
    readonly rtcTopologyDelivery?: RtcTopologyDeliveryRuntime;
    readonly rtcTopologyReplay?: RtcTopologyReplayRuntime;
    readonly readiness: Promise<void>;
    readonly healthFailure?: Promise<never>;
}
