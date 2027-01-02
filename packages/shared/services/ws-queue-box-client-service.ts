import { Temporal } from '@js-temporal/polyfill';

import { AL_WS_CLIENT_CAPABILITIES, toALCarrierQosInputProvider } from '../al-contracts/al-carrier-capabilities.ts';
import type { ALMessage } from '../al-contracts/al-contract.ts';
import { isALControlTypeId } from '../al-contracts/al-control-type-ids.ts';
import {
    decodeALMessageValue,
    decodePersistedALMessage,
    type ALMessageRejection
} from '../al-contracts/al-message-persistence-validation.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT, AL_MESSAGE_RESOURCE_LIMITS } from '../al-contracts/al-message-resource-limits.ts';
import {
    planALMessageHandling,
    resolveALQosNormalizationInput,
    type ALMessageHandlingPlan,
    type ALMessagePlanningObservations,
    type ALQosInputProvider
} from '../al-contracts/al-policy.ts';
import { readALNoneKeptReport, type ALNoneKeptReport } from '../al-contracts/none-kept/read-al-none-kept-report.ts';
import { isALFastMessage } from '../al-contracts/publication/is-al-fast-message.ts';
import { isALControlIdentityConflict } from '../alm/delivery/al-control-identity-conflict.ts';
import type {
    ALDeliveryAdmissionVerdict,
    ALDeliverySettlementSink
} from '../alm/delivery/al-delivery-lifecycle.ts';
import {
    ALInboundMessageRuntime,
    type ALInboundRuntimeStores,
    type ALVolatileInboundRuntimeStores
} from '../alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '../alm/inbound/al-inbound-resync-required.ts';
import {
    type ALInboundRuntimeDiagnosticsSink
} from '../alm/inbound/al-inbound-runtime-diagnostics.ts';
import { toALInboundSourcePeerId } from '../alm/inbound/al-inbound-source-validation.ts';
import { createDefaultALInboundRuntimeResources } from '../alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { ALNoneKeptReporter } from '../alm/inbound/none-kept/al-none-kept-reporter.ts';
import type { ALInboundOrderingSkip } from '../alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import {
    AL_SESSION_NO_APP_HAND_OVERS,
    type ALSessionAppHandOvers
} from '../alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import type { ALOrderedTrackRate } from '../alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import { toALOutboundMintingPlan } from '../alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts';
import {
    AL_SUBMISSION_NOT_READY_RETRY_MS,
    ALOutboundMessageRuntime,
    type ALCheckpointOutboundRuntimeStores,
    type ALOutboundCancelOutcome,
    type ALOutboundDispatchPlan,
    type ALOutboundEnqueueResult,
    type ALOutboundRuntimeDiagnosticsSink,
    type ALOutboundRuntimeStores,
    type ALOutboundSettledSendResult,
    type ALVolatileOutboundRuntimeStores
} from '../alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    reconstructALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '../alm/outbound/al-outbound-transport-message.ts';
import { writeALOutboundCongestionDeferral } from '../alm/outbound/congestion/write-al-outbound-congestion-deferral.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '../alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { ALDurableWorkOwnership } from '../alm/work/al-durable-work-ownership.ts';
import { AppTopics, EnqueuedType } from '../api/api-config.ts';
import { decodeViewInvalidationMessage } from '../api/views/view-invalidation.ts';
import type { QueueBoxResourceEntryRepository } from '../queuebox/queue-box-types.ts';
import { NonRetryableException } from '../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import type { ResourceInboxResilience } from '../queuebox/resource-inbox/resource-inbox-resilience.ts';
import type { ResourceEntry } from '../queuebox/ResourceEntry.ts';
import { Either } from '../resilience/Either.ts';
import { createDefaultTimers } from '../resilience/timers.ts';
import {
    createPassThroughWebSocketSubmissionReadinessFaultPort,
    type WebSocketSubmissionReadinessFaultPort
} from '../transport-faults/transport-fault-port.ts';
import type { JsonWebSocketClient } from '../websocket/json-web-socket-client.ts';
import { WsClientReconnect } from '../websocket/ws-client-reconnect.ts';
import type { InboxOutboxEngine } from './inbox-outbox-engine.ts';
import { QueueBoxUtilities } from './queue-box-utilities.ts';
import type {
    OnDirectWebSocketClientMessageCallback,
    OnInboxMessageCallback,
    OnOutboxWebSocketMessageCallback,
    SelectiveInboxMessageCallback
} from './queue-message-callbacks.ts';
import { toWsQueueBoxClientDispatchPlan } from './ws-queue-box-client/to-ws-queue-box-client-dispatch-plan.ts';
import { WsQueueBoxClientDirectMessages } from './ws-queue-box-client/ws-queue-box-client-direct-messages.ts';
import { WsQueueBoxClientHeldArrivals } from './ws-queue-box-client/ws-queue-box-client-held-arrivals.ts';
import { acceptWsQueueBoxClientControlMessage } from './ws-queue-box-client/ws-queue-box-client-receipt-tracking.ts';
import { WsQueueBoxClientUnheardMessages } from './ws-queue-box-client/ws-queue-box-client-unheard-messages.ts';

