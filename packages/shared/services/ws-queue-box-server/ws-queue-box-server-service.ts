import { Temporal } from '@js-temporal/polyfill';
import { SessionViewObservers } from './session-view-observers.ts';

import { AL_WS_SERVER_CAPABILITIES, toALCarrierQosInputProvider } from '../../al-contracts/al-carrier-capabilities.ts';
import {
    isRoomScopedALMessage,
    readALTargetGroupRef,
    type ALMessage
} from '../../al-contracts/al-contract.ts';
import type { ALAckPayload, ALNackPayload, ALRepairPayload } from '../../al-contracts/al-control.ts';
import {
    decodeALMessageValue,
    decodePersistedALMessageRow,
    decodePersistedALMessageValue,
    type ALMessageRejection
} from '../../al-contracts/al-message-persistence-validation.ts';
import {
    AL_GAP_NACK_RELAY_HOP_LIMIT,
    AL_MESSAGE_RESOURCE_LIMITS
} from '../../al-contracts/al-message-resource-limits.ts';
import {
    type ALQosInputProvider,
    type ALQosNormalizationResult
} from '../../al-contracts/al-policy.ts';
import { isALWorldBroadcast } from '../../al-contracts/is-al-world-broadcast.ts';
import { isALFastMessage } from '../../al-contracts/publication/is-al-fast-message.ts';
import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundPendingAckSnapshot } from '../../alm/al-runtime-state-snapshots.ts';
import { isALControlIdentityConflict } from '../../alm/delivery/al-control-identity-conflict.ts';
import type { ALDeliverySettlementSink } from '../../alm/delivery/al-delivery-lifecycle.ts';
import {
    ALInboundMessageRuntime,
    type ALInboundRuntimeStores,
    type ALVolatileInboundRuntimeStores
} from '../../alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '../../alm/inbound/al-inbound-runtime-diagnostics.ts';
import { createDefaultALInboundRuntimeResources } from '../../alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { ALInboundParkLosses } from '../../alm/inbound/lane/al-inbound-park-losses.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '../../alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import type { ALOutboundPlanningAuthority } from '../../alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundCapturedPolicy } from '../../alm/outbound/admission/al-outbound-admission-validation.ts';
import {
    ALOutboundMessageRuntime,
    type ALOutboundDispatchPlan,
    type ALOutboundEnqueueResult,
    type ALOutboundRepairRequest,
    type ALOutboundRuntimeDiagnosticsSink,
    type ALOutboundRuntimeStores,
    type ALOutboundSettledSendResult
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import { reconstructALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '../../alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { ALOutboundDequeuedAdmission } from '../../alm/outbound/lane/al-outbound-dequeued-admission.ts';
import {
    createALOutboundReceiptWorkEvidence,
    toALOutboundReceiptFacts,
    type ALOutboundReceiptWorkEvidence
} from '../../alm/outbound/lane/al-outbound-receipt-observation.ts';
import {
    createInMemoryALReceiptRecordStores,
    type ALReceiptRecordStores
} from '../../alm/receipt-record/al-receipt-record-stores.ts';
import type { ALReceiptRecord } from '../../alm/receipt-record/al-receipt-record.ts';
import { ALWorkBatchObservations } from '../../alm/work/al-work-batch-observations.ts';
import { EnqueuedType } from '../../api/api-config.ts';
import type { StateScope } from '../../api/state-types.ts';
import type { QueueBoxResourceEntryRepository } from '../../queuebox/queue-box-types.ts';
import type { ResourceInboxResilience } from '../../queuebox/resource-inbox/resource-inbox-resilience.ts';
import type { ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { Either } from '../../resilience/Either.ts';
import { createDefaultBackgroundTimers, type Timers } from '../../resilience/timers.ts';
import { toError } from '../../resilience/to-error.ts';
import { HeldSendChain } from '../../websocket/held-send-chain.ts';
import {
    JsonWebSocketServer,
    type ConnectionContext,
    type EncodedJsonWebSocketMessage
} from '../../websocket/json-web-socket-server.ts';
import type { InboxOutboxEngine } from '../inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '../queue-box-utilities.ts';
import type {
    OnDirectWebSocketServerMessageCallback,
    OnWebSocketServerMessageCallback
} from '../queue-message-callbacks.ts';
import {
    createDefaultWsQueueBoxServerCapacityCounts,
    type WsQueueBoxServerCapacityCounts
} from './capacity/ws-queue-box-server-capacity-counts.ts';
import { WsQueueBoxServerConnectionCapacity } from './capacity/ws-queue-box-server-connection-capacity.ts';
import { WsQueueBoxServerSenderCapacity } from './capacity/ws-queue-box-server-sender-capacity.ts';
import { decodeWsQueueBoxServerPreparedMessage } from './decode-ws-queue-box-server-prepared-message.ts';
import { WsQueueBoxServerCapacityNack } from './ingress/ws-queue-box-server-capacity-nack.ts';
import { WsQueueBoxServerNoneKeptReports } from './ingress/ws-queue-box-server-none-kept-reports.ts';
import { WsQueueBoxServerSocketIngress } from './ingress/ws-queue-box-server-socket-ingress.ts';
import type { WsQueueBoxServerFirstLivePublicationDto } from './live-resend/compute-ws-queue-box-server-live-resend-entry.ts';
import { WsQueueBoxServerLiveResend } from './live-resend/ws-queue-box-server-live-resend.ts';
import { toWsQueueBoxServerOrderingReport } from './ordering-report/to-ws-queue-box-server-ordering-report.ts';
import { readWsQueueBoxServerIngressAdmission } from './receipt/read-ws-queue-box-server-ingress-admission.ts';
import { resolveWsQueueBoxServerReceiptTerms } from './receipt/resolve-ws-queue-box-server-receipt-terms.ts';
import type { WsQueueBoxServerOwnPendingReceipt } from './receipt/to-ws-queue-box-server-own-receipt-opening.ts';
import { toWsQueueBoxServerUnconfirmedRepairRequest } from './receipt/to-ws-queue-box-server-unconfirmed-repair-request.ts';
import {
    toWsQueueBoxServerCapturedSendInput,
    toWsQueueBoxServerHeldSessionPolicy
} from './scope/to-ws-queue-box-server-captured-send-input.ts';
import { toWsQueueBoxServerJudgedDrops } from './scope/to-ws-queue-box-server-judged-drops.ts';
import { toWsQueueBoxServerRecipientCopy } from './scope/to-ws-queue-box-server-recipient-copy.ts';
import { WsQueueBoxServerClusterPublication } from './ws-queue-box-server-cluster-publication.ts';
import {
    type WsCapturedRecipientEligibilityFilters,
    type WsDeliveryDiagnosticsSink,
    type WsOutboxDeliveryOutcome,
    type WsServerInboundAuthorizer,
    type WsServerInboundConnectionScopeReader,
    type WsServerLiveSendInputDto,
    type WsServerLiveSendResult,
    type WsServerTargetResolver
} from './ws-queue-box-server-contracts.ts';
import { WsQueueBoxServerControlDelivery } from './ws-queue-box-server-control-delivery.ts';
import { WsQueueBoxServerDeliveryReporting } from './ws-queue-box-server-delivery-reporting.ts';
import {
    assertWsQueueBoxServerCapturedPolicyAuthorizesRow,
    WsQueueBoxServerDequeueAuthority,
    type WsOutboxProducerProvenanceReader
} from './ws-queue-box-server-dequeue-authority.ts';
import { WsQueueBoxServerInboundAuthority } from './ws-queue-box-server-inbound-authority.ts';
import { WsQueueBoxServerInboundDelivery } from './ws-queue-box-server-inbound-delivery.ts';
import { closeLoggedOutSessionSocket, WsQueueBoxServerLiveDelivery } from './ws-queue-box-server-live-delivery.ts';
import {
    WsQueueBoxServerOutboundPlanning,
    type WsQueueBoxServerOutboundPhase,
    type WsQueueBoxServerPreparedMessage
} from './ws-queue-box-server-outbound-planning.ts';
import {
    toWsQueueBoxServerReplayedAdmittedMessage,
    WsQueueBoxServerReceiptAggregation
} from './ws-queue-box-server-receipt-aggregation.ts';
import { WsQueueBoxServerReceiptLosses } from './ws-queue-box-server-receipt-losses.ts';
import {
    recordWsQueueBoxServerReceiptObservation,
    type WsQueueBoxServerReceiptObserver
} from './ws-queue-box-server-receipt-observation.ts';
import { WsQueueBoxServerTargetResolution } from './ws-queue-box-server-target-resolution.ts';
import { WsQueueBoxServerTrackOrder, type WsOutsideAudienceJudgement } from './ws-queue-box-server-track-order.ts';

interface WsQueueBoxServerPreparedRecipientInput {
    readonly prepared: Extract<
        WsQueueBoxServerPreparedMessage,
        { kind: 'recipient' | 'scoped-recipient' | 'room-recipient' | 'invalidated-session'; }
    >;
    readonly lifecycle: ALOutboundMessageRuntime.SendLifecycle;
    readonly message: ALMessage;
    readonly transport: JsonWebSocketServer.SendEvidence | undefined;
}

interface WsQueueBoxServerLiveDeliveryOwners {
    readonly targetResolution: WsQueueBoxServerTargetResolution;
    readonly clusterPublication: WsQueueBoxServerClusterPublication;
    readonly deliveryReporting: WsQueueBoxServerDeliveryReporting;
    readonly liveDelivery: WsQueueBoxServerLiveDelivery;
}

interface WsQueueBoxServerReceiptRouting {
    readonly receipts: WsQueueBoxServerReceiptAggregation;
    readonly controlDelivery: WsQueueBoxServerControlDelivery;
}

export namespace WsQueueBoxServerService {
    export interface Input {
        readonly creationNow?: QueueBoxUtilities.CreationClock;
        readonly queueEngine?: InboxOutboxEngine;
        readonly outbox: QueueBoxResourceEntryRepository;
        readonly socket: JsonWebSocketServer;
        readonly name: string;
        readonly qosProvider?: ALQosInputProvider;
        readonly targetResolver?: WsServerTargetResolver;
        readonly readProducerProvenance?: WsOutboxProducerProvenanceReader;
        /**
         * The per-attempt re-checks of captured audiences (D498): the durable one judges every row at each dequeue and
         * repair, the local one a frozen row's awaited send.
         */
        readonly capturedRecipientEligibilityFilters?: WsCapturedRecipientEligibilityFilters;
        /** Bounds each re-check's read; background timers by default. */
        readonly timers?: Timers;
        readonly inboundStores?: ALInboundRuntimeStores;
        /** The memory pair a volatile message is admitted and delivered from; `undefined`, every message takes `inboundStores`. */
        readonly inboundVolatileStores: ALVolatileInboundRuntimeStores | undefined;
        /** Absent on a single instance: no other instance exists, so no dequeued row is published. */
        readonly clusterPublisher?: WsQueueBoxServerClusterPublication.Publisher;
        readonly outboundStores?: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
        readonly receiptRecordStores?: ALReceiptRecordStores;
        readonly outboundDiagnostics?: ALOutboundRuntimeDiagnosticsSink;
        readonly outboundSettlements?: ALDeliverySettlementSink;
        readonly inboundDiagnostics?: ALInboundRuntimeDiagnosticsSink;
        readonly receiptObserver?: WsQueueBoxServerReceiptObserver;
        /** The receipts this server loses, counted in memory; a counter of its own when absent. */
        readonly receiptLosses?: WsQueueBoxServerReceiptLosses;
        /** What the capacity gates count, and the figures they judge by; default figures in counts of its own when absent. */
        readonly capacityCounts?: WsQueueBoxServerCapacityCounts;
        /** The signals the sender gate exempts from its rates and its ledger; none when absent. */
        readonly isExemptSignal?: (message: ALMessage) => boolean;
        /** The parks this server loses, counted in memory; a counter of its own when absent. */
        readonly parkLosses?: ALInboundParkLosses;
        readonly dequeueTiming?: ALOutboundDequeuedAdmission.TimingSink;
        readonly dequeueResilience?: ResourceInboxResilience;
        readonly outboundDeliveryOutcome?: (outcome: WsOutboxDeliveryOutcome) => void;
        readonly deliveryDiagnostics?: WsDeliveryDiagnosticsSink;
        readonly authorizeInboundMessage?: (message: ALMessage) => Either<ALMessageRejection, ALMessage>;
        /** A connection it proves no current scope for has every AL frame refused. */
        readonly readAuthenticatedConnectionScope:
            WsServerInboundConnectionScopeReader['readAuthenticatedConnectionScope'];
        /**
         * Whether inbound ALM forwarding relays room-scoped messages, world broadcasts and unicasts (default
         * true, the standalone service contract). A composition that installs a
         * topic router with a room authorizer must pass false: the router owns
         * that fanout behind its authorization and the topic's fanout, and relaying here would
         * deliver messages the authorizer rejects or the topic does not fan out
         * (and double-deliver the ones it accepts).
         */
        readonly forwardsRoomScopedMessages?: boolean;
    }

    export interface HeldRowSend {
        readonly message: ALMessage;
        readonly entry: ResourceEntry;
        readonly policy: ALOutboundCapturedPolicy;
        readonly sentPositions: Readonly<Record<string, number>> | null;
    }

    export interface EnqueueAuthority {
        /**
         * The room audience a router admitted the message to. It travels with the outbound row, never on
         * the wire, and narrows every later plan of the message to that audience.
         */
        readonly admittedAudience: readonly string[] | undefined;
        /**
         * On a granted topic, the connection generation each admitted session's live subscription asserted when the
         * router admitted it; every later dispatch step compares it. Undefined for every other topic.
         */
        readonly admittedConnectionGenerationIds: Readonly<Record<string, string>> | undefined;
        /** The scope a producer proved for a unicast that names no group. */
        readonly recipientScope: StateScope | undefined;
    }

    export interface Dependencies {
        readonly creationNow: QueueBoxUtilities.CreationClock;
        readonly socket: JsonWebSocketServer;
        readonly name: string;
        readonly qosProvider: ALQosInputProvider;
        readonly targetResolver: WsServerTargetResolver;
        readonly readProducerProvenance: WsOutboxProducerProvenanceReader | undefined;
        readonly capturedRecipientEligibilityFilters: WsCapturedRecipientEligibilityFilters | undefined;
        readonly timers: Timers;
        readonly inboundRuntime: ALInboundMessageRuntime.Resources;
        /** Absent on a single instance: no other instance exists, so no dequeued row is published. */
        readonly clusterPublisher: WsQueueBoxServerClusterPublication.Publisher | undefined;
        readonly outboundRuntime: ALOutboundMessageRuntime.Resources<WsQueueBoxServerPreparedMessage>;
        readonly receiptRecordStores: ALReceiptRecordStores;
        readonly dequeueResilience: ResourceInboxResilience;
        readonly outboundDiagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
        readonly outboundSettlements: ALDeliverySettlementSink | undefined;
        readonly inboundDiagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
        /** Absent, no receipt observation is recorded and no control identity is captured for one. */
        readonly receiptObserver: WsQueueBoxServerReceiptObserver | undefined;
        readonly receiptLosses: WsQueueBoxServerReceiptLosses;
        readonly capacityCounts: WsQueueBoxServerCapacityCounts;
        readonly isExemptSignal: (message: ALMessage) => boolean;
        readonly parkLosses: ALInboundParkLosses;
        /** Absent, the dequeued admission's stage timings are not reported. */
        readonly dequeueTiming: ALOutboundDequeuedAdmission.TimingSink | undefined;
        readonly outboundDeliveryOutcome: ((outcome: WsOutboxDeliveryOutcome) => void) | undefined;
        readonly deliveryDiagnostics: WsDeliveryDiagnosticsSink | undefined;
        readonly authorizeInboundMessage: (message: ALMessage) => Either<ALMessageRejection, ALMessage>;
        readonly readAuthenticatedConnectionScope:
            WsServerInboundConnectionScopeReader['readAuthenticatedConnectionScope'];
        readonly forwardsRoomScopedMessages: boolean;
    }
}

export class WsQueueBoxServerService implements WsQueueBoxServerClusterPublication.LocalDelivery {
    readonly sessionViewObservers = new SessionViewObservers();
    private static readonly READINESS_RETRY_AFTER_MS = 50;

    public static readonly OUTBOX_ENQUEUE_TYPE = EnqueuedType.WS_OUTBOX;
    public static readonly OUTBOX_DEQUEUE_TYPES = new Set<string>([
        this.OUTBOX_ENQUEUE_TYPE
    ]);

    private readonly clusterPublication: WsQueueBoxServerClusterPublication;
    private readonly inboundRuntime: ALInboundMessageRuntime;
    private readonly outboundRuntime: ALOutboundMessageRuntime<WsQueueBoxServerPreparedMessage>;
    private readonly admissionStore: WsQueueBoxServerService.Dependencies['outboundRuntime']['admissionStore'];
    private readonly dequeueAuthority: WsQueueBoxServerDequeueAuthority;
    private readonly targetResolution: WsQueueBoxServerTargetResolution;
    private readonly liveDelivery: WsQueueBoxServerLiveDelivery;
    private readonly deliveryReporting: WsQueueBoxServerDeliveryReporting;
    private readonly outboundPlanning: WsQueueBoxServerOutboundPlanning;
    /** Counts receiver ACKs in the receipt record and routes every other control to the server's own outbound owner. */
    private readonly receipts: WsQueueBoxServerReceiptAggregation;
    private readonly controlDelivery: WsQueueBoxServerControlDelivery;
    /** Sends a receipted live-path room send again to the recipients its receipt has not counted. */
    private readonly liveResend: WsQueueBoxServerLiveResend;
    private readonly trackOrder: WsQueueBoxServerTrackOrder;
    private readonly inboundAuthority: WsQueueBoxServerInboundAuthority;
    private readonly inboundDelivery: WsQueueBoxServerInboundDelivery;
    private readonly directCallbacks = new Map<string, OnDirectWebSocketServerMessageCallback>();
    private fastCallback: OnDirectWebSocketServerMessageCallback | undefined;
    private readonly socketIngress: WsQueueBoxServerSocketIngress;
    private readonly readAuthenticatedConnectionScope:
        WsServerInboundConnectionScopeReader['readAuthenticatedConnectionScope'];
    private readonly forwardsRoomScopedMessages: boolean;
    private readonly clock: ALOutboundMessageRuntime.Clock;
    private readonly creationNow: QueueBoxUtilities.CreationClock;
    private readonly receiptObserver: WsQueueBoxServerReceiptObserver | undefined;
    private readonly heldSends = new HeldSendChain();
    public readonly outbox: QueueBoxResourceEntryRepository;
    public readonly socket: JsonWebSocketServer;
    public readonly name: string;
    private readonly inboundNamespace: string;

    constructor(dependencies: WsQueueBoxServerService.Dependencies) {
        this.clock = dependencies.outboundRuntime.clock;
        this.creationNow = dependencies.creationNow;
        this.receiptObserver = dependencies.receiptObserver;
        this.outbox = dependencies.outboundRuntime.workQueue;
        this.admissionStore = dependencies.outboundRuntime.admissionStore;
        this.socket = dependencies.socket;
        this.name = dependencies.name;
        this.inboundNamespace = dependencies.inboundRuntime.admissionStore.namespace;
        this.readAuthenticatedConnectionScope = dependencies.readAuthenticatedConnectionScope;
        this.forwardsRoomScopedMessages = dependencies.forwardsRoomScopedMessages;
        const liveDeliveryOwners = this.createLiveDeliveryOwners(dependencies);
        this.targetResolution = liveDeliveryOwners.targetResolution;
        this.clusterPublication = liveDeliveryOwners.clusterPublication;
        this.deliveryReporting = liveDeliveryOwners.deliveryReporting;
        this.liveDelivery = liveDeliveryOwners.liveDelivery;
        this.outboundPlanning = this.createOutboundPlanning(dependencies);
        this.dequeueAuthority = this.createDequeueAuthority(dependencies);
        this.outboundRuntime = this.createOutboundRuntime(dependencies);
        const receiptRouting = this.createReceiptRouting(dependencies);
        this.receipts = receiptRouting.receipts;
        this.controlDelivery = receiptRouting.controlDelivery;
        this.liveResend = this.createLiveResend(dependencies);
        this.trackOrder = this.createTrackOrder(dependencies);
        this.inboundAuthority = this.createInboundAuthority(dependencies);
        this.inboundDelivery = this.createInboundDelivery(dependencies);
        this.inboundRuntime = this.createInboundRuntime(dependencies);
        this.socketIngress = this.createSocketIngress(dependencies);
        this.registerSocketIngress();
    }

    private createLiveDeliveryOwners(
        dependencies: WsQueueBoxServerService.Dependencies
    ): WsQueueBoxServerLiveDeliveryOwners {
        const targetResolution = new WsQueueBoxServerTargetResolution({
            socket: dependencies.socket,
            targetResolver: dependencies.targetResolver
        });
        const clusterPublication = new WsQueueBoxServerClusterPublication({
            publisher: dependencies.clusterPublisher,
            creationNow: this.creationNow,
            targetResolution,
            canonicalScope: this.admissionStore.canonicalScope,
            clock: this.clock,
            receiptObserver: this.receiptObserver,
            serverPeerId: this.name
        });
        const deliveryReporting = new WsQueueBoxServerDeliveryReporting({
            outboundOutcome: dependencies.outboundDeliveryOutcome,
            diagnostics: dependencies.deliveryDiagnostics
        });
        const liveDelivery = new WsQueueBoxServerLiveDelivery({
            socket: dependencies.socket,
            clock: this.clock,
            targetResolution,
            deliveryReporting,
            readAuthenticatedConnectionScope: this.readAuthenticatedConnectionScope
        });
        return { targetResolution, clusterPublication, deliveryReporting, liveDelivery };
    }

    private createOutboundPlanning(
        dependencies: WsQueueBoxServerService.Dependencies
    ): WsQueueBoxServerOutboundPlanning {
        return new WsQueueBoxServerOutboundPlanning({
            serverPeerId: dependencies.name,
            qosProvider: dependencies.qosProvider,
            targetResolution: this.targetResolution,
            deliveryReporting: this.deliveryReporting
        });
    }

    private createDequeueAuthority(
        dependencies: WsQueueBoxServerService.Dependencies
    ): WsQueueBoxServerDequeueAuthority {
        return new WsQueueBoxServerDequeueAuthority({
            admissionStore: this.admissionStore,
            readProducerProvenance: dependencies.readProducerProvenance,
            targetResolution: this.targetResolution,
            capturedRecipientEligibilityFilters: dependencies.capturedRecipientEligibilityFilters,
            timers: dependencies.timers
        });
    }

    private createReceiptRouting(dependencies: WsQueueBoxServerService.Dependencies): WsQueueBoxServerReceiptRouting {
        const { inboundRuntime } = dependencies;
        const receipts = new WsQueueBoxServerReceiptAggregation({
            serverPeerId: dependencies.name,
            receiptObserver: this.receiptObserver,
            receiptLosses: dependencies.receiptLosses,
            clock: this.clock,
            random: dependencies.outboundRuntime.random,
            newControlId: inboundRuntime.effectPreparation.newControlId,
            qosProvider: dependencies.qosProvider,
            queueEngine: inboundRuntime.queueEngine,
            recordStores: dependencies.receiptRecordStores,
            readIngressAdmission: async (msgId, originPeerId) =>
                await readWsQueueBoxServerIngressAdmission({
                    stores: [inboundRuntime.volatileStores?.admissionStore, inboundRuntime.admissionStore]
                        .filter((store) => store !== undefined),
                    reference: { senderId: originPeerId, msgId },
                    nowMs: this.clock.nowMs(),
                    asksReceipt: (message, senderId) =>
                        resolveWsQueueBoxServerReceiptTerms({
                            message,
                            originPeerId: senderId,
                            serverPeerId: dependencies.name,
                            qosProvider: dependencies.qosProvider
                        }) !== undefined
                }),
            enqueueOutbox: (message, plan) => this.outboundRuntime.enqueueIfAbsent(message, plan),
            liveDelivery: this.liveDelivery,
            acceptServerControl: (message) => this.outboundRuntime.acceptControlMessage(message, 'peer'),
            acceptServerReceipt: (control) => this.outboundRuntime.acceptServerControl(control),
            readOwnPendingReceipt: (msgId) => this.readOwnPendingReceipt(msgId),
            readOwnPendingAck: (msgId) => this.readOwnPendingAck(msgId)
        });
        const controlDelivery = new WsQueueBoxServerControlDelivery({
            liveDelivery: this.liveDelivery,
            clusterPublication: this.clusterPublication,
            outbound: this.outboundRuntime,
            inboundLosses: dependencies.parkLosses
        });
        return { receipts, controlDelivery };
    }

    private createLiveResend(dependencies: WsQueueBoxServerService.Dependencies): WsQueueBoxServerLiveResend {
        const { inboundRuntime } = dependencies;
        return new WsQueueBoxServerLiveResend({
            engine: inboundRuntime.queueEngine,
            clock: this.clock,
            deliveryReporting: this.deliveryReporting,
            resolvePolicy: (message, originPeerId) => this.receipts.resolveClientPolicy(message, originPeerId),
            readReceipt: (ref) => this.receipts.readReceiptView(ref),
            readStoredSend: (reference, nowMs) => inboundRuntime.admissionStore.readDeliverySurface(reference, nowMs)
        });
    }

    private createTrackOrder(dependencies: WsQueueBoxServerService.Dependencies): WsQueueBoxServerTrackOrder {
        return new WsQueueBoxServerTrackOrder({
            admissionStore: this.admissionStore,
            clock: this.clock,
            socket: this.socket,
            receipts: this.receipts,
            outboundPlanning: this.outboundPlanning,
            name: this.name,
            newControlId: dependencies.inboundRuntime.effectPreparation.newControlId
        });
    }

    /**
     * Two steps for a logically receipted row of the server's own, one for any other. An ended message keeps its
     * incomplete row; it proves nothing, so a late ACK of it reaches the outbound owner, which refuses it.
     */
    private async readOwnPendingReceipt(msgId: string): Promise<WsQueueBoxServerOwnPendingReceipt | undefined> {
        const pending = await this.readOwnPendingAck(msgId);
        if (pending === undefined) {
            return undefined;
        }
        const [stored, sent] = await Promise.all([
            this.admissionStore.readStoredMessage(msgId),
            this.admissionStore.readSentMessage(msgId)
        ]);
        return sent === undefined || stored?.ended !== false ? undefined : { message: sent.msg, pending };
    }

    private async readOwnPendingAck(msgId: string): Promise<ALOutboundPendingAckSnapshot | undefined> {
        const pending = await this.admissionStore.readPendingAck({ originPeerId: this.name, msgId });
        return pending !== undefined && isALLogicalReceiptMode(pending.mode) ? pending : undefined;
    }

    private createInboundAuthority(
        dependencies: WsQueueBoxServerService.Dependencies
    ): WsQueueBoxServerInboundAuthority {
        return new WsQueueBoxServerInboundAuthority({
            observesReceipts: this.receiptObserver !== undefined,
            socket: this.socket,
            serverPeerId: this.name,
            clock: this.clock,
            newControlId: dependencies.inboundRuntime.effectPreparation.newControlId,
            targetResolution: this.targetResolution,
            controlDelivery: this.controlDelivery,
            receipts: this.receipts,
            readRelayedRepairRequestRejection: (request, requesterPeerId) =>
                this.readRelayedRepairRequestRejection(request, requesterPeerId),
            authorizeInboundMessage: dependencies.authorizeInboundMessage,
            readAuthenticatedConnectionScope: this.readAuthenticatedConnectionScope
        });
    }

    private createInboundDelivery(
        dependencies: WsQueueBoxServerService.Dependencies
    ): WsQueueBoxServerInboundDelivery {
        return new WsQueueBoxServerInboundDelivery({
            socket: this.socket,
            serverPeerId: this.name,
            clock: this.clock,
            queueEngine: dependencies.inboundRuntime.queueEngine,
            qosProvider: dependencies.qosProvider,
            targetResolution: this.targetResolution,
            liveDelivery: this.liveDelivery,
            authority: this.inboundAuthority,
            routerOwnsRoomAndUnicastFanout: !this.forwardsRoomScopedMessages
        });
    }

    private createOutboundRuntime(
        dependencies: WsQueueBoxServerService.Dependencies
    ): ALOutboundMessageRuntime<WsQueueBoxServerPreparedMessage> {
        return new ALOutboundMessageRuntime<WsQueueBoxServerPreparedMessage>({
            decodePreparedMessage: decodeWsQueueBoxServerPreparedMessage,
            ...dependencies.outboundRuntime,
            // The server charges no ordered track: a browser refuses its own fast track before it sends (R1).
            orderedTrackRate: undefined,
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' },
            dequeue: {
                types: WsQueueBoxServerService.OUTBOX_DEQUEUE_TYPES,
                resilience: dependencies.dequeueResilience
            },
            diagnostics: dependencies.outboundDiagnostics,
            receiptWorkCapture: this.createReceiptWorkCapture(),
            dequeueTiming: dependencies.dequeueTiming,
            settlements: dependencies.outboundSettlements,
            toOutboxEntry: (message: ALMessage) =>
                QueueBoxUtilities.toResourceEntryFromMsg(
                    message,
                    WsQueueBoxServerService.OUTBOX_ENQUEUE_TYPE,
                    this.creationNow()
                ),
            readMessageFromEntry: (entry) => decodePersistedALMessageRow(entry),
            readDequeuedAdmissionAuthority: async (message, batch) =>
                await this.trackOrder.readTrackOrderAuthority(message, batch),
            readDequeueAuthority: async (message, entry) => {
                const read = await this.dequeueAuthority.readDequeueAuthority(message, entry);
                if (read === 'expired') {
                    return read;
                }
                await this.trackOrder.writeOutsideAudience(message, read.dropped, 'durable');
                return read.authority;
            },
            planOutgoingMessage: (message, authority) => this.planWorkDispatch(message, authority, 'immediate'),
            planDequeuedMessage: (message, authority) => this.planWorkDispatch(message, authority, 'dequeue'),
            afterDequeueAdmission: async (message, entry, admission) =>
                await this.publishDequeuedRow(message, entry, admission),
            sendPreparedMessage: async (prepared, _phase, lifecycle) =>
                await this.sendPreparedMessage(prepared, lifecycle),
            planRepairMessage: async (message, request) => await this.planRepairMessage(message, request)
        });
    }

    private createReceiptWorkCapture():
        | ALOutboundReceiptWorkEvidence.Capture<WsQueueBoxServerPreparedMessage>
        | undefined {
        return this.receiptObserver === undefined ? undefined : {
            batchObservations: ALWorkBatchObservations,
            createEvidence: createALOutboundReceiptWorkEvidence,
            observer: (observation) =>
                recordWsQueueBoxServerReceiptObservation(this.receiptObserver, {
                    ...observation,
                    serverPeerId: this.name
                })
        };
    }

    /**
     * A logically receipted row of the server's own opens its receipt first; the row's cluster copies are written even
     * when that throws, and then, with no cluster publisher, the sessions it awaits are held for.
     */
    private async publishDequeuedRow(
        message: ALMessage,
        entry: ResourceEntry,
        admission: ALOutboundMessageRuntime.DequeuedAdmission
    ): Promise<void> {
        try {
            await this.writeOwnReceiptOpening(message);
        }
        finally {
            this.sessionViewObservers.acceptCommitted(message);
            const judgedDrops = toWsQueueBoxServerJudgedDrops(admission.committedPolicy, admission.dequeueAuthority);
            await this.clusterPublication.writeDequeuedRow({
                message,
                entry,
                committedPolicy: admission.committedPolicy,
                judgedDrops
            }, this);
            this.sendOrderingReport(message, admission.committedPolicy.admittedAudience, judgedDrops);
            await this.deferUnpublishedRowToAwaitedRecipients(message, entry, admission.committedPolicy);
        }
    }

    /**
     * The ordering report a WS-leg row asked for, sent live to its origin's socket here and never written (ruling 2):
     * after the row's dequeue published it, after a live-only room publication, and from a cluster notice on an
     * instance that holds the origin's socket. It never throws: a report that cannot be built or sent is lost, which the
     * origin's bounded wait covers, and the publication it follows stands.
     */
    sendOrderingReport(
        message: ALMessage,
        audiencePeerIds: readonly string[] | undefined,
        judgedDrops: readonly string[] | undefined
    ): void {
        try {
            const report = toWsQueueBoxServerOrderingReport({
                message,
                audiencePeerIds,
                droppedPeerIds: judgedDrops ?? [],
                serverPeerId: this.name,
                nowMs: this.clock.nowMs()
            });
            if (report !== undefined) {
                this.liveDelivery.sendToResolvedPeer({ peerId: message.id.senderId, message: report });
            }
        }
        catch (error) {
            console.warn(`The ordering report of ${message.id.msgId} was not sent: ${String(error)}`);
        }
    }

    /**
     * A logically receipted publication of the server's own opens its receipt from the pending row its dequeue commit
     * wrote, before any copy a cluster notice publishes can be confirmed. A record failure propagates: the outbound
     * work dequeues the failed attempt again, which re-sends every copy and rewrites the pending row with its attempts
     * reset, while `publishDequeuedRow`'s `try`/`finally` still sends this attempt's cluster copies.
     */
    private async writeOwnReceiptOpening(message: ALMessage): Promise<void> {
        if (
            message.id.senderId !== this.name ||
            !isALLogicalReceiptMode(this.outboundPlanning.resolvePolicy(message).effective.ack.algo)
        ) {
            return;
        }
        const pending = await this.admissionStore.readPendingAck({ originPeerId: this.name, msgId: message.id.msgId });
        if (pending !== undefined) {
            await this.receipts.writeOwnReceiptOpening({ message, pending });
        }
    }

    /**
     * A receipt retry is narrowed by the record first, so a drop it records and the resend it plans skip the answered.
     * A head the record counted complete is ended instead: the count that completed it lost its `end`, and nothing
     * else would end it before its deadline.
     */
    private async planRepairMessage(
        message: ALMessage,
        request: ALOutboundRepairRequest
    ): Promise<ALOutboundDispatchPlan<WsQueueBoxServerPreparedMessage> | undefined> {
        const view = await this.writeRepairView(message, request);
        if (view?.head.phase === 'open' && view.tally.complete) {
            await this.receipts.endReceipt(view.head.opening);
            return undefined;
        }
        const narrowed = toWsQueueBoxServerUnconfirmedRepairRequest(request, view, this.clock.nowMs());
        if (narrowed === undefined) {
            return undefined;
        }
        const audience = await this.dequeueAuthority.readCurrentAudience(message, narrowed, 'durable');
        await this.trackOrder.writeOutsideAudience(
            message,
            toRepairOutsideDrops(audience.dropped, narrowed),
            'durable'
        );
        return this.outboundPlanning.planRepairMessage(message, {
            ...narrowed,
            admittedAudience: audience.eligible,
            audienceJudged: audience.judged,
            supersededPeerIds: this.liveDelivery.resolveSupersededPeerIds(narrowed)
        });
    }

    /**
     * The record's view of the receipt a receipt retry serves, once the record healed what a server publication's
     * record lost; undefined for any other repair.
     */
    private async writeRepairView(
        message: ALMessage,
        request: ALOutboundRepairRequest
    ): Promise<ALReceiptRecord.View | undefined> {
        const servesReceipt = request.trigger === 'ack-timeout' &&
            isALLogicalReceiptMode(this.outboundPlanning.resolvePolicy(message).effective.ack.algo);
        return servesReceipt ? await this.receipts.writeRepairView(message) : undefined;
    }

    /** The work runtime's authority becomes the WS planner's phase-specific request. */
    private planWorkDispatch(
        message: ALMessage,
        authority: ALOutboundPlanningAuthority | undefined,
        phase: WsQueueBoxServerOutboundPhase
    ): ALOutboundDispatchPlan<WsQueueBoxServerPreparedMessage> {
        return this.outboundPlanning.planOutboundMessage({
            message,
            phase,
            hasClusterPublisher: this.clusterPublication.hasPublisher(),
            admittedAudience: authority?.admittedAudience,
            admittedConnectionGenerationIds: authority?.admittedConnectionGenerationIds,
            admittedConnections: authority?.admittedConnections,
            supersededPeerIds: this.liveDelivery.resolveSupersededPeerIds({
                admittedConnections: authority?.admittedConnections
            }),
            audienceJudged: authority?.audienceJudged === true,
            recipientScope: authority?.recipientScope,
            principalTargetId: authority?.principalTargetId,
            sessionInvalidation: authority?.sessionInvalidation,
            accountView: authority?.accountView,
            referenceKey: authority?.referenceKey
        });
    }

    private createInboundRuntime(
        dependencies: WsQueueBoxServerService.Dependencies
    ): ALInboundMessageRuntime {
        return new ALInboundMessageRuntime({
            ...dependencies.inboundRuntime,
            carrier: 'ws',
            orderingObserver: 'every-track',
            appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
            // Its `every-track` lanes never look at a conversation, so none tells a skip.
            onOrderingSkip: () => undefined,
            receiptProofs: { kind: 'carrier-authenticated' },
            readPendingAdmissionAuthority: (message, source) =>
                this.inboundAuthority.readPendingAdmissionAuthority(message, source),
            planIncomingMessage: (message, fromPeerId, runtime) =>
                this.inboundDelivery.planIncomingMessage(message, fromPeerId, runtime),
            canDispatchMessage: (message) => this.inboundDelivery.hasInboxConsumer(message),
            dispatchInboxEntry: (entry, plan, source) => this.inboundDelivery.dispatchInboxEntry(entry, plan, source),
            sendControlMessages: (messages) => this.controlDelivery.sendControlMessages(messages),
            onControlMessage: async (message) => {
                const admitted = await this.receipts.acceptControlMessage(message);
                return admitted !== undefined && isALControlIdentityConflict(admitted) ? admitted : undefined;
            },
            onReplayAdmitted: async (replayed) => {
                const admitted = toWsQueueBoxServerReplayedAdmittedMessage(replayed);
                if (admitted !== undefined) {
                    await this.receipts.writeAdmittedReceipt(admitted);
                }
            },
            readRelayedAckRejection: (ack, controlIdentity, senderScope) =>
                this.readRuntimeProtocolAckRejection(ack, controlIdentity, senderScope),
            readRelayedRepairRequestRejection: (request, requesterPeerId) =>
                this.readRelayedRepairRequestRejection(request, requesterPeerId),
            forwardMessage: (input) => this.inboundDelivery.forwardIncomingMessage(input),
            canForwardMessage: (message) =>
                this.forwardsRoomScopedMessages ||
                (!isRoomScopedALMessage(message) && !isALWorldBroadcast(message) &&
                    message.targets?.mode !== 'unicast'),
            readUpstreamPeerId: () => undefined,
            readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
            isRoutedPeerReady: () => false,
            isLayoutChildPeer: () => false,
            diagnostics: dependencies.inboundDiagnostics,
            parkLosses: dependencies.parkLosses
        });
    }

    private async readRuntimeProtocolAckRejection(
        ack: ALAckPayload,
        controlIdentity: ALMessage['id'],
        senderScope: StateScope
    ): Promise<ALMessageRejection | undefined> {
        return await this.receipts.readRelayedAckRejection(ack, senderScope, {
            stage: 'runtime-protocol',
            controlIdentity: this.receiptObserver === undefined ? undefined : controlIdentity
        });
    }

    /**
     * A session asks for repair of another session's track only on a row this server relays from that origin and
     * admitted the session to (P2, D498); the outbound owner then serves it as it serves an expected repair peer.
     */
    private async readRelayedRepairRequestRejection(
        request: ALNackPayload | ALRepairPayload,
        requesterPeerId: string
    ): Promise<ALMessageRejection | undefined> {
        const stored = await this.admissionStore.readStoredMessage(request.msgId);
        const admitted = stored !== undefined && stored.reference.senderId === request.toPeerId &&
            request.fromPeerId === requesterPeerId &&
            stored.policy.admittedAudience?.includes(requesterPeerId) === true;
        return admitted ? undefined : {
            code: 'unauthorized',
            message: 'AL repair request names no relayed message admitted to its sender'
        };
    }

    /** The gates date a message on the admission's own clock, and hold a track as long as either lane's store keeps it. */
    private createSocketIngress(dependencies: WsQueueBoxServerService.Dependencies): WsQueueBoxServerSocketIngress {
        const { inboundRuntime, capacityCounts } = dependencies;
        const connectionCapacity = new WsQueueBoxServerConnectionCapacity(capacityCounts);
        return new WsQueueBoxServerSocketIngress({
            serverPeerId: this.name,
            receiptObserver: this.receiptObserver,
            inboundAuthority: this.inboundAuthority,
            inboundRuntime: this.inboundRuntime,
            clock: inboundRuntime.clock,
            receipts: this.receipts,
            connectionCapacity,
            isCurrentConnection: (connection) => dependencies.socket.connections.get(connection.id) === connection,
            senderCapacity: new WsQueueBoxServerSenderCapacity({
                counts: capacityCounts,
                trackHoldMs: Math.max(
                    inboundRuntime.admissionStore.orderingTrackTtlMs,
                    inboundRuntime.volatileStores?.admissionStore.orderingTrackTtlMs ?? 0
                ),
                isExemptSignal: dependencies.isExemptSignal
            }),
            // Only the live socket send: a capacity NACK never reaches the control delivery's cluster outbox.
            capacityNack: new WsQueueBoxServerCapacityNack({
                serverPeerId: this.name,
                clock: inboundRuntime.clock,
                newControlId: inboundRuntime.effectPreparation.newControlId,
                liveDelivery: this.liveDelivery,
                targetResolution: this.targetResolution,
                connectionCapacity,
                counts: capacityCounts
            }),
            noneKeptReports: new WsQueueBoxServerNoneKeptReports({
                clock: inboundRuntime.clock,
                connectionCapacity,
                targetResolution: this.targetResolution,
                liveDelivery: this.liveDelivery
            }),
            readDirectCallback: (message) =>
                isALFastMessage(message) ? this.fastCallback : this.directCallbacks.get(message.route.topicId)
        });
    }

    private registerSocketIngress(): void {
        this.socket.onMessageDo(this.name, {
            maxMessageBytes: AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes,
            onMessage: async (connection: ConnectionContext, decode, event) => {
                await this.socketIngress.acceptIncomingFrame({
                    connection,
                    frame: event.data,
                    decode: () => decodeALMessageValue(decode())
                });
            }
        });
        this.socket.onWebsocketCallbacksDo(this.name, {
            onClose: (connection) => this.socketIngress.dropConnection(connection)
        });
    }

    /** Stops ingress and all ALM producers synchronously; resolves after their owned releases finish. */
    async dispose(): Promise<void> {
        this.liveResend.dispose();
        this.inboundAuthority.dispose();
        this.socket.removeOnMessageCallbackById(this.name);
        this.socket.removeWebsocketCallbackById(this.name);
        this.socketIngress.dispose();
        const inboundDisposed = this.inboundRuntime.dispose();
        const receiptsDisposed = this.receipts.dispose();
        const outboundDisposed = this.outboundRuntime.dispose();
        this.inboundDelivery.dispose();
        const disposed = await Promise.allSettled([inboundDisposed, receiptsDisposed, outboundDisposed]);
        for (const outcome of disposed) {
            if (outcome.status === 'rejected') {
                throw toError(outcome.reason);
            }
        }
    }

    authorizeInboundMessagesWith(authorizer: WsServerInboundAuthorizer): void {
        this.inboundAuthority.authorizeInboundMessagesWith(authorizer);
    }

    /** Registers the router's republication once; the service's engine invokes it for each due resend. */
    onLiveResendDueDo(republish: WsQueueBoxServerLiveResend.Republish): void {
        this.liveResend.onResendDueDo(republish);
    }

    /** Never throws: the router reports each first publication of its default fan-out here. */
    scheduleLiveResend(
        publication: WsQueueBoxServerFirstLivePublicationDto | undefined
    ): WsQueueBoxServerLiveResend.ScheduleResult {
        return this.liveResend.schedule(publication);
    }

    onAllInboxMessagesDo(
        callback: OnWebSocketServerMessageCallback<ALMessage>,
        forceUpdate: boolean = false
    ): WsQueueBoxServerService {
        this.inboundDelivery.onAllInboxMessagesDo(callback, forceUpdate);
        return this;
    }

    onAnyInboxMessageDo(
        id: string,
        callback: OnWebSocketServerMessageCallback<ALMessage>
    ): WsQueueBoxServerService {
        this.inboundDelivery.onAnyInboxMessageDo(id, callback);
        return this;
    }

    onInboxMessageDo(
        id: string,
        callback: OnWebSocketServerMessageCallback<ALMessage>
    ): WsQueueBoxServerService {
        this.inboundDelivery.onInboxMessageDo(id, callback);
        return this;
    }

    /** Gives the authorized messages of a topic to `callback` in place of the inbox: none is stored or handed again. */
    onDirectMessageDo(topicId: string, callback: OnDirectWebSocketServerMessageCallback): WsQueueBoxServerService {
        this.directCallbacks.set(topicId, callback);
        return this;
    }

    /** Gives what a client sends as fast to `callback`, not to the inbox (D1425); while there is none, it is refused. */
    onFastMessageDo(callback: OnDirectWebSocketServerMessageCallback): WsQueueBoxServerService {
        this.fastCallback = callback;
        return this;
    }

    removeInboxMessageCallback(id: string): boolean {
        return this.inboundDelivery.removeInboxMessageCallback(id);
    }

    removeAnyInboxMessageCallback(id: string): boolean {
        return this.inboundDelivery.removeAnyInboxMessageCallback(id);
    }

    resolveOutboundPolicy(message: ALMessage): ALQosNormalizationResult {
        return this.outboundPlanning.resolvePolicy(message);
    }

    getInboundNamespace(): string {
        return this.inboundNamespace;
    }

    /** Without an authority the message is the server's own, addressed by its wire targets alone. */
    async enqueueOutboxIfAbsent(
        message: ALMessage,
        authority?: WsQueueBoxServerService.EnqueueAuthority
    ): Promise<ALOutboundEnqueueResult> {
        const dispatchPlan = this.outboundPlanning.planOutboundMessage({
            message,
            phase: 'immediate',
            hasClusterPublisher: this.clusterPublication.hasPublisher(),
            admittedAudience: authority?.admittedAudience,
            admittedConnectionGenerationIds: authority?.admittedConnectionGenerationIds,
            audienceJudged: false,
            recipientScope: authority?.recipientScope
        });
        const outgoingMessage = dispatchPlan.lane !== 'volatile'
            ? decodePersistedALMessageValue(message)
            : message;

        const result = await this.outboundRuntime.enqueueIfAbsent(
            outgoingMessage,
            dispatchPlan
        );
        if (
            result.verdict.kind === 'unroutable' && result.verdict.reason === 'no-route' &&
            result.reason &&
            this.outboundPlanning.isBroadcastWithoutRecipients(
                outgoingMessage,
                result.reason
            )
        ) {
            return {
                ...result,
                entries: [],
                entry: undefined
            };
        }

        return result;
    }

    async acceptIncomingMessage(
        value: unknown,
        connectionId: string
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>> {
        return await this.socketIngress.acceptIncomingMessage(decodeALMessageValue(value), connectionId);
    }

    sendToTargets(message: ALMessage): number {
        return this.liveDelivery.sendToTargets(message);
    }

    /** Whether the message reaches only the audience frozen at its admission (a granted topic, D487). */
    requiresFrozenAudience(message: ALMessage): boolean {
        return this.targetResolution.requiresFrozenAudience(message);
    }

    /**
     * The policy the row's own commit handed over, when there is one, is checked instead of read back; undefined once
     * the admission expired with its message.
     */
    async readCapturedPolicy(
        message: ALMessage,
        entry: ResourceEntry,
        committedPolicy: ALOutboundCapturedPolicy | undefined
    ): Promise<ALOutboundCapturedPolicy | undefined> {
        return await this.dequeueAuthority.readCapturedPolicy(message, entry, committedPolicy);
    }

    sendToTargetsWithResult(input: WsServerLiveSendInputDto): WsServerLiveSendResult {
        return this.liveDelivery.sendToTargetsWithResult(input);
    }

    resolveSupersededPeerIds(policy: Pick<ALOutboundCapturedPolicy, 'admittedConnections'>): readonly string[] {
        return this.liveDelivery.resolveSupersededPeerIds(policy);
    }

    /**
     * Without a cluster publisher the prepared sends reach only sockets already open, so a session whose upgrade
     * committed here but has not opened is held for; with one, the publisher's local send holds instead.
     */
    private async deferUnpublishedRowToAwaitedRecipients(
        message: ALMessage,
        entry: ResourceEntry,
        policy: ALOutboundCapturedPolicy
    ): Promise<void> {
        if (this.clusterPublication.hasPublisher() || !this.socket.expectedConnections.hasExpectations()) {
            return;
        }
        assertWsQueueBoxServerCapturedPolicyAuthorizesRow(message, entry, policy);
        const sentPositions = await this.trackOrder.readSentPositions(message);
        const awaited = this.heldSends.holdForAudience(this.socket.expectedConnections, policy.admittedAudience ?? [], {
            expiresAtEpochMs: entry.audit.expiryTs.epochMilliseconds,
            refusedIds: this.liveDelivery.resolveSupersededPeerIds(policy),
            isRefused: (sessionId) => this.liveDelivery.resolveSupersededPeerIds(policy).includes(sessionId),
            send: (sessionId) =>
                this.sendHeldRow({
                    message,
                    entry,
                    policy: toWsQueueBoxServerHeldSessionPolicy(policy, sessionId),
                    sentPositions
                })
        });
        if (awaited.evictedCount > 0) {
            console.warn('WS outbox hold evicted older rows for awaited sessions', {
                messageId: message.id.msgId,
                evictedCount: awaited.evictedCount
            });
        }
    }

    /**
     * A held send re-checks its one session when the session's socket opens, as every other attempt does (D498), and
     * sends it its own copy; a session the re-check drops, or one a later row of the track reached, is recorded
     * outside.
     */
    private async sendHeldRow(
        { message, entry, policy, sentPositions }: WsQueueBoxServerService.HeldRowSend
    ): Promise<void> {
        const audience = await this.dequeueAuthority.readCurrentAudience(message, policy, 'local');
        await this.trackOrder.writeOutsideAudience(message, audience.dropped, 'open-here');
        const sent = this.liveDelivery.sendToTargetsWithResult(toWsQueueBoxServerCapturedSendInput({
            message,
            key: entry.key,
            policy: { ...policy, admittedAudience: audience.eligible },
            eligibleSessionIds: undefined,
            sentPositions
        }));
        await this.trackOrder.writeOutsideAudience(message, sent.belowPositionPeerIds, 'open-here');
    }

    /** The cluster bridge reads the positions each published row's live copies take their entries from. */
    async readSentPositions(message: ALMessage): Promise<Readonly<Record<string, number>> | null> {
        return await this.trackOrder.readSentPositions(message);
    }

    async writeOutsideAudience(
        message: ALMessage,
        sessionIds: readonly string[],
        judgement: WsOutsideAudienceJudgement
    ): Promise<void> {
        await this.trackOrder.writeOutsideAudience(message, sessionIds, judgement);
    }

    private async sendPreparedMessage(
        prepared: WsQueueBoxServerPreparedMessage,
        lifecycle: ALOutboundMessageRuntime.SendLifecycle
    ): Promise<ALOutboundSettledSendResult> {
        if (prepared.kind === 'account-view') {
            return this.sendPreparedAccountView(prepared, lifecycle);
        }
        if (
            prepared.kind !== 'recipient' && prepared.kind !== 'scoped-recipient' &&
            prepared.kind !== 'room-recipient' && prepared.kind !== 'invalidated-session'
        ) {
            return await this.clusterPublication.writePreparedMessage(prepared, lifecycle, this);
        }
        return await this.sendPreparedRecipient(prepared, lifecycle);
    }

    private sendPreparedAccountView(
        prepared: Extract<WsQueueBoxServerPreparedMessage, { kind: 'account-view'; }>,
        lifecycle: ALOutboundMessageRuntime.SendLifecycle
    ): ALOutboundSettledSendResult {
        if (lifecycle.signal.aborted) {
            return { status: 'cancelled', submissionAttempted: false };
        }
        if (this.clock.nowMs() >= (lifecycle.expiresAtMs ?? 0)) {
            return { status: 'expired', submissionAttempted: false };
        }
        const message = reconstructALOutboundTransportMessage(prepared.message, lifecycle.canonicalMessage);
        const result = this.liveDelivery.sendToTargetsWithResult({
            message,
            accountView: prepared.accountView,
            sentPositions: null,
            expiresAtMs: lifecycle.expiresAtMs
        });
        if (result.failedCount > 0) {
            throw new Error(result.failures.map((failure) => failure.reason).join('; '));
        }
        return result.sentCount > 0
            ? { status: 'sent', submissionAttempted: true }
            : { status: 'no-targets', submissionAttempted: false };
    }

    private async sendPreparedRecipient(
        prepared: Extract<
            WsQueueBoxServerPreparedMessage,
            { kind: 'recipient' | 'scoped-recipient' | 'room-recipient' | 'invalidated-session'; }
        >,
        lifecycle: ALOutboundMessageRuntime.SendLifecycle
    ): Promise<ALOutboundSettledSendResult> {
        const canonical = reconstructALOutboundTransportMessage(prepared.message, lifecycle.canonicalMessage);
        const copy = toWsQueueBoxServerRecipientCopy({
            message: canonical,
            recipientPeerId: prepared.peerId,
            sentPositions: lifecycle.sentPositions
        });
        if (copy.right === undefined) {
            await this.trackOrder.writeOutsideAudience(canonical, [prepared.peerId], 'open-here');
            return { status: 'no-targets', submissionAttempted: false, reason: 'A later row of the track reached it' };
        }
        return this.sendRecipientCopy({ prepared, lifecycle, message: copy.right });
    }

    /** One recipient's copy on its socket, with the transport evidence a receipt observer asks for. */
    private sendRecipientCopy(
        { prepared, lifecycle, message }: Omit<WsQueueBoxServerPreparedRecipientInput, 'transport'>
    ): ALOutboundSettledSendResult {
        const facts = this.receiptObserver === undefined ? undefined : toALOutboundReceiptFacts(message);
        const transport: JsonWebSocketServer.SendEvidence | undefined = facts === undefined
            ? undefined
            : { nativeCall: 'not-called' };
        let result: ALOutboundSettledSendResult | undefined;
        try {
            result = this.writePreparedRecipient({ prepared, lifecycle, message, transport });
            return result;
        }
        finally {
            if (facts !== undefined && transport !== undefined) {
                recordWsQueueBoxServerReceiptObservation(this.receiptObserver, {
                    ...facts,
                    kind: 'receipt-transport',
                    serverPeerId: this.name,
                    transport: 'recipient',
                    nativeCall: transport.nativeCall,
                    connectionId: prepared.connectionId,
                    publisherCall: 'absent',
                    originIsHere: undefined,
                    outcome: result?.status ?? 'threw',
                    submissionAttempted: result?.submissionAttempted,
                    retryAfterMs: result?.retryAfterMs
                }, lifecycle.deferReceiptObservation);
            }
        }
    }

    private writePreparedRecipient(
        { prepared, lifecycle, message, transport }: WsQueueBoxServerPreparedRecipientInput
    ): ALOutboundSettledSendResult {
        if (lifecycle.signal.aborted) {
            return { status: 'cancelled', submissionAttempted: false };
        }
        if (this.clock.nowMs() >= (lifecycle.expiresAtMs ?? 0)) {
            return { status: 'expired', submissionAttempted: false };
        }
        try {
            return this.writeRecipientFrame({ prepared, message, transport });
        }
        catch (error) {
            const runtimeError = toError(error);
            this.deliveryReporting.recordOutcome({
                status: 'retryable-transport-failure',
                messageId: message.id.msgId,
                reason: runtimeError.message
            });
            throw runtimeError;
        }
        finally {
            if (prepared.kind === 'invalidated-session') {
                closeLoggedOutSessionSocket(this.socket, prepared.sessionInvalidation.sessionId);
            }
        }
    }

    /**
     * A socket that is not open may yet open, so its copy waits; a logged-out session's socket is closed after this
     * attempt whatever it did (D1141), so its frame has nothing to wait for and is no target instead.
     */
    private writeRecipientFrame(
        { prepared, message, transport }: Omit<WsQueueBoxServerPreparedRecipientInput, 'lifecycle'>
    ): ALOutboundSettledSendResult {
        const encoded = this.socket.encode(message);
        if (
            prepared.kind !== 'invalidated-session' && !this.socket.connections.get(prepared.connectionId)?.isOpen
        ) {
            return {
                status: 'not-ready',
                submissionAttempted: false,
                retryAfterMs: WsQueueBoxServerService.READINESS_RETRY_AFTER_MS,
                reason: 'WS connection is not open before native submission'
            };
        }
        if (!this.isCurrentPreparedRecipient(prepared, message, encoded)) {
            return { status: 'no-targets', submissionAttempted: false };
        }
        this.socket.sendEncoded(prepared.connectionId, encoded, transport);
        this.recordPreparedRecipientSent(message);
        return { status: 'sent', submissionAttempted: true };
    }

    /** A recipient whose scope, session or socket no longer takes this copy is no target, not a failed send. */
    private isCurrentPreparedRecipient(
        prepared: WsQueueBoxServerPreparedRecipientInput['prepared'],
        message: ALMessage,
        encoded: EncodedJsonWebSocketMessage
    ): boolean {
        if (
            (prepared.kind === 'scoped-recipient' || prepared.kind === 'room-recipient') &&
            !this.isCurrentScopedRecipient(prepared, message)
        ) {
            return false;
        }
        if (
            prepared.kind === 'invalidated-session' &&
            (prepared.connectionId !== prepared.sessionInvalidation.sessionId ||
                !this.targetResolution.isOpenSessionGeneration(prepared.connectionId, prepared.generationId))
        ) {
            return false;
        }
        return this.socket.connections.get(prepared.connectionId)?.socket.acceptsOutbound?.(encoded.text) !== false;
    }

    private recordPreparedRecipientSent(message: ALMessage): void {
        this.deliveryReporting.recordOutcome({ status: 'sent', messageId: message.id.msgId });
        this.deliveryReporting.recordDiagnostics({
            kind: 'outbox-send',
            topicId: message.route.topicId
        });
    }

    private isCurrentScopedRecipient(
        prepared: Extract<WsQueueBoxServerPreparedMessage, { kind: 'scoped-recipient' | 'room-recipient'; }>,
        message: ALMessage
    ): boolean {
        const connection = this.socket.connections.get(prepared.connectionId);
        if (!connection?.isOpen || connection.generationId !== prepared.generationId) {
            return false;
        }
        const scope = prepared.kind === 'scoped-recipient' ? prepared.recipientScope : readALTargetGroupRef(message);
        const principalTargetId = prepared.kind === 'scoped-recipient' ? prepared.principalTargetId : undefined;
        const proof = this.readAuthenticatedConnectionScope(connection);
        return scope !== undefined && proof !== undefined && proof.expiresAtEpochMs > this.clock.nowMs() &&
            proof.scope.applicationId === scope.applicationId &&
            proof.scope.workspaceId === scope.workspaceId &&
            (principalTargetId === undefined || proof.principalId === principalTargetId);
    }
}

export function createDefaultWsQueueBoxServerService(input: WsQueueBoxServerService.Input): WsQueueBoxServerService {
    const creationNow = input.creationNow ?? Temporal.Now.instant;
    const outboundRuntime = createDefaultALOutboundRuntimeResources({
        decodePrepared: decodeWsQueueBoxServerPreparedMessage,
        canonicalQueue: input.outbox,
        stores: input.outboundStores,
        queueEngine: input.queueEngine,
        sharesDurableWork: true
    });
    return new WsQueueBoxServerService({
        creationNow,
        socket: input.socket,
        name: input.name,
        qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, input.qosProvider),
        targetResolver: input.targetResolver ?? { requiresFrozenAudience: () => false },
        readProducerProvenance: input.readProducerProvenance,
        capturedRecipientEligibilityFilters: input.capturedRecipientEligibilityFilters,
        timers: input.timers ?? createDefaultBackgroundTimers(),
        inboundRuntime: createDefaultALInboundRuntimeResources({
            stores: input.inboundStores,
            volatileStores: input.inboundVolatileStores,
            queueEngine: input.queueEngine,
            selfPeerId: input.name,
            toInboxEntry: (message) =>
                QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_INBOX, creationNow())
        }),
        clusterPublisher: input.clusterPublisher,
        outboundRuntime,
        receiptRecordStores: input.receiptRecordStores ??
            createInMemoryALReceiptRecordStores(input.name, () => outboundRuntime.clock.nowMs()),
        dequeueResilience: input.dequeueResilience ?? createDefaultALOutboundDequeueResilience(),
        outboundDiagnostics: input.outboundDiagnostics,
        outboundSettlements: input.outboundSettlements,
        inboundDiagnostics: input.inboundDiagnostics,
        receiptObserver: input.receiptObserver,
        receiptLosses: input.receiptLosses ?? new WsQueueBoxServerReceiptLosses(),
        capacityCounts: input.capacityCounts ?? createDefaultWsQueueBoxServerCapacityCounts(),
        isExemptSignal: input.isExemptSignal ?? (() => false),
        parkLosses: input.parkLosses ?? new ALInboundParkLosses(),
        dequeueTiming: input.dequeueTiming,
        outboundDeliveryOutcome: input.outboundDeliveryOutcome,
        deliveryDiagnostics: input.deliveryDiagnostics,
        authorizeInboundMessage: input.authorizeInboundMessage ?? Either.ofRight,
        readAuthenticatedConnectionScope: input.readAuthenticatedConnectionScope,
        forwardsRoomScopedMessages: input.forwardsRoomScopedMessages ?? true
    });
}

/**
 * A receipt retry records outside only the drops it still waits on: a recipient that confirmed is answered, and its
 * outside answer would be one more fenced write that changes no class. Any other repair names no unconfirmed set.
 */
function toRepairOutsideDrops(dropped: readonly string[], request: ALOutboundRepairRequest): readonly string[] {
    if (request.trigger !== 'ack-timeout') {
        return dropped;
    }
    const unconfirmed = new Set(request.failedPeerIds);
    return dropped.filter((peerId) => unconfirmed.has(peerId));
}
