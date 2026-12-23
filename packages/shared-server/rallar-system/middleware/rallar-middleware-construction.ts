import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliverySettlementSink } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALInboundRuntimeStores,
    ALVolatileInboundRuntimeStores
} from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import type { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundRuntimeDiagnosticsSink } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundDequeuedAdmission } from '@shared/alm/outbound/lane/al-outbound-dequeued-admission.ts';
import type { ALReceiptRecordStores } from '@shared/alm/receipt-record/al-receipt-record-stores.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import type { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import type { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import type { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import type { WsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import type {
    WsCapturedRecipientEligibilityFilters,
    WsDeliveryDiagnosticsSink,
    WsServerInboundConnectionScopeReader,
    WsServerTargetResolver
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsOutboxProducerProvenanceReader } from '@shared/services/ws-queue-box-server/ws-queue-box-server-dequeue-authority.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import type { WsQueueBoxServerReceiptLosses } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts';
import type { WsQueueBoxServerReceiptObserver } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-observation.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import type { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import type { AppAdminInboxService } from '../admin-operations/inbox/app-admin-inbox-service.ts';
import type { AppAuthInboxService } from '../auth/inbox/app-auth-inbox-service.ts';
import type { AppClientInboxService } from '../client-state/inbox/app-client-inbox-service.ts';
import type { ClientStateRepository } from '../client-state/persistence/client-state-repository.ts';
import type { AppCrdtInboxService } from '../crdt/inbox/app-crdt-inbox-service.ts';
import type { GroupStateInboxService } from '../group-state/inbox/group-state-inbox-service.ts';
import type { GroupStateRepository } from '../group-state/persistence/group-state-repository.ts';
import type { RallarTimingSink } from '../observability/timing.ts';
import type { AppInboxCompletionNoticeChannel } from '../queue-pubsub/app-inbox-completion-notice.ts';
import type { InstallLiveWsNoticeSubscriberInput } from '../queue-pubsub/live-ws-notice-subscriber.ts';
import type {
    CreateQueueBoxPubSubOutboxPublisherOptions,
    InstallQueueBoxPubSubBridgeOptions
} from '../queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { RoomSendReceivers } from '../queue-pubsub/room-send-receivers.ts';
import type { RtcRttInboxService } from '../rtc-rtt/inbox/rtc-rtt-inbox-service.ts';
import type { TopologyInboxService } from '../topology/inbox/topology-inbox-service.ts';
import type { RtcTopologyExecutionRepository } from '../topology/persistence/rtc-topology-execution-repository.ts';
import type { RtcTopologyPublicationRepository } from '../topology/publication/rtc-topology-publication-repository.ts';
import type { RtcTopologyDeliveryRuntime } from '../topology/replay/delivery/rtc-topology-delivery-runtime.ts';
import type { WsServerTargetResolutionOptions } from '../websocket/targets/ws-server-target-resolution-options.ts';
import type {
    RallarAdminInboxServiceFactory,
    RallarAuthInboxServiceFactory,
    RallarCrdtInboxServiceFactory
} from './rallar-middleware-inbox-service-factories.ts';
import type { RtcTopologyReplayRuntime } from './rallar-middleware-runtime.ts';

export interface RallarGroupStateInboxServiceFactoryInput {
    readonly inboxQueueReader: InboxQueueReader;
    readonly outboxQueueReader: OutboxQueueReader;
    readonly wsQBoxServerService: WsQueueBoxServerService;
    readonly appInboxResilience: ResourceInboxResilience;
    readonly appOutboxResilience: ResourceInboxResilience;
    readonly wakeQueueEngine: () => void;
}

export interface RallarTopologyInboxServiceFactoryInput {
    readonly inboxQueueReader: InboxQueueReader;
    readonly appInboxResilience: ResourceInboxResilience;
    readonly wakeQueueEngine: () => void;
}

export interface RallarRtcRttInboxServiceFactoryInput {
    readonly inboxQueueReader: InboxQueueReader;
    readonly appInboxResilience: ResourceInboxResilience;
    readonly wakeQueueEngine: () => void;
}

export interface RallarAppClientInboxServiceFactoryInput {
    readonly inboxQueueReader: InboxQueueReader;
    readonly wsQBoxServerService: WsQueueBoxServerService;
    readonly appInboxResilience: ResourceInboxResilience;
    readonly wakeQueueEngine: () => void;
}

/** The dequeue-pass timing on the shared inbox and outbox readers: the server's lines, not any one service's. */
export interface RallarMiddlewareDequeuePassTimingOptions {
    readonly database: Pick<PSqlSql, 'getExecutorCounters'>;
    readonly serviceId: string;
    readonly sink: RallarTimingSink;
}

export interface RallarMiddlewareResilience {
    readonly inbox: ResourceInboxResilience;
    readonly outbox: ResourceInboxResilience;
    readonly appInbox?: ResourceInboxResilience;
    readonly appOutbox: ResourceInboxResilience;
}

export interface CreateRallarMiddlewareOptions {
    readonly inbox: QueueBoxResourceEntryRepository;
    readonly outbox?: QueueBoxResourceEntryRepository;
    readonly appInboxDequeueOptions: InboxQueueReader.Options;
    /** Absent when AppInbox phase timing is off. */
    readonly appInboxDequeuePassTiming?: RallarMiddlewareDequeuePassTimingOptions;
    readonly webSocketServer?: JsonWebSocketServer;
    readonly wsRuntimeName?: string;
    readonly targetResolver?: WsServerTargetResolver;
    readonly readWsOutboxProducerProvenance?: WsOutboxProducerProvenanceReader;
    readonly readAuthenticatedConnectionScope: WsServerInboundConnectionScopeReader['readAuthenticatedConnectionScope'];
    readonly findGroupSnapshotByRef?: WsServerTargetResolutionOptions['findGroupSnapshotByRef'];
    /** Reads the room's current state for a send to an admitted session that `findGroupSnapshotByRef` does not show. */
    readonly readCurrentGroupSnapshot?: RoomSendReceivers.Dependencies['readCurrentRoom'];
    readonly findClientSnapshotByRef?: WsServerTargetResolutionOptions['findClientSnapshotByRef'];
    readonly now?: WsServerTargetResolutionOptions['now'];
    readonly grantedTopics: WsServerTargetResolutionOptions['grantedTopics'];
    /**
     * The per-attempt re-checks of captured outbox audiences (D498): the durable one judges the dequeue and the retry,
     * the socket one a send its dequeue judged, the local one every other send.
     */
    readonly capturedRecipientEligibilityFilters?: WsCapturedRecipientEligibilityFilters;
    readonly inboundStores?: ALInboundRuntimeStores;
    /**
     * The instance-local memory pair a volatile message is admitted and delivered from; `undefined` keeps every
     * message in `inboundStores`. `keepsVolatileMessageInMemory` chooses which volatile messages stay here.
     */
    readonly inboundVolatileStores: ALVolatileInboundRuntimeStores | undefined;
    readonly outboundStores?: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly wsDeliveryDiagnostics?: WsDeliveryDiagnosticsSink;
    readonly wsOutboundDiagnostics?: ALOutboundRuntimeDiagnosticsSink;
    readonly wsInboundDiagnostics?: ALInboundRuntimeDiagnosticsSink;
    readonly wsReceiptObserver?: WsQueueBoxServerReceiptObserver;
    /** The WS server's count of the receipts it loses; absent, the server counts them in a counter of its own. */
    readonly wsReceiptLosses?: WsQueueBoxServerReceiptLosses;
    /** What the WS server's capacity gates count; absent, the server counts at the default figures in counts of its own. */
    readonly wsCapacityCounts?: WsQueueBoxServerCapacityCounts;
    /** The WS server's count of the parks it loses; absent, the server counts them in a counter of its own. */
    readonly wsParkLosses?: ALInboundParkLosses;
    readonly wsDequeueTiming?: ALOutboundDequeuedAdmission.TimingSink;
    /** The WS server's settlement sink; absent, the server's own receipts are settled but observed by nobody. */
    readonly wsOutboundSettlements?: ALDeliverySettlementSink;
    readonly createGroupStateInboxService: (
        input: RallarGroupStateInboxServiceFactoryInput
    ) => GroupStateInboxService;
    readonly createTopologyInboxService: (
        input: RallarTopologyInboxServiceFactoryInput
    ) => TopologyInboxService;
    readonly createRtcRttInboxService: (
        input: RallarRtcRttInboxServiceFactoryInput
    ) => RtcRttInboxService;
    readonly createAppClientInboxService: (
        input: RallarAppClientInboxServiceFactoryInput
    ) => AppClientInboxService;
    readonly createAppAuthInboxService?: RallarAuthInboxServiceFactory;
    readonly createAppAdminInboxService?: RallarAdminInboxServiceFactory;
    readonly createAppCrdtInboxService?: RallarCrdtInboxServiceFactory;
    readonly resilience: RallarMiddlewareResilience;
    readonly clientsRepository: ClientStateRepository;
    readonly groupsRepository: GroupStateRepository;
    readonly rtcTopologyPublicationRepository?: RtcTopologyPublicationRepository;
    readonly rtcTopologyExecutionRepository?: RtcTopologyExecutionRepository;
    readonly rtcTopologyDelivery?: RtcTopologyDeliveryRuntime;
    readonly rtcTopologyReplay?: RtcTopologyReplayRuntime;
    /** The instance's end of the QueueBox pub/sub bridge: its publisher's options and its subscription's. */
    readonly queuePubSubBridge?:
        & Omit<
            CreateQueueBoxPubSubOutboxPublisherOptions,
            'receiptObserver' | 'capturedRecipientEligibilityFilters' | 'roomSendReceivers'
        >
        & Omit<
            InstallQueueBoxPubSubBridgeOptions,
            'publisher' | 'wsQBoxServerService' | 'onSubscribed' | 'wakeQueueEngine'
        >;
    readonly liveWsNoticeSubscriber?: Omit<
        InstallLiveWsNoticeSubscriberInput,
        'inboundStores' | 'resolveBroadRecipientSessionIds' | 'sendToTargetsWithResult'
    >;
    /**
     * Which volatile messages a WS server admits and delivers from its memory pair. Absent on a single instance: every
     * volatile message. On a cluster only an instance-local one may, since another instance proves an ACK and reads an
     * oversized live notice's message from the shared store.
     */
    readonly keepsVolatileMessageInMemory?: (message: ALMessage) => boolean;
    /**
     * The receipt record the WS server counts receipts in, which every instance of one deployment shares. Required, so
     * no composition that shares its other stores falls back to a record of its own.
     */
    readonly receiptRecordStores: ALReceiptRecordStores;
    /** The notice channel that wakes a waiter whose entry another instance completed; absent on a single instance. */
    readonly appInboxCompletionNotices?: AppInboxCompletionNoticeChannel;
    readonly readiness?: Promise<void>;
    readonly healthFailure?: Promise<never>;
}

export interface RallarMiddlewareInfrastructure {
    readonly wsQBoxServerService: WsQueueBoxServerService;
    readonly inboxQueueReader: InboxQueueReader;
    readonly outboxQueueReader: OutboxQueueReader;
    readonly appInboxResilience: ResourceInboxResilience;
    readonly appOutboxResilience: ResourceInboxResilience;
    readonly queuePubSubBridgeReadiness: Promise<void>;
    readonly liveWsNoticeSubscriberReadiness: Promise<void>;
    readonly stopReceivingClusterNotices: () => void;
    readonly wakeQueueEngine: () => void;
}

export interface RallarMiddlewareInboxServices {
    readonly groupStateInboxService: GroupStateInboxService;
    readonly topologyInboxService: TopologyInboxService;
    readonly rtcRttInboxService: RtcRttInboxService;
    readonly appClientInboxService: AppClientInboxService;
    readonly appAuthInboxService?: AppAuthInboxService;
    readonly appAdminInboxService?: AppAdminInboxService;
    readonly appCrdtInboxService?: AppCrdtInboxService;
}