/** The bytes the browser socket may hold unsent before what an application sends waits or is refused (D184, D1429). */
export const AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES = AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;

/**
 * The same for the page's own live messages: RTC signals, round-trip times, dead links and refused live values. One
 * largest frame more, so an application's messages alone never bring one to be refused (D1429).
 */
export const AL_WS_SIGNAL_HIGH_WATERMARK_BYTES = AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES +
    AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;

export const DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS: WsQueueBoxClientService.ReconnectOptions = {
    maxAttempts: 55,
    connectTimeoutMsecs: 10_000,
    retryIntervalMsecs: 500,
    maxRetryIntervalMsecs: 20_000,
    maxUnansweredRetryIntervalMsecs: 2_500,
    maxElapsedMsecs: 250_000,
    // Clients that lost the same server come back spread out.
    unansweredRetryJitterRatio: 0.5,
    isUnanswered: () => false,
    canReconnect: () => true
};

export namespace WsQueueBoxClientService {
    export type LiveSendResult = 'sent' | 'socket-closed' | 'congested';

    export interface ReconnectOptions {
        /** Reconnecting stops at this many tries or at `maxElapsedMsecs`, whichever comes first. */
        readonly maxAttempts: number;
        readonly maxElapsedMsecs: number;
        readonly connectTimeoutMsecs: number;
        readonly retryIntervalMsecs: number;
        /** The longest wait after a try the server answered, or that hung until its timeout. */
        readonly maxRetryIntervalMsecs: number;
        /** The wait after a try `isUnanswered` names stops growing here, before its spread: such a try cost no server. */
        readonly maxUnansweredRetryIntervalMsecs: number;
        /** The share of each such wait, from 0 to 1, that is added or taken away at random. */
        readonly unansweredRetryJitterRatio: number;
        /** Whether a failed try ended at once without any answer, as with no network or no server there. */
        readonly isUnanswered: (error: Error) => boolean;
        readonly canReconnect: () => boolean;
    }

    export type ReadyState =
        | 'missing'
        | 'connecting'
        | 'open'
        | 'closing'
        | 'closed'
        | 'unknown';

    export interface Health {
        readonly sessionId: string;
        readonly url: string;
        readonly readyState: ReadyState;
        readonly readyStateCode?: number;
        readonly isOpen: boolean;
        readonly reconnecting: boolean;
        readonly reconnectEnabled: boolean;
        readonly reconnectAttempts: number;
        readonly maxReconnectAttempts: number;
        readonly reconnectExhausted: boolean;
        /** The server closed this socket because a later connect of the session took its place; no reconnect follows. */
        readonly replaced: boolean;
    }

    export interface ReconnectStatus {
        task: Promise<void> | undefined;
        enabled: boolean;
        generation: number;
        attempts: number;
        exhausted: boolean;
        replaced: boolean;
    }

    export interface Input {
        readonly creationNow?: QueueBoxUtilities.CreationClock;
        /** Epoch domain used for inbound and outbound expiry; supplied stores must use the same domain. */
        readonly nowEpochMs?: () => number;
        readonly workNowEpochMs?: () => number;
        /** Current authenticated account only while it still owns this service's session; absent for anonymous transports. */
        readonly readAuthenticatedPrincipalId?: () => string | undefined;
        /** Standalone transports may have no domain prerequisite; browser composition supplies room readiness. */
        readonly readSubmissionIneligibility?: (message: ALMessage) => string | undefined;
        readonly submissionReadinessFaultPort?: WebSocketSubmissionReadinessFaultPort;
        readonly queueEngine?: InboxOutboxEngine;
        readonly outbox: QueueBoxResourceEntryRepository;
        readonly socket: JsonWebSocketClient;
        readonly sessionId: string;
        /**
         * The peer id the WS server answers as, learned from `/api/config` (D57 as applied, Q3); undefined when the server
         * names none, so the client tracks no server hop.
         */
        readonly serverPeerId: string | undefined;
        readonly qosProvider: ALQosInputProvider;
        readonly inboundStores?: ALInboundRuntimeStores;
        readonly inboundVolatileStores?: ALVolatileInboundRuntimeStores;
        readonly outboundStores?: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
        readonly outboundVolatileStores?: ALVolatileOutboundRuntimeStores<ALOutboundTransportMessage>;
        /** The memory pair a `local-checkpoint` admission goes to; absent, this client has no checkpoint lane. */
        readonly outboundCheckpointStores?: ALCheckpointOutboundRuntimeStores<ALOutboundTransportMessage>;
        /** The browser session's per-track rate this client's own ordered sends are charged to; absent, none is. */
        readonly outboundOrderedTrackRate?: ALOrderedTrackRate;
        readonly outboundDiagnostics?: ALOutboundRuntimeDiagnosticsSink;
        readonly outboundSettlements?: ALDeliverySettlementSink;
        readonly inboundDiagnostics?: ALInboundRuntimeDiagnosticsSink;
        /** Absent, no recovery owner is told of a track this client can no longer order. */
        readonly onResyncRequired?: (resync: ALInboundResyncRequired) => void;
        /** Hears each range of a conversation this receiver skips. */
        readonly onOrderingSkip: (skip: ALInboundOrderingSkip) => void;
        /** Absent, this receiver's app was handed nothing, as far as its lanes can tell. */
        readonly appHandOvers?: ALSessionAppHandOvers;
        readonly dequeueResilience?: ResourceInboxResilience;
        readonly newConnectionRequestId?: () => string;
        readonly reconnect?: ReconnectOptions;
        /** The browser's per-connect session claim; absent, this client's runtimes own their durable work. */
        readonly durableWorkOwnership?: ALDurableWorkOwnership;
    }

    export interface Dependencies {
        readonly creationNow: QueueBoxUtilities.CreationClock;
        readonly readAuthenticatedPrincipalId: () => string | undefined;
        readonly readSubmissionIneligibility: (message: ALMessage) => string | undefined;
        readonly submissionReadinessFaultPort: WebSocketSubmissionReadinessFaultPort;
        readonly socket: JsonWebSocketClient;
        readonly sessionId: string;
        readonly serverPeerId: string | undefined;
        readonly qosProvider: ALQosInputProvider;
        readonly inboundRuntime: ALInboundMessageRuntime.Resources;
        readonly outboundRuntime: ALOutboundMessageRuntime.Resources<ALOutboundTransportMessage>;
        readonly dequeueResilience: ResourceInboxResilience;
        readonly outboundDiagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
        readonly outboundSettlements: ALDeliverySettlementSink | undefined;
        readonly inboundDiagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
        readonly onResyncRequired: ((resync: ALInboundResyncRequired) => void) | undefined;
        readonly onOrderingSkip: (skip: ALInboundOrderingSkip) => void;
        readonly appHandOvers: ALSessionAppHandOvers;
        readonly newConnectionRequestId: (() => string) | undefined;
        readonly reconnect: ReconnectOptions;
    }
}

export class WsQueueBoxClientService {
    private static readonly ALL_IN: string = '*';

    public static readonly OUTBOX_ENQUEUE_TYPE = EnqueuedType.WS_OUTBOX;
    public static readonly OUTBOX_DEQUEUE_TYPES = new Set<string>([
        this.OUTBOX_ENQUEUE_TYPE
    ]);

    private readonly onOutboxMessageCallbacks: Map<string, OnOutboxWebSocketMessageCallback> = new Map<
        string,
        OnOutboxWebSocketMessageCallback
    >();

    private onAllInboxMessagesCallback: SelectiveInboxMessageCallback | undefined;

    private readonly onAnyInboxMessageCallbacks: Map<string, OnInboxMessageCallback> = new Map();

    private readonly directMessages: WsQueueBoxClientDirectMessages;
    private readonly inboundRuntime: ALInboundMessageRuntime;
    private readonly heldArrivals: WsQueueBoxClientHeldArrivals;
    private readonly unheardMessages: WsQueueBoxClientUnheardMessages;
    private readonly noneKeptReporter: ALNoneKeptReporter;
    private onNoneKept: ((report: ALNoneKeptReport) => void) | undefined;
    private readonly outboundRuntime: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    /** The messages `enqueueHandedOverIfAbsent` is admitting now: each is planned at stage `hand-over`. */
    private readonly handedOverMsgIds = new Set<string>();
    private closed = false;

    private readonly reconnectOwner: WsClientReconnect;

    public readonly outbox: QueueBoxResourceEntryRepository;
    public readonly socket: JsonWebSocketClient;
    public readonly sessionId: string;
    public readonly serverPeerId: string | undefined;
    private readonly dependencies: WsQueueBoxClientService.Dependencies;

    constructor(dependencies: WsQueueBoxClientService.Dependencies) {
        this.outbox = dependencies.outboundRuntime.workQueue;
        this.socket = dependencies.socket;
        this.sessionId = dependencies.sessionId;
        this.serverPeerId = dependencies.serverPeerId;
        this.dependencies = dependencies;
        this.reconnectOwner = new WsClientReconnect(dependencies);
        this.outboundRuntime = this.createOutboundRuntime(dependencies.outboundRuntime);
        this.noneKeptReporter = new ALNoneKeptReporter({
            selfPeerId: this.sessionId,
            clock: dependencies.inboundRuntime.workClock,
            newControlId: dependencies.inboundRuntime.effectPreparation.newControlId,
            random: dependencies.inboundRuntime.random,
            send: (report) => this.sendLive(report) === 'sent'
        });
        this.inboundRuntime = this.createInboundRuntime(dependencies.inboundRuntime);
        this.heldArrivals = this.createHeldArrivals(dependencies.inboundRuntime);
        this.unheardMessages = new WsQueueBoxClientUnheardMessages({
            hasConsumer: () => !this.closed && this.onAnyInboxMessageCallbacks.size > 0,
            handOver: async (message) => await this.notifyAnyInboxConsumers(message),
            expiryClock: dependencies.inboundRuntime.clock
        });
        this.directMessages = this.createDirectMessages(dependencies.inboundRuntime);
    }

    private createOutboundRuntime(
        resources: ALOutboundMessageRuntime.Resources<ALOutboundTransportMessage>
    ): ALOutboundMessageRuntime<ALOutboundTransportMessage> {
        return new ALOutboundMessageRuntime<ALOutboundTransportMessage>(
            {
                ...resources,
                carrier: 'ws',
                recipientAuthentication: { kind: 'carrier' },
                decodePreparedMessage: decodeALOutboundTransportMessage,
                dequeue: {
                    types: WsQueueBoxClientService.OUTBOX_DEQUEUE_TYPES,
                    resilience: this.dependencies.dequeueResilience
                },
                diagnostics: this.dependencies.outboundDiagnostics,
                settlements: this.dependencies.outboundSettlements,
                toOutboxEntry: (msg) =>
                    QueueBoxUtilities.toResourceEntryFromMsg(
                        msg,
                        WsQueueBoxClientService.OUTBOX_ENQUEUE_TYPE,
                        this.dependencies.creationNow()
                    ),
                readMessageFromEntry: (entry) => decodePersistedALMessage(entry.resource),
                // A plan without authority is a new admission's; a retained message is planned with its captured one.
                planOutgoingMessage: (msg, authority) =>
                    this.planOutgoingMessage(msg, authority === undefined ? this.resolveAdmissionStage(msg) : 'replan'),
                planDequeuedMessage: (msg) => this.planOutgoingMessage(msg, 'replan'),
                afterDequeueAdmission: undefined,
                planRepairMessage: undefined,
                hopPeerIds: this.serverPeerId === undefined ? undefined : [this.serverPeerId],
                sendPreparedMessage: async (prepared, _phase, lifecycle) =>
                    await this.sendPreparedMessage(prepared, lifecycle),
                liveValueCarrier: { timers: createDefaultTimers(), toHopPeerId: () => this.serverPeerId ?? '' }
            }
        );
    }

    private async sendPreparedMessage(
        prepared: ALOutboundTransportMessage,
        lifecycle: ALOutboundMessageRuntime.SendLifecycle
    ): Promise<ALOutboundSettledSendResult> {
        const msg = reconstructALOutboundTransportMessage(prepared, lifecycle.canonicalMessage);
        return await this.dispatchOutboxEntry(
            QueueBoxUtilities.toResourceEntryFromMsg(
                msg,
                WsQueueBoxClientService.OUTBOX_ENQUEUE_TYPE,
                this.dependencies.creationNow()
            ),
            lifecycle
        );
    }

    private createInboundRuntime(resources: ALInboundMessageRuntime.Resources): ALInboundMessageRuntime {
        return new ALInboundMessageRuntime(
            {
                ...resources,
                carrier: 'ws',
                orderingObserver: 'addressed',
                receiptProofs: { kind: 'carrier-authenticated' },
                planIncomingMessage: (msg, source, observations) => this.planIncomingMessage(msg, source, observations),
                canDispatchMessage: (message) => this.hasInboxConsumer(message),
                dispatchInboxEntry: async (entry) => await this.dispatchInboxEntry(entry),
                readLiveValueConsumers: (message) => this.getInboxConsumers(message),
                sendControlMessages: async (msgs) => {
                    await this.handoffControlMessages(msgs);
                },
                onControlMessage: async (msg) => {
                    const admitted = await acceptWsQueueBoxClientControlMessage(this.outboundRuntime, msg);
                    return admitted.kind === 'storage-unavailable' || isALControlIdentityConflict(admitted)
                        ? admitted
                        : undefined;
                },
                onResyncRequired: this.dependencies.onResyncRequired,
                onOrderingSkip: this.dependencies.onOrderingSkip,
                appHandOvers: this.dependencies.appHandOvers,
                onDataAdmission: (msg, admission) => this.recordDataAdmission(msg, admission),
                readUpstreamPeerId: () => undefined,
                readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
                isRoutedPeerReady: () => false,
                isLayoutChildPeer: () => false,
                diagnostics: this.dependencies.inboundDiagnostics
            }
        );
    }

    private createHeldArrivals(resources: ALInboundMessageRuntime.Resources): WsQueueBoxClientHeldArrivals {
        return new WsQueueBoxClientHeldArrivals({
            hasConsumer: (message) => this.hasInboxConsumer(message),
            admit: async (message) =>
                await this.inboundRuntime.admitIncomingMessage(message, { kind: 'trusted-server' }),
            expiryClock: resources.clock,
            workerId: resources.effectWorkerId,
            diagnostics: this.dependencies.inboundDiagnostics
        });
    }

    private createDirectMessages(resources: ALInboundMessageRuntime.Resources): WsQueueBoxClientDirectMessages {
        return new WsQueueBoxClientDirectMessages({
            planIncomingMessage: (message, source, observations) =>
                this.planIncomingMessage(message, source, observations),
            appHandOvers: this.dependencies.appHandOvers,
            notifyAnyConsumers: async (message) => await this.notifyAnyInboxConsumers(message),
            expiryClock: resources.clock,
            workClock: resources.workClock,
            workerId: resources.effectWorkerId,
            diagnostics: this.dependencies.inboundDiagnostics
        });
    }

    /** A control its store could not persist throws into the inbound claim, which retries it. */
    private async handoffControlMessages(msgs: readonly ALMessage[]): Promise<void> {
        const results = await this.enqueueOutboxAllIfAbsent(msgs);
        const unpersisted = results.find((result) => result.verdict.kind === 'storage-unavailable');
        if (unpersisted !== undefined) {
            throw new Error(unpersisted.reason ?? 'WS control admission returned storage-unavailable');
        }
    }

    /** A copy another carrier already admitted (D56) is a hand-over; any other new message is a first admission. */
    private resolveAdmissionStage(msg: ALMessage): 'admission' | 'hand-over' {
        return this.handedOverMsgIds.has(msg.id.msgId) ? 'hand-over' : 'admission';
    }

    /** Only a new admission of this session's own data reads backpressure, never a control or a replan (D184). */
    private planOutgoingMessage(
        msg: ALMessage,
        stage: 'admission' | 'hand-over' | 'replan'
    ): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
        const readsBackpressure = stage !== 'replan' && !isALControlTypeId(msg.payload.typeId);
        const plan = toWsQueueBoxClientDispatchPlan(msg, {
            sessionId: this.sessionId,
            serverPeerId: this.serverPeerId,
            socketOpen: this.isSocketOpen(),
            nowMs: this.dependencies.outboundRuntime.clock.nowMs(),
            backpressured: readsBackpressure &&
                this.decideBackpressure(msg, AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES),
            qosProvider: this.dependencies.qosProvider
        });
        return toALOutboundMintingPlan(plan, stage, this.sessionId);
    }

    private planIncomingMessage(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        observations: ALMessagePlanningObservations
    ): ALMessageHandlingPlan {
        const fromPeerId = toALInboundSourcePeerId(source, msg);
        const normalizationInput = resolveALQosNormalizationInput(
            msg,
            { direction: 'inbound', selfPeerId: this.sessionId, fromPeerId, connectedPeerIds: [this.sessionId] },
            this.dependencies.qosProvider
        );
        return planALMessageHandling(
            msg,
            {
                selfPeerId: this.sessionId,
                authenticatedRecipientId: source.kind === 'trusted-server'
                    ? this.readAccountViewRecipient(msg)
                    : undefined,
                fromPeerId,
                connectedPeerIds: [this.sessionId],
                ...observations
            },
            normalizationInput
        );
    }

    private readAccountViewRecipient(message: ALMessage): string | undefined {
        if (message.route.topicId !== AppTopics.viewInvalidated || message.targets?.mode !== 'unicast') {
            return undefined;
        }
        try {
            const notice = decodeViewInvalidationMessage(message);
            return notice.scope === null && notice.principalId === this.dependencies.readAuthenticatedPrincipalId()
                ? notice.principalId
                : undefined;
        }
        catch {
            return undefined;
        }
    }

    onAllOutboxMessagesDo(
        callback: OnOutboxWebSocketMessageCallback,
        forceUpdate: boolean = false
    ): WsQueueBoxClientService {
        if (
            !forceUpdate &&
            this.onOutboxMessageCallbacks.has(WsQueueBoxClientService.ALL_IN)
        ) {
            throw new Error('Cannot set multiple Ws outbox callbacks for ALL_IN');
        }

        this.onOutboxMessageCallbacks.set(WsQueueBoxClientService.ALL_IN, callback);
        return this;
    }

    onOutboxMessageDo(
        id: string,
        callback: OnOutboxWebSocketMessageCallback
    ): WsQueueBoxClientService {
        this.onOutboxMessageCallbacks.set(id, callback);
        return this;
    }

    removeOutboxMessageCallback(id: string): boolean {
        return this.onOutboxMessageCallbacks.delete(id);
    }

    onAllInboxMessagesDo(
        callback: SelectiveInboxMessageCallback,
        forceUpdate: boolean = false
    ): WsQueueBoxClientService {
        if (!forceUpdate && this.onAllInboxMessagesCallback !== undefined) {
            throw new Error('Cannot set multiple Ws inbox callbacks for ALL_IN');
        }

        this.onAllInboxMessagesCallback = callback;
        this.releaseWaitingMessages();
        return this;
    }

    onAnyInboxMessageDo(
        id: string,
        callback: OnInboxMessageCallback
    ): WsQueueBoxClientService {
        this.onAnyInboxMessageCallbacks.set(id, callback);
        void this.unheardMessages.release();
        this.releaseWaitingMessages();
        return this;
    }

    /** A new consumer may take what was held before its admission, and what was admitted and not handed over yet. */
    private releaseWaitingMessages(): void {
        void this.heldArrivals.release();
        this.dependencies.inboundRuntime.queueEngine.wake();
    }

    /**
     * Gives the messages of a topic, whose payload type is the topic too, to `callback` in the turn each arrived, in
     * place of the inbox: none is stored or handed on again.
     */
    onDirectMessageDo(topicId: string, callback: OnDirectWebSocketClientMessageCallback): WsQueueBoxClientService {
        this.directMessages.onDirectMessageDo(topicId, callback);
        return this;
    }

    removeAnyInboxMessageCallback(id: string): boolean {
        return this.onAnyInboxMessageCallbacks.delete(id);
    }

    /** The latest listener stands. It hears each receiver that says it keeps none of this session's live values. */
    onNoneKeptDo(listener: (report: ALNoneKeptReport) => void): WsQueueBoxClientService {
        this.onNoneKept = listener;
        return this;
    }

    /**
     * What another carrier's inbound runtime of this session decided about a data message: a copy may arrive over
     * either, so one reporter judges both, and reports over this socket.
     */
    recordDataAdmission(msg: ALMessage, admission: ALInboundMessageRuntime.Admission): void {
        this.noneKeptReporter.recordAdmission(msg, admission);
    }

    readHealth(): WsQueueBoxClientService.Health {
        const readyStateCode = this.socket.ws?.readyState;
        return {
            sessionId: this.sessionId,
            url: this.socket.url,
            readyState: toWsQueueBoxClientReadyState(readyStateCode),
            readyStateCode,
            isOpen: this.isSocketOpen(),
            ...this.reconnectOwner.readHealth()
        };
    }

    enableReconnect(): WsQueueBoxClientService {
        this.reconnectOwner.enable();
        return this;
    }

    disableReconnect(): WsQueueBoxClientService {
        this.reconnectOwner.disable();
        return this;
    }

    async close(code?: number, reason?: string): Promise<void> {
        this.closed = true;
        this.disableReconnect();
        const disposals = [this.outboundRuntime.dispose(), this.inboundRuntime.dispose()];
        const failures: Error[] = [];
        try {
            this.socket.close(code, reason);
        }
        catch (error) {
            failures.push(error instanceof Error ? error : new Error(String(error)));
        }
        for (const outcome of await Promise.allSettled(disposals)) {
            if (outcome.status === 'rejected') {
                failures.push(outcome.reason instanceof Error ? outcome.reason : new Error(String(outcome.reason)));
            }
        }
        if (failures.length > 0) {
            throw new AggregateError(failures, 'WS client shutdown failed');
        }
    }

    enableDefaultCallbacks(): WsQueueBoxClientService {
        this
            .onOutboxMessageDo(
                this.sessionId + '-outbox',
                {
                    onMessage: (entry, socket) => {
                        socket.send(entry.resource);

                        return Promise.resolve();
                    }
                }
            );

        this.socket
            .onWebSocketMessageDo(
                this.sessionId + '-inbox',
                {
                    maxMessageBytes: AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes,
                    onMessage: async (value, event) => {
                        if (event.target !== null && event.target !== this.socket.ws) {
                            return;
                        }
                        await this.acceptIncomingMessage(value);
                    }
                }
            );

        return this;
    }

    async acceptIncomingMessage(
        value: unknown
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>> {
        if (this.closed) {
            return Either.ofRight({ kind: 'disposed' });
        }
        const decoded = decodeALMessageValue(value);
        if (decoded.left) {
            return Either.ofLeft(decoded.left);
        }
        const message = decoded.right!;
        if (message.id.senderId === this.sessionId) {
            return Either.ofRight({ kind: 'duplicate', cause: 'own-echo' });
        }
        // Never admitted: it is no receipt's, and nothing about a live value is kept to count it in.
        const noneKeptReport = readALNoneKeptReport(message);
        if (noneKeptReport?.toPeerId === this.sessionId) {
            this.onNoneKept?.(noneKeptReport);
            return Either.ofRight({ kind: 'control', handled: this.onNoneKept !== undefined });
        }
        // No await may come before this: a direct message is handed on in the socket's turn.
        const direct = this.directMessages.acceptIfDirect(message);
        if (direct !== undefined) {
            return Either.ofRight(direct);
        }
        return isALControlTypeId(message.payload.typeId)
            ? await this.inboundRuntime.admitIncomingMessage(message, { kind: 'trusted-server' })
            : await this.heldArrivals.accept(message);
    }

    cancelOutbox(msgId: string, traceId: string): ALOutboundCancelOutcome {
        return this.outboundRuntime.cancel(msgId, traceId);
    }

    async enqueueOutboxIfAbsent(message: ALMessage): Promise<ALOutboundEnqueueResult> {
        const [result] = await this.enqueueOutboxAllIfAbsent([message]);
        return result!;
    }

    /**
     * A copy another carrier already admitted, handed over after its admission (D56): it carries the sequence that
     * admission fixed, so it is admitted as it is and its sequence is never guarded against this carrier's head.
     */
    async enqueueHandedOverIfAbsent(message: ALMessage): Promise<ALOutboundEnqueueResult> {
        this.handedOverMsgIds.add(message.id.msgId);
        try {
            return await this.enqueueOutboxIfAbsent(message);
        }
        finally {
            this.handedOverMsgIds.delete(message.id.msgId);
        }
    }

    /** The messages of one sender admitted as one outbound commit; one result per message, in order. */
    async enqueueOutboxAllIfAbsent(messages: readonly ALMessage[]): Promise<readonly ALOutboundEnqueueResult[]> {
        if (this.closed) {
            const verdict: ALDeliveryAdmissionVerdict = {
                kind: 'skipped',
                reason: 'disposed',
                detail: 'WS queue-box client is closed.'
            };
            return messages.map((message) => ({
                verdict,
                message,
                entries: [],
                reason: verdict.detail,
                trackedReceiptAlgo: 'none'
            }));
        }

        return await this.outboundRuntime.enqueueAllIfAbsent(messages, null);
    }

    /**
     * One message straight to an open socket in the calling turn: no admission, work row or retry. For messages whose
     * sender can lose one: it repairs it, sends a newer one, or states the loss. An application's own, a fast one,
     * stops where the outbox stops.
     */
    sendLive(message: ALMessage): WsQueueBoxClientService.LiveSendResult {
        if (!this.isSocketOpen()) {
            return 'socket-closed';
        }
        const highWatermarkBytes = isALFastMessage(message)
            ? AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES
            : AL_WS_SIGNAL_HIGH_WATERMARK_BYTES;
        if (this.decideBackpressure(message, highWatermarkBytes)) {
            return 'congested';
        }
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(
            message,
            WsQueueBoxClientService.OUTBOX_ENQUEUE_TYPE,
            this.dependencies.creationNow()
        );
        this.socket.send(entry.resource);
        return 'sent';
    }

    private hasInboxConsumer(message: ALMessage): boolean {
        return this.getInboxConsumers(message).length > 0;
    }

    /** The ALL_IN consumer if it takes the message, then every any-message consumer. */
    private getInboxConsumers(message: ALMessage): readonly OnInboxMessageCallback[] {
        const taking = this.resolveTakingInboxConsumer(message);
        const consumers = [...this.onAnyInboxMessageCallbacks.values()];
        return taking === undefined ? consumers : [taking, ...consumers];
    }

    private resolveTakingInboxConsumer(message: ALMessage): SelectiveInboxMessageCallback | undefined {
        const consumer = this.onAllInboxMessagesCallback;
        return consumer?.takes?.(message) === false ? undefined : consumer;
    }

    /**
     * The ALL_IN consumer if it takes the message, then every any-message consumer; one that throws ends the pass. The
     * application may have left since the message was admitted: a room event the state cache took is kept for its return,
     * and a message nobody took is asked for again.
     */
    private async dispatchInboxEntry(entry: ResourceEntry): Promise<void | 'retry'> {
        const message = decodePersistedALMessage(entry.resource);
        this.requireInboxDeliveryTime(entry, message);
        const taking = this.resolveTakingInboxConsumer(message);
        await taking?.onMessage(message, entry);
        await this.unheardMessages.release();
        if (this.onAnyInboxMessageCallbacks.size === 0) {
            if (taking === undefined) {
                return 'retry';
            }
            if (message.payload.typeId === AppTopics.groupStateEvent) {
                this.unheardMessages.keep(message);
            }
            return;
        }
        for (const callback of this.onAnyInboxMessageCallbacks.values()) {
            if (this.closed) {
                return 'retry';
            }
            this.requireInboxDeliveryTime(entry, message);
            await callback.onMessage(message, entry);
        }
    }

    private async notifyAnyInboxConsumers(message: ALMessage): Promise<void> {
        if (this.onAnyInboxMessageCallbacks.size === 0) {
            return;
        }
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(
            message,
            EnqueuedType.WS_INBOX,
            this.dependencies.creationNow()
        );
        for (const callback of this.onAnyInboxMessageCallbacks.values()) {
            await callback.onMessage(message, entry);
        }
    }

    private requireInboxDeliveryTime(entry: ResourceEntry, message: ALMessage): void {
        if (
            message.route.topicId === AppTopics.viewInvalidated && message.targets?.mode === 'unicast' &&
            this.readAccountViewRecipient(message) === undefined
        ) {
            throw new NonRetryableException('Account view recipient no longer owns this session');
        }
        if (entry.audit.expiryTs.epochMilliseconds <= this.dependencies.inboundRuntime.clock.nowMs()) {
            throw new NonRetryableException('Inbound message expired before consumer delivery');
        }
    }

    private async dispatchOutboxEntry(
        entry: ResourceEntry,
        lifecycle: ALOutboundMessageRuntime.SendLifecycle
    ): Promise<ALOutboundSettledSendResult> {
        const stopped = this.readSendIneligibility(lifecycle);
        if (stopped) {
            return stopped;
        }
        // Evaluate before any callback can write. An awaited custom callback retains its own
        // effect contract; rechecking here between callbacks could misreport an earlier write.
        const reason = this.dependencies.readSubmissionIneligibility(lifecycle.canonicalMessage);
        if (reason !== undefined) {
            return {
                status: 'not-ready',
                submissionAttempted: false,
                reason,
                retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS
            };
        }
        if (!this.socket.decideSubmissionReadiness(entry.resource, this.dependencies.submissionReadinessFaultPort)) {
            return { status: 'not-ready', submissionAttempted: false, retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS };
        }
        if (this.decideBackpressure(lifecycle.canonicalMessage, AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES)) {
            return this.deferBackpressuredSend(lifecycle.canonicalMessage);
        }
        if (this.onOutboxMessageCallbacks.size === 0) {
            this.socket.send(entry.resource);
            return { status: 'sent', submissionAttempted: true };
        }

        for (const callback of this.onOutboxMessageCallbacks.values()) {
            const stopped = this.readSendIneligibility(lifecycle);
            if (stopped) {
                return stopped;
            }
            await callback.onMessage(entry, this.socket, lifecycle);
        }
        return { status: 'sent', submissionAttempted: true };
    }

    /** A scripted fault holds the socket backpressured, or it holds at or above the sender's watermark (D184). */
    private decideBackpressure(message: ALMessage, highWatermarkBytes: number): boolean {
        return this.socket.decideBackpressureFault(message) ||
            (this.socket.ws?.bufferedAmount ?? 0) >= highWatermarkBytes;
    }

    private deferBackpressuredSend(message: ALMessage): ALOutboundSettledSendResult {
        writeALOutboundCongestionDeferral({
            diagnostics: this.dependencies.outboundDiagnostics,
            carrier: 'ws',
            message,
            atMs: this.dependencies.outboundRuntime.clock.nowMs(),
            selfPeerId: this.sessionId,
            qosProvider: this.dependencies.qosProvider
        });
        return {
            status: 'not-ready',
            submissionAttempted: false,
            reason: 'WS socket is backpressured',
            retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS
        };
    }

    private readSendIneligibility(
        lifecycle: ALOutboundMessageRuntime.SendLifecycle
    ): ALOutboundSettledSendResult | undefined {
        if (this.closed || lifecycle.signal.aborted) {
            return { status: 'cancelled', submissionAttempted: false };
        }
        if (
            lifecycle.expiresAtMs !== undefined &&
            this.dependencies.outboundRuntime.clock.nowMs() >= lifecycle.expiresAtMs
        ) {
            return { status: 'expired', submissionAttempted: false };
        }
        return this.isSocketOpen()
            ? undefined
            : { status: 'not-ready', submissionAttempted: false, retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS };
    }

    private isSocketOpen(): boolean {
        return this.socket.ws?.readyState === 1;
    }
}

export function createDefaultWsQueueBoxClientService(input: WsQueueBoxClientService.Input): WsQueueBoxClientService {
    const creationNow = input.creationNow ?? Temporal.Now.instant;
    return new WsQueueBoxClientService({
        creationNow,
        readAuthenticatedPrincipalId: input.readAuthenticatedPrincipalId ?? (() => undefined),
        readSubmissionIneligibility: input.readSubmissionIneligibility ?? (() => undefined),
        submissionReadinessFaultPort: input.submissionReadinessFaultPort ??
            createPassThroughWebSocketSubmissionReadinessFaultPort(),
        socket: input.socket,
        sessionId: input.sessionId,
        serverPeerId: input.serverPeerId,
        qosProvider: toALCarrierQosInputProvider(AL_WS_CLIENT_CAPABILITIES, input.qosProvider),
        inboundRuntime: createDefaultWsClientInboundResources(input, creationNow),
        outboundRuntime: createDefaultALOutboundRuntimeResources({
            nowMs: input.nowEpochMs,
            workNowMs: input.workNowEpochMs,
            decodePrepared: decodeALOutboundTransportMessage,
            canonicalQueue: input.outbox,
            stores: input.outboundStores,
            volatileStores: input.outboundVolatileStores,
            checkpointStores: input.outboundCheckpointStores,
            orderedTrackRate: input.outboundOrderedTrackRate,
            queueEngine: input.queueEngine,
            durableWorkOwnership: input.durableWorkOwnership
        }),
        dequeueResilience: input.dequeueResilience ?? createDefaultALOutboundDequeueResilience(),
        outboundDiagnostics: input.outboundDiagnostics,
        outboundSettlements: input.outboundSettlements,
        inboundDiagnostics: input.inboundDiagnostics,
        onResyncRequired: input.onResyncRequired,
        onOrderingSkip: input.onOrderingSkip,
        appHandOvers: input.appHandOvers ?? AL_SESSION_NO_APP_HAND_OVERS,
        newConnectionRequestId: input.newConnectionRequestId,
        reconnect: input.reconnect ?? DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS
    });
}

function createDefaultWsClientInboundResources(
    input: WsQueueBoxClientService.Input,
    creationNow: () => Temporal.Instant
): ALInboundMessageRuntime.Resources {
    return createDefaultALInboundRuntimeResources({
        nowMs: input.nowEpochMs,
        workNowMs: input.workNowEpochMs,
        stores: input.inboundStores,
        volatileStores: input.inboundVolatileStores,
        queueEngine: input.queueEngine,
        selfPeerId: input.sessionId,
        toInboxEntry: (message) =>
            QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_INBOX, creationNow()),
        durableWorkOwnership: input.durableWorkOwnership
    });
}

function toWsQueueBoxClientReadyState(
    readyState: number | undefined
): WsQueueBoxClientService.ReadyState {
    switch (readyState) {
        case undefined:
            return 'missing';
        case 0:
            return 'connecting';
        case 1:
            return 'open';
        case 2:
            return 'closing';
        case 3:
            return 'closed';
        default:
            return 'unknown';
    }
}

export default WsQueueBoxClientService;
