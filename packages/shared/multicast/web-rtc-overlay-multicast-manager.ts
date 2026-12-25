import { readALTargetGroupRef, type ALMessage } from '../al-contracts/al-contract.ts';
import { isALControlTypeId } from '../al-contracts/al-control-type-ids.ts';
import { decodePersistedALMessage } from '../al-contracts/al-message-persistence-validation.ts';
import {
    ALMessageHandlingPlan,
    ALQosInputProvider,
    ALQosNormalizationInput,
    ALQosNormalizationResult,
    normalizeALQosPolicy,
    planALMessageHandling,
    resolveALQosNormalizationInput,
    shouldAwaitALRoute,
    type ALMessagePlanningObservations
} from '../al-contracts/al-policy.ts';
import type {
    ALDeliveryAdmissionVerdict,
    ALDeliveryHopAcceptance,
    ALDeliverySettlementSink
} from '../alm/delivery/al-delivery-lifecycle.ts';
import { isALDeliveryAdmissionFallbackVerdict } from '../alm/delivery/resolve-al-delivery-fallback-trigger.ts';
import type { ALInboundPlanningObservations } from '../alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime } from '../alm/inbound/al-inbound-message-runtime.ts';
import { computeALOutboundAckRefusal } from '../alm/outbound/admission/compute-al-outbound-ack-refusal.ts';
import { computeALOutboundOrderingRefusal } from '../alm/outbound/admission/sequencing/compute-al-outbound-ordering-refusal.ts';
import { toALOutboundMintingPlan } from '../alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts';
import {
    ALOutboundDispatchPlan,
    ALOutboundMessageRuntime,
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundCancelOutcome,
    type ALOutboundEnqueueResult,
    type ALOutboundPreparedSendResult,
    type ALOutboundRtcHandoffRefusal,
    type ALOutboundRuntimeDiagnosticsSink,
    type ALOutboundSettledSendResult
} from '../alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    reconstructALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '../alm/outbound/al-outbound-transport-message.ts';
import type { ALOutboundControlAdmissionResult } from '../alm/outbound/control/read-al-outbound-recipient-proof.ts';
import { writeALOutboundRelayForwardDiagnostic } from '../alm/outbound/lane/write-al-outbound-relay-forward-diagnostic.ts';
import { writeALOutboundRelayChildLeftOutDiagnostics } from '../alm/outbound/relay-forward/write-al-outbound-relay-child-left-out-diagnostics.ts';
import { ALOutboundOrderingReportWait } from '../alm/outbound/server-control/al-outbound-ordering-report-wait.ts';
import { toProofPreservingALOutboundMessage } from '../alm/outbound/to-al-outbound-message.ts';
import {
    EnqueuedType,
    OverlayId,
    OverlayInfo,
    PeerId
} from '../api/api-config.ts';
import { isSessionInGroup, readGroupMemberSessionIds } from '../api/group-client-views.ts';
import type { GroupRef, GroupSnapshot } from '../api/group-types.ts';
import { ReadableKeyedValues } from '../cache/RepositoryInterfaces.ts';
import { QueueBoxResourceEntryRepository } from '../queuebox/queue-box-types.ts';
import { NotReadyException } from '../queuebox/resource-inbox/not-ready-exception.ts';
import { ResourceInboxResilience } from '../queuebox/resource-inbox/resource-inbox-resilience.ts';
import { ResourceEntry } from '../queuebox/ResourceEntry.ts';
import type { OverlayLayoutTransition } from '../repository/overlay-layout-transition.ts';
import { CircuitBreaker } from '../resilience/circuit-breaker.ts';
import { Either } from '../resilience/Either.ts';
import type { RateLimiter } from '../resilience/rate-limiter.ts';
import type { Timers } from '../resilience/timers.ts';
import { QueueBoxUtilities } from '../services/queue-box-utilities.ts';
import type { WebRtcConnectionService } from '../services/web-rtc-connection-service.ts';
import type { PublicationCrypto } from '../signature/publication-crypto.ts';
import type { TransportFaultPort } from '../transport-faults/transport-fault-port.ts';
import type {
    RtcDataChannelHealth,
    RtcDataChannelSendOptions,
    RtcDataChannelSendResult
} from '../webrtc/qrtc-data-channel.ts';
import { computeRtcBackpressure } from './compute-rtc-backpressure.ts';
import { computeRtcExclusiveRefusal } from './compute-rtc-exclusive-refusal.ts';
import {
    computeRtcOriginHopAcceptance,
    isRtcOriginRouteUnavailable,
    toRtcPlannedHopAcceptance
} from './compute-rtc-origin-hop-acceptance.ts';
import {
    computeRtcOutboundCarrierAvailability,
    isRtcCarrierGapHandedOver,
    isRtcCarrierGapHeld,
    planRtcCarrierGapHandling,
    toRoutedOverlayContext,
    toRtcCarrierGapFrozenMessage,
    toRtcHeldMessageAuthority,
    type RtcCarrierGapAdmission,
    type RtcOutboundCarrierAvailability
} from './compute-rtc-outbound-carrier-availability.ts';
import { resolveRtcUnplacedAudienceHold } from './dispatch-plan/resolve-rtc-unplaced-audience-hold.ts';
import { RTC_STORED_SEND_STAGES, type RtcOutgoingPlanStage } from './dispatch-plan/rtc-outgoing-plan-stage.ts';
import { toRtcRelayedCopy } from './dispatch-plan/rtc-relay-copy-order.ts';
import {
    RTC_RELAY_LATE_CHILD_MAX_COPIES,
    RtcRelayLateChildCopies,
    type RtcLateChildren,
    type RtcRelayedFrame
} from './dispatch-plan/rtc-relay-late-child-copies.ts';
import { toRtcNoRouteDispatchPlan } from './dispatch-plan/to-rtc-no-route-dispatch-plan.ts';
import {
    toRtcCarrierGapHeldDispatchPlan,
    toRtcOutboundDispatch,
    toRtcUnaddressedDispatchPlan
} from './dispatch-plan/to-rtc-planned-outbound-dispatch.ts';
import { isRtcEnqueueBreakerSuccess } from './is-rtc-enqueue-breaker-success.ts';
import {
    OverlayMulticastDispatchPlan,
    OverlayMulticasterContext,
    WebRtcOverlayMulticaster,
    WebRtcOverlayMulticasterFactory
} from './overlay-multicast-contracts.ts';
import { RTC_GRANTED_PUBLICATION_REFUSALS } from './publication/compute-rtc-granted-publication-refusal.ts';
import type { RtcGrantedTopicReader } from './publication/rtc-granted-topic-reader.ts';
import type { RtcPublicationProofVerifierPort } from './publication/rtc-publication-proof-verifier-port.ts';
import { RtcSignedPublicationCarrier } from './publication/rtc-signed-publication-carrier.ts';
import type { RtcTopicSubscriptionReader } from './publication/rtc-topic-subscription-reader.ts';
import { toRtcGrantedLegVerdict } from './publication/to-rtc-granted-leg-verdict.ts';
import {
    readRtcGroupSnapshotByRef,
    readRtcOutboundObservation,
    type RtcOutboundObservation
} from './read-rtc-outbound-observation.ts';
import { computeRtcReceiptKeyRefusal } from './receipt-proof/compute-rtc-receipt-key-refusal.ts';
import { createRtcRecipientAuthentication } from './receipt-proof/create-rtc-recipient-authentication.ts';
import { toRtcReceiptProofDispatchPlan } from './receipt-proof/to-rtc-receipt-proof-dispatch-plan.ts';
import { createRtcInboundRoutes } from './resolve-rtc-upstream-peer-id.ts';
import type { RtcInboundRoutes } from './resolve-rtc-upstream-peer-id.ts';
import {
    computeRtcRoomSnapshotAdmission,
    toRtcRoomSnapshotHandlingPlan,
    type RtcRoomSnapshotAdmission
} from './room-authority/rtc-room-snapshot-admission.ts';
import { toALLayoutPlanningContext } from './room-authority/to-al-layout-planning-context.ts';
import { toRtcDispatchRefusal } from './room-authority/to-rtc-dispatch-refusal.ts';
import { RtcOutboundSubmission } from './rtc-outbound-submission.ts';
import { RtcRepairPlanner } from './rtc-repair-planner.ts';
import { toRtcControlHandoffError } from './to-rtc-control-handoff-error.ts';
import { toRtcSentPositionRecordingPlan } from './to-rtc-sent-position-recording-plan.ts';
import {
    computeRtcBroadcastScopeRefusal,
    computeRtcFrozenAudienceRefusal,
    computeRtcLeaderRefusal,
    toRtcEmptyAudienceDispatchPlan,
    toRtcFrozenAudienceDispatchPlan,
    toRtcOriginFrozenMessage
} from './web-rtc-overlay-frozen-audience.ts';
import { createRtcRelayForward, toRtcRetriedCopyRetransmission } from './web-rtc-overlay-missing-recipient-repair.ts';

type RtcOutboundCarrierHooks = Pick<
    ALOutboundMessageRuntime.Dependencies<ALOutboundTransportMessage>,
    | 'carrier'
    | 'recipientAuthentication'
    | 'decodePreparedMessage'
    | 'dequeue'
    | 'toOutboxEntry'
    | 'readMessageFromEntry'
>;

type RtcOutboundMessageHooks = Pick<
    ALOutboundMessageRuntime.Dependencies<ALOutboundTransportMessage>,
    | 'planOutgoingMessage'
    | 'planDequeuedMessage'
    | 'signAdmittedMessage'
    | 'afterDequeueAdmission'
    | 'readPendingAdmissionAuthority'
    | 'readDequeuedAdmissionAuthority'
    | 'relayForward'
    | 'sendPreparedMessage'
    | 'planRepairMessage'
>;

/** An origin plan's message as carried and as its sender gave it, its policy, and whether it re-sends a stored copy. */
interface RtcOriginRefusalInput {
    readonly msg: ALMessage;
    readonly original: ALMessage;
    readonly policy: ALQosNormalizationResult;
    readonly storedSend: boolean;
}

/** What one incoming plan reads beside its room admission. */
interface RtcRoomMessagePlanningInput {
    readonly msg: ALMessage;
    readonly fromPeerId: PeerId | undefined;
    readonly admission: RtcRoomSnapshotAdmission;
    readonly overlay: OverlayInfo | undefined;
    readonly observations: ALMessagePlanningObservations;
    readonly nowMs: number;
}

/** One planned copy: the hop it arrived over, null for an origin's own, and the peer it goes to. */
interface RtcDispatchAuthorityInput {
    readonly message: ALMessage;
    readonly ingressPeerId: string | null;
    readonly ingressHopVerdict: 'judged' | 'already-judged';
    readonly recipientPeerId: string | undefined;
}

/** An origin message as its admission carries it: frozen to its room audience and normalized. */
interface RtcOriginAdmittedMessage {
    readonly availability: RtcOutboundCarrierAvailability;
    readonly policy: ALQosNormalizationResult;
    readonly message: ALMessage;
}

export namespace WebRtcOverlayMulticastManager {
    export interface Channel {
        readHealth(): Pick<RtcDataChannelHealth, 'readyState' | 'bufferedAmount' | 'flowControl'>;
        sendJson(message: ALMessage, options?: RtcDataChannelSendOptions): RtcDataChannelSendResult;
    }

    export interface Peer {
        readonly channel: Channel | undefined;
    }

    export interface Connection {
        readonly input: Pick<WebRtcConnectionService.InputDto, 'sessionId'>;
        readyPeerIdsForLane(): readonly PeerId[];
        readPeer(peerId: PeerId): Peer | undefined;
    }

    export interface Dependencies {
        /** Bounds an own sequenced room send's wait for the WS leg's pending ordering reports. */
        readonly timers: Timers;
        readonly creationNow: QueueBoxUtilities.CreationClock;
        /** Epoch-ms domain of the supplied limiter; seed custom limiters with RateLimiter.initWithTs. */
        readonly quotaNow: () => number;
        readonly connectionService: Connection;
        readonly groupCache: ReadableKeyedValues<string, GroupSnapshot>;
        readonly overlayCache: ReadableKeyedValues<string, OverlayInfo>;
        readonly layoutTransitionsCache: ReadableKeyedValues<string, readonly OverlayLayoutTransition[]>;
        readonly plannedOverlayCache: ReadableKeyedValues<string, OverlayInfo>;
        readonly replacedLayoutOverlapMs: number;
        readonly multicasterFactory: WebRtcOverlayMulticasterFactory;
        readonly qosProvider: ALQosInputProvider;
        readonly outboundDiagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
        readonly outboundSettlements: ALDeliverySettlementSink | undefined;
        readonly outboundRuntime: ALOutboundMessageRuntime.Resources<ALOutboundTransportMessage>;
        readonly dequeueResilience: ResourceInboxResilience;
        readonly circuitBreaker: CircuitBreaker;
        readonly rateLimiter: RateLimiter;
        /** The scripted transport faults; a `backpressure` fault holds this carrier backpressured for its messages. */
        readonly faultPort: TransportFaultPort;
        /** A publication on a granted topic is carried only signed by the page's key. */
        readonly grantedTopics: RtcGrantedTopicReader;
        readonly publicationCrypto: PublicationCrypto;
        /** A granted frame is forwarded or delivered only once this page's own verifier verified its proof. */
        readonly publicationVerifier: RtcPublicationProofVerifierPort;
        /** A granted frame is delivered only while this tab's token for its room and topic is active. */
        readonly topicSubscriptions: RtcTopicSubscriptionReader;
        /** The session's principal (its clientId), whose subscribe grant a granted frame's delivery reads. */
        readonly selfPrincipalId: string;
    }
}

export class WebRtcOverlayMulticastManager {
    public static readonly ENQUEUE_TYPE = EnqueuedType.RTC_OUTBOX;
    public static readonly OUTBOX_DEQUEUE_TYPES = new Set<string>([
        this.ENQUEUE_TYPE
    ]);

    private readonly multicasterByOverlayId = new Map<OverlayId, WebRtcOverlayMulticaster>();
    private readonly outboundRuntime: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    private readonly qosProvider: ALQosInputProvider;
    private disposed = false;

    public readonly outbox: QueueBoxResourceEntryRepository;
    public readonly connectionService: WebRtcOverlayMulticastManager.Connection;
    public readonly groupCache: ReadableKeyedValues<string, GroupSnapshot>;
    public readonly overlayCache: ReadableKeyedValues<string, OverlayInfo>;
    private readonly layoutTransitionsCache: ReadableKeyedValues<string, readonly OverlayLayoutTransition[]>;
    private readonly plannedOverlayCache: ReadableKeyedValues<string, OverlayInfo>;
    public readonly replacedLayoutOverlapMs: number;
    public readonly multicasterFactory: WebRtcOverlayMulticasterFactory;
    private readonly circuitBreaker: CircuitBreaker;
    private readonly rateLimiter: RateLimiter;
    private readonly quotaNow: () => number;
    private readonly orderingReports: ALOutboundOrderingReportWait;
    private readonly faultPort: TransportFaultPort;
    /** An ES private field: the advanced middleware hands app code this manager, never its signing carrier. */
    readonly #publications: RtcSignedPublicationCarrier;
    private readonly outboundDiagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
    private readonly clock: ALOutboundMessageRuntime.Clock;
    private readonly submission: RtcOutboundSubmission;
    private readonly lateChildCopies: RtcRelayLateChildCopies;
    readonly #repairs: RtcRepairPlanner;
    /** A `receiver` or `leader` leg is carried only by a page that can verify its recipients' signatures. */
    private readonly canVerify: boolean;
    private readonly selfPrincipalId: string;

    constructor(dependencies: WebRtcOverlayMulticastManager.Dependencies) {
        this.outbox = dependencies.outboundRuntime.workQueue;
        this.connectionService = dependencies.connectionService;
        this.groupCache = dependencies.groupCache;
        this.overlayCache = dependencies.overlayCache;
        this.layoutTransitionsCache = dependencies.layoutTransitionsCache;
        this.plannedOverlayCache = dependencies.plannedOverlayCache;
        this.replacedLayoutOverlapMs = dependencies.replacedLayoutOverlapMs;
        this.multicasterFactory = dependencies.multicasterFactory;
        this.circuitBreaker = dependencies.circuitBreaker;
        this.rateLimiter = dependencies.rateLimiter;
        this.quotaNow = dependencies.quotaNow;
        this.orderingReports = new ALOutboundOrderingReportWait({
            timers: dependencies.timers,
            admissionStore: dependencies.outboundRuntime.admissionStore,
            sessionId: dependencies.connectionService.input.sessionId
        });
        this.qosProvider = dependencies.qosProvider;
        this.faultPort = dependencies.faultPort;
        this.#publications = new RtcSignedPublicationCarrier({
            groupCache: dependencies.groupCache,
            grantedTopics: dependencies.grantedTopics,
            publicationCrypto: dependencies.publicationCrypto,
            publicationVerifier: dependencies.publicationVerifier,
            topicSubscriptions: dependencies.topicSubscriptions,
            selfPrincipalId: dependencies.selfPrincipalId,
            selfSessionId: dependencies.connectionService.input.sessionId,
            clock: dependencies.outboundRuntime.clock
        });
        this.outboundDiagnostics = dependencies.outboundDiagnostics;
        this.clock = dependencies.outboundRuntime.clock;
        this.canVerify = dependencies.publicationCrypto.kind === 'available';
        this.selfPrincipalId = dependencies.selfPrincipalId;
        this.submission = new RtcOutboundSubmission({
            connectionService: dependencies.connectionService,
            clock: this.clock,
            faultPort: dependencies.faultPort,
            qosProvider: dependencies.qosProvider,
            diagnostics: dependencies.outboundDiagnostics
        });
        this.lateChildCopies = new RtcRelayLateChildCopies({
            timers: dependencies.timers,
            isChannelOpen: (peerId) =>
                this.connectionService.readPeer(peerId)?.channel?.readHealth().readyState === 'open'
        });
        this.#repairs = new RtcRepairPlanner({
            selfPeerId: dependencies.connectionService.input.sessionId,
            readyPeerIdsForLane: () => this.connectionService.readyPeerIdsForLane(),
            groupCache: dependencies.groupCache,
            overlayCache: dependencies.overlayCache,
            nowMs: () => this.clock.nowMs(),
            readOutboundObservation: (msg) => this.readOutboundObservation(msg),
            readOutgoingEffectivePolicy: (msg) =>
                this.readOutgoingQosPolicy(msg, this.readRoutedOverlayContext(msg)).effective,
            replanOutgoingMessage: (msg) => this.planOutgoingMessage(msg, 'replan')
        });
        this.outboundRuntime = this.createOutboundRuntime(dependencies);
    }

    private createOutboundRuntime(
        dependencies: WebRtcOverlayMulticastManager.Dependencies
    ): ALOutboundMessageRuntime<ALOutboundTransportMessage> {
        return new ALOutboundMessageRuntime<ALOutboundTransportMessage>({
            ...dependencies.outboundRuntime,
            ...this.createOutboundCarrierHooks(dependencies),
            ...this.createOutboundMessageHooks(),
            diagnostics: dependencies.outboundDiagnostics,
            settlements: (settlement) => {
                this.lateChildCopies.acceptSettlement(settlement);
                dependencies.outboundSettlements?.(settlement);
            }
        });
    }

    private createOutboundCarrierHooks(
        dependencies: WebRtcOverlayMulticastManager.Dependencies
    ): RtcOutboundCarrierHooks {
        return {
            carrier: 'rtc',
            recipientAuthentication: createRtcRecipientAuthentication({
                crypto: dependencies.publicationCrypto,
                groupCache: dependencies.groupCache,
                nowEpochMs: () => this.clock.nowMs()
            }),
            decodePreparedMessage: decodeALOutboundTransportMessage,
            dequeue: {
                types: WebRtcOverlayMulticastManager.OUTBOX_DEQUEUE_TYPES,
                resilience: dependencies.dequeueResilience
            },
            toOutboxEntry: (msg) =>
                QueueBoxUtilities.toResourceEntryFromMsg(
                    msg,
                    WebRtcOverlayMulticastManager.ENQUEUE_TYPE,
                    dependencies.creationNow()
                ),
            readMessageFromEntry: (entry) => decodePersistedALMessage(entry.resource)
        };
    }

    private createOutboundMessageHooks(): RtcOutboundMessageHooks {
        return {
            // A plan without authority is a new admission's; a retained message is planned with its captured one.
            planOutgoingMessage: (msg, authority) =>
                this.planOutgoingMessage(msg, authority === undefined ? 'admission' : 'replan'),
            planDequeuedMessage: (msg) => this.planOutgoingMessage(msg, 'dequeue'),
            signAdmittedMessage: async (msg) => await this.#publications.signAdmitted(msg),
            afterDequeueAdmission: undefined,
            readPendingAdmissionAuthority: async (message, prepared) =>
                this.readPendingAdmissionAuthority(message, prepared),
            readDequeuedAdmissionAuthority: async (message) => this.readPendingAdmissionAuthority(message, []),
            relayForward: createRtcRelayForward(
                this,
                (msg, fromPeerId) => this.planForwarding(msg, fromPeerId, 'left-out')
            ),
            sendPreparedMessage: async (prepared, _phase, lifecycle) =>
                await this.sendPreparedMessage(
                    reconstructALOutboundTransportMessage(prepared, lifecycle.canonicalMessage),
                    lifecycle,
                    prepared.ingressPeerId
                ),
            planRepairMessage: async (msg, request) =>
                this.#publications.planRepair(
                    msg,
                    request,
                    (isTargetAdmitted) => this.#repairs.planRepairMessage(msg, request, isTargetAdmitted)
                )
        };
    }

    getOrCreateMulticaster(overlayId: OverlayId): WebRtcOverlayMulticaster {
        let multicaster = this.multicasterByOverlayId.get(overlayId);

        if (!multicaster) {
            multicaster = this.multicasterFactory(overlayId);
            this.multicasterByOverlayId.set(overlayId, multicaster);
        }

        return multicaster;
    }

    async dispose(): Promise<void> {
        this.disposed = true;
        const disposingOutbound = this.outboundRuntime.dispose();
        this.multicasterByOverlayId.clear();
        await disposingOutbound;
    }

    cancel(msgId: string, traceId: string): ALOutboundCancelOutcome {
        return this.outboundRuntime.cancel(msgId, traceId);
    }

    async handOver(msgId: string): Promise<void> {
        await this.outboundRuntime.handOver(msgId);
    }

    /** Hands `watch` this carrier's resumed sends that hand over to WS (P4); see `ALOutboundResumedFallbackWatch`. */
    async watchResumedFallbacks(watch: (resumed: readonly ALMessage[]) => void): Promise<void> {
        await this.outboundRuntime.watchResumedFallbacks(watch);
    }

    async enqueueIfAbsent(msg: ALMessage): Promise<ALOutboundEnqueueResult> {
        const [result] = await this.enqueueAllIfAbsent([msg]);
        return result!;
    }

    /**
     * A granted publication enters only as a leg (`enqueueLegIfAbsent`), frozen to its subscribers before its admission
     * signs it: one carrying no proof is refused here as unsupported, before admission. Every other message is carried.
     */
    async enqueueAllIfAbsent(msgs: readonly ALMessage[]): Promise<readonly ALOutboundEnqueueResult[]> {
        const refusals = msgs.map((msg) => this.toUnsignedPublicationRefusal(msg));
        const accepted = msgs.filter((_, index) => refusals[index] === undefined);
        const carried = (await this.enqueueCarriedIfAbsent(accepted, null)).values();
        return msgs.map((_, index) => refusals[index] ?? carried.next().value!);
    }

    /**
     * Translates control admission into the inbound worker's exception-based handoff protocol. A control answers
     * an inbound message its admission already bounded, so it passes the circuit breaker but spends no send quota.
     */
    async handoffControlMessages(msgs: readonly ALMessage[]): Promise<void> {
        const results = this.refuseIfCarrierClosed(msgs) ?? await this.enqueueThroughCircuitBreaker(msgs, null);
        for (const result of results) {
            const error = toRtcControlHandoffError(result);
            if (error !== undefined) {
                throw error;
            }
        }
    }

    /**
     * One sender carrier leg; `hand-over` means a fallback carrier exists. A granted publication is frozen to its
     * subscribers and signed in its first admission, after that admission's read stamped it; a leg refused before
     * admission answers the verdict `toRtcGrantedLegVerdict` gives. Every fallback verdict its carried leg reaches (a
     * signer that cannot sign in the admission among them) names the leg its sender gave.
     */
    async enqueueLegIfAbsent(msg: ALMessage, carrierGap: RtcCarrierGapAdmission): Promise<ALOutboundEnqueueResult> {
        if (this.disposed || !this.#publications.isGrantedPublication(msg)) {
            return await this.enqueueCarriedLegIfAbsent(msg, carrierGap);
        }
        const admitted = this.#publications.admitLeg(msg, (leg) => this.toRtcOriginAdmittedMessage(leg).message);
        return await admitted.fold(
            async (left) =>
                WebRtcOverlayMulticastManager.toProtectedEnqueueResult(msg, toRtcGrantedLegVerdict(left, carrierGap)),
            async (carried) => {
                const result = await this.enqueueCarriedLegIfAbsent(carried, carrierGap);
                return isALDeliveryAdmissionFallbackVerdict(result.verdict) ? { ...result, message: msg } : result;
            }
        );
    }

    /**
     * A leg with a fallback carrier (`hand-over`) answers a carrier gap with `no-route` at once, so the fallback
     * takes the message; a leg without one (`hold`) lets a durable send wait it out.
     */
    private async enqueueCarriedLegIfAbsent(
        msg: ALMessage,
        carrierGap: RtcCarrierGapAdmission
    ): Promise<ALOutboundEnqueueResult> {
        const availability = !this.disposed && isRtcCarrierGapHandedOver(msg, carrierGap)
            ? this.readCarrierAvailability(msg)
            : undefined;
        const acceptance = availability && this.readOriginHopAcceptance(msg, availability);
        if (isRtcOriginRouteUnavailable(acceptance)) {
            const plan = this.planOutgoingMessage(msg, 'hand-over');
            if (plan.dropReasonCode === 'no-route') {
                return {
                    ...WebRtcOverlayMulticastManager.toProtectedEnqueueResult(msg, {
                        kind: 'unroutable',
                        reason: 'no-route',
                        detail: plan.dropReason ?? 'RTC accepted route is unavailable'
                    }),
                    hopAcceptance: plan.hopAcceptance
                };
            }
        }
        if (availability?.kind !== 'unavailable') {
            const [result] = await this.enqueueCarriedIfAbsent([msg], carrierGap === 'hand-over' ? 'ws' : null);
            return result!;
        }
        return WebRtcOverlayMulticastManager.toProtectedEnqueueResult(msg, {
            kind: 'unroutable',
            reason: 'no-route',
            detail: availability.reason
        });
    }

    /** An already-open circuit spends no quota token; local quota refusals never enter failure accounting. */
    private async enqueueCarriedIfAbsent(
        msgs: readonly ALMessage[],
        fallbackCarrier: 'ws' | null
    ): Promise<readonly ALOutboundEnqueueResult[]> {
        if (msgs.length === 0) {
            return [];
        }
        const closed = this.refuseIfCarrierClosed(msgs);
        if (closed !== undefined) {
            return closed;
        }

        if (!this.rateLimiter.allowAt(this.quotaNow())) {
            return this.refuseHandoff(msgs, 'rate-limited');
        }
        return await this.orderingReports.admitAfterReports(
            msgs,
            async () => await this.enqueueThroughCircuitBreaker(msgs, fallbackCarrier)
        );
    }

    private toUnsignedPublicationRefusal(msg: ALMessage): ALOutboundEnqueueResult | undefined {
        return this.#publications.isGrantedPublication(msg) && msg.proof === undefined
            ? WebRtcOverlayMulticastManager.toProtectedEnqueueResult(msg, {
                kind: 'refused',
                reason: 'unsupported',
                detail: RTC_GRANTED_PUBLICATION_REFUSALS.unsigned
            })
            : undefined;
    }

    private refuseIfCarrierClosed(msgs: readonly ALMessage[]): readonly ALOutboundEnqueueResult[] | undefined {
        if (this.disposed) {
            return msgs.map((msg) => WebRtcOverlayMulticastManager.toDisposedEnqueueResult(msg));
        }
        if (!this.circuitBreaker.isAllowedThrough()) {
            return this.refuseHandoff(msgs, 'circuit-open');
        }
        return undefined;
    }

    private async enqueueThroughCircuitBreaker(
        msgs: readonly ALMessage[],
        fallbackCarrier: 'ws' | null
    ): Promise<readonly ALOutboundEnqueueResult[]> {
        const either = await CircuitBreaker.tryToRun<readonly ALOutboundEnqueueResult[]>(
            this.circuitBreaker,
            () => this.outboundRuntime.enqueueAllIfAbsent(msgs, fallbackCarrier),
            (results) => results.every(isRtcEnqueueBreakerSuccess)
        );
        return either.fold(
            (error) =>
                error.message === 'Not allowed to run'
                    ? this.refuseHandoff(msgs, 'circuit-open')
                    : msgs.map((msg) =>
                        WebRtcOverlayMulticastManager.toProtectedEnqueueResult(msg, {
                            kind: 'failed',
                            detail: `RTC enqueue failed: ${error.message}`
                        })
                    ),
            (value) => value
        );
    }

    private refuseHandoff(
        msgs: readonly ALMessage[],
        reason: ALOutboundRtcHandoffRefusal['reason']
    ): readonly ALOutboundEnqueueResult[] {
        writeALOutboundRuntimeDiagnostic(this.outboundDiagnostics, {
            kind: 'rtc-handoff-refusal',
            reason,
            messageCount: msgs.length
        });
        const detail = reason === 'circuit-open'
            ? 'RTC enqueue circuit breaker open'
            : 'RTC enqueue rate limit exceeded';
        return msgs.map((msg) =>
            WebRtcOverlayMulticastManager.toProtectedEnqueueResult(msg, { kind: 'unroutable', reason, detail })
        );
    }

    private static toProtectedEnqueueResult(
        msg: ALMessage,
        verdict: Extract<ALDeliveryAdmissionVerdict, { kind: 'refused' | 'unroutable' | 'failed'; }>
    ): ALOutboundEnqueueResult {
        return { verdict, message: msg, entries: [], reason: verdict.detail, trackedReceiptAlgo: 'none' };
    }

    private static toDisposedEnqueueResult(msg: ALMessage): ALOutboundEnqueueResult {
        const verdict: ALDeliveryAdmissionVerdict = {
            kind: 'skipped',
            reason: 'disposed',
            detail: 'RTC overlay multicast manager is disposed.'
        };
        return { verdict, message: msg, entries: [], reason: verdict.detail, trackedReceiptAlgo: 'none' };
    }

    /** Awaited on each message object before it is planned, so the planner reads a granted frame's verdict. */
    async verifyPublicationProof(msg: ALMessage): Promise<boolean> {
        return await this.#publications.verifyPublicationProof(msg);
    }

    /** A forward its store could not persist throws into the inbound claim, which retries it. */
    async forwardIfRequired(
        msg: ALMessage,
        fromPeerId?: PeerId
    ): Promise<readonly ResourceEntry[]> {
        await this.verifyPublicationProof(msg);
        const forwarding = this.planForwarding(msg, fromPeerId, 'awaited');
        if (forwarding === undefined) {
            return [];
        }
        const result = await this.lateChildCopies.admitForward(
            { plan: forwarding, readyPeerIds: this.connectionService.readyPeerIdsForLane(), nowMs: this.clock.nowMs() },
            async () => await this.outboundRuntime.enqueueIfAbsent(forwarding.msg, forwarding)
        );
        writeALOutboundRelayForwardDiagnostic(this.outboundDiagnostics, forwarding.msg, result.verdict);
        if (result.verdict.kind === 'storage-unavailable') {
            throw new Error(result.reason ?? 'RTC forward admission returned storage-unavailable');
        }
        return result.entries;
    }

    async forwardRetriedCopy(copy: ALInboundMessageRuntime.RetriedCopy): Promise<void> {
        await this.verifyPublicationProof(copy.msg);
        const retried = await this.outboundRuntime.retransmitAdmittedMessage(
            toRtcRetriedCopyRetransmission(copy, this.planForwarding(copy.msg, copy.fromPeerId, 'left-out'))
        );
        writeALOutboundRelayForwardDiagnostic(this.outboundDiagnostics, copy.msg, retried.verdict);
    }

    /** A peer is present while it is a member of the room of the message and ready on this lane. */
    isRoomPeerPresent(msg: ALMessage, peerId: string): boolean {
        const groupRef = readALTargetGroupRef(msg);
        const snapshot = groupRef ? this.readGroupSnapshotByRef(groupRef) : undefined;
        return snapshot !== undefined && isSessionInGroup(snapshot, peerId) &&
            this.connectionService.readyPeerIdsForLane().includes(peerId);
    }

    /** The inbound runtime's route capabilities over this lane's layouts (6d). */
    toInboundRoutes(): RtcInboundRoutes {
        return createRtcInboundRoutes(this, (msg) => this.readOutboundObservation(msg));
    }

    /** A first forward waits for a child whose channel is closed; a retried one leaves it to that waiting copy. */
    private planForwarding(
        msg: ALMessage,
        fromPeerId: PeerId | undefined,
        closedChildren: 'awaited' | 'left-out'
    ): ALOutboundDispatchPlan<ALOutboundTransportMessage> | undefined {
        if (!msg.targets) {
            return undefined;
        }

        if (msg.targets.mode === 'unicast') {
            return undefined;
        }

        const source = fromPeerId === undefined ? undefined : { kind: 'rtc-peer' as const, peerId: fromPeerId };
        const admissionPlan = this.planIncomingMessage(msg, source, { nowMs: this.clock.nowMs(), copy: 'arriving' });
        if (admissionPlan.dropReason) {
            return undefined;
        }
        const context = this.readRoutedOverlayContext(msg);
        if (!context) {
            return undefined;
        }

        const qos = this.readForwardingQosInput(msg, context, fromPeerId);
        const lateChildren = this.readLateChildren({ msg, fromPeerId, qos }, context.overlay);
        const dispatchPlan = this.getOrCreateMulticaster(context.overlayId).createForwardingPlan(msg, context, {
            fromPeerId,
            awaitedChildPeerIds: closedChildren === 'awaited' ? lateChildren.awaitedPeerIds : [],
            qos
        });
        if (closedChildren === 'awaited') {
            writeALOutboundRelayChildLeftOutDiagnostics(this.outboundDiagnostics, msg, {
                childPeerIds: lateChildren.leftOutPeerIds,
                limit: RTC_RELAY_LATE_CHILD_MAX_COPIES
            });
        }
        const planned = toRtcOutboundDispatch(
            toProofPreservingALOutboundMessage(msg, dispatchPlan.handlingPlan.effective),
            dispatchPlan
        );
        return {
            ...planned,
            preparedMessages: planned.preparedMessages.map((prepared) => ({
                ...prepared,
                ingressPeerId: fromPeerId ?? null
            }))
        };
    }

    private readLateChildren(
        frame: Pick<RtcRelayedFrame, 'msg' | 'fromPeerId' | 'qos'>,
        overlay: OverlayInfo | undefined
    ): RtcLateChildren {
        return this.lateChildCopies.readLateChildren({
            ...frame,
            acceptedPeerIds: overlay?.nextHopSessionIds ?? [],
            readyPeerIds: this.connectionService.readyPeerIdsForLane(),
            nowMs: this.clock.nowMs()
        });
    }

    private readForwardingQosInput(
        msg: ALMessage,
        context: OverlayMulticasterContext,
        fromPeerId: PeerId | undefined
    ): ALQosNormalizationInput {
        return resolveALQosNormalizationInput(
            msg,
            {
                direction: 'outbound',
                selfPeerId: this.connectionService.input.sessionId,
                fromPeerId,
                connectedPeerIds: this.connectionService.readyPeerIdsForLane(),
                groupMemberPeerIds: readGroupMemberSessionIds(context.room),
                overlayNeighborPeerIds: context.overlay.nextHopSessionIds
            },
            this.qosProvider
        );
    }

    planIncomingMessage(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source | undefined,
        observations: ALInboundPlanningObservations
    ): ALMessageHandlingPlan {
        const nowMs = observations.nowMs;
        const fromPeerId = source && source.kind !== 'trusted-server' ? source.peerId : undefined;
        const groupRef = readALTargetGroupRef(msg);
        const snapshot = groupRef ? this.readGroupSnapshotByRef(groupRef) : undefined;
        const { overlayId, layoutChanges } = this.readOutboundObservation(msg);
        const overlay = overlayId ? this.overlayCache.read(overlayId) : undefined;
        const admission = computeRtcRoomSnapshotAdmission({
            message: msg,
            snapshot,
            overlay,
            layoutChanges,
            selfPeerId: this.connectionService.input.sessionId,
            fromPeerId,
            recipientPeerId: undefined,
            ingressHopVerdict: observations.copy === 'admitted' ? 'already-judged' : 'judged',
            nowMs
        });
        const plan = this.planRoomMessageHandling({ msg, fromPeerId, admission, overlay, observations, nowMs });
        return this.#publications.planIncomingPublication({
            msg,
            fromPeerId,
            snapshot,
            admission,
            plan,
            roomPlan: toRtcRoomSnapshotHandlingPlan(plan, admission, fromPeerId),
            nowMs
        });
    }

    private planRoomMessageHandling(input: RtcRoomMessagePlanningInput): ALMessageHandlingPlan {
        const { msg, fromPeerId, admission, observations, nowMs } = input;
        const messageContext = {
            selfPeerId: this.connectionService.input.sessionId,
            fromPeerId,
            connectedPeerIds: this.connectionService.readyPeerIdsForLane(),
            ...toALLayoutPlanningContext(admission, input.overlay)
        };
        const qos = resolveALQosNormalizationInput(msg, { ...messageContext, direction: 'inbound' }, this.qosProvider);
        const awaitedChildPeerIds = this.readLateChildren({ msg, fromPeerId, qos }, input.overlay)
            .awaitedPeerIds;
        const policyMessage = fromPeerId !== undefined && msg.targets?.mode !== 'unicast'
            ? { ...msg, forwarding: { ...msg.forwarding, nextHopPeerIds: undefined } }
            : msg;
        return planALMessageHandling(
            policyMessage,
            { ...messageContext, awaitedChildPeerIds, ...observations, nowMs },
            qos
        );
    }

    async acceptControlMessage(msg: ALMessage): Promise<ALOutboundControlAdmissionResult> {
        if (this.disposed) {
            return { kind: 'not-handled' };
        }

        return await this.outboundRuntime.acceptControlMessage(msg, 'peer');
    }

    private readOutboundObservation(msg: ALMessage): RtcOutboundObservation {
        return readRtcOutboundObservation({
            message: msg,
            groupCache: this.groupCache,
            overlayCache: this.overlayCache,
            layoutTransitionsCache: this.layoutTransitionsCache,
            plannedOverlayCache: this.plannedOverlayCache,
            replacedLayoutOverlapMs: this.replacedLayoutOverlapMs,
            connectedPeerIds: this.connectionService.readyPeerIdsForLane(),
            nowMs: this.clock.nowMs()
        });
    }

    private readRoutedOverlayContext(msg: ALMessage): OverlayMulticasterContext | undefined {
        return toRoutedOverlayContext(this.readOutboundObservation(msg), this.connectionService.input.sessionId);
    }

    private readCarrierAvailability(msg: ALMessage): RtcOutboundCarrierAvailability {
        return computeRtcOutboundCarrierAvailability({
            message: msg,
            observation: this.readOutboundObservation(msg),
            selfPeerId: this.connectionService.input.sessionId,
            selfPrincipalId: this.selfPrincipalId
        });
    }

    private readGroupSnapshotByRef(ref: GroupRef): GroupSnapshot | undefined {
        return readRtcGroupSnapshotByRef(this.groupCache, ref);
    }

    private planDirectDispatch(msg: ALMessage): OverlayMulticastDispatchPlan {
        const handlingPlan = this.planIncomingMessage(msg, undefined, { nowMs: this.clock.nowMs(), copy: 'arriving' });
        return {
            handlingPlan,
            transportMessages: handlingPlan.forwarding.nextHopPeerIds.map((peerId) => ({
                ...msg,
                forwarding: { ...msg.forwarding, nextHopPeerIds: [peerId] }
            }))
        };
    }

    private readOutgoingQosPolicy(
        msg: ALMessage,
        context: OverlayMulticasterContext | undefined
    ): ALQosNormalizationResult {
        return normalizeALQosPolicy(
            msg,
            resolveALQosNormalizationInput(
                msg,
                {
                    direction: 'outbound',
                    selfPeerId: this.connectionService.input.sessionId,
                    connectedPeerIds: this.connectionService.readyPeerIdsForLane(),
                    groupMemberPeerIds: this.readOutboundObservation(msg).room?.activeSessions
                        .map((session) => session.sessionId),
                    overlayNeighborPeerIds: context?.overlay.nextHopSessionIds
                },
                this.qosProvider
            )
        );
    }

    /** A plan that carries a signed message keeps every signed field: its copies carry the origin's proof. */
    private planOutgoingMessage(
        original: ALMessage,
        stage: RtcOutgoingPlanStage
    ): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
        const { availability, policy, message: msg } = this.toRtcOriginAdmittedMessage(original);
        const plan = this.computeOriginRefusal({ msg, original, policy, storedSend: RTC_STORED_SEND_STAGES.has(stage) })
            .fold((refusal) => refusal, () => this.planOriginatingDispatch(msg, availability, stage));
        const selfPeerId = this.connectionService.input.sessionId;
        const frozen = toRtcReceiptProofDispatchPlan(
            toRtcFrozenAudienceDispatchPlan(toRtcEmptyAudienceDispatchPlan(plan, policy.effective), selfPeerId),
            { room: this.readOutboundObservation(msg).room, selfPeerId, nowMs: this.clock.nowMs() }
        );
        const planned = toRtcSentPositionRecordingPlan(toALOutboundMintingPlan(frozen, stage, selfPeerId));
        this.#publications.assertSignedPlanKept(original, planned);
        return planned;
    }

    /**
     * The origin freezes its room send at the first plan whose room authority admits it, a granted publication to its
     * subscribe holders whether its leg or a later dispatch first holds that authority, then normalizes it.
     */
    private toRtcOriginAdmittedMessage(original: ALMessage): RtcOriginAdmittedMessage {
        const origin = this.#publications.toFreezingOrigin(original);
        const availability = this.readCarrierAvailability(original);
        const context = availability.kind === 'available' ? availability.context : undefined;
        const frozen = toRtcCarrierGapFrozenMessage(original, availability, origin) ??
            toRtcOriginFrozenMessage(original, context, origin);
        const policy = this.readOutgoingQosPolicy(frozen, context);
        return { availability, policy, message: toProofPreservingALOutboundMessage(frozen, policy.effective) };
    }

    private computeOriginRefusal(
        input: RtcOriginRefusalInput
    ): Either<ALOutboundDispatchPlan<ALOutboundTransportMessage>, ALMessage> {
        const { original, policy } = input;
        return this.computeOriginCarriageRefusal(input)
            .flatMap<ALOutboundDispatchPlan<ALOutboundTransportMessage>, ALMessage>(
                (refusal) => Either.ofLeft(refusal),
                (carried) =>
                    computeALOutboundAckRefusal<ALOutboundTransportMessage>({ msg: carried, carrier: 'rtc', policy })
            )
            .flatMap<ALOutboundDispatchPlan<ALOutboundTransportMessage>, ALMessage>(
                (refusal) => Either.ofLeft(refusal),
                (admissible) => computeALOutboundOrderingRefusal({ msg: admissible, policy })
            )
            .flatMap<ALOutboundDispatchPlan<ALOutboundTransportMessage>, ALMessage>(
                (refusal) => Either.ofLeft(refusal),
                (carried) => computeRtcFrozenAudienceRefusal(carried, original)
            )
            .flatMap<ALOutboundDispatchPlan<ALOutboundTransportMessage>, ALMessage>(
                (refusal) => Either.ofLeft(refusal),
                (frozen) => this.computeOriginReceiptKeyRefusal(frozen, input)
            )
            .flatMap(
                (refusal) => Either.ofLeft(refusal),
                (carried) => computeRtcLeaderRefusal(carried, original)
            );
    }

    /** Whether the RTC carrier may carry the send at all: its broadcast scope, its exclusivity and its publication. */
    private computeOriginCarriageRefusal(
        { msg, original, policy, storedSend }: RtcOriginRefusalInput
    ): Either<ALOutboundDispatchPlan<ALOutboundTransportMessage>, ALMessage> {
        return computeRtcBroadcastScopeRefusal(msg)
            .flatMap<ALOutboundDispatchPlan<ALOutboundTransportMessage>, ALMessage>(
                (refusal) => Either.ofLeft(refusal),
                (carried) => computeRtcExclusiveRefusal(carried, original, policy.effective)
            )
            .flatMap<ALOutboundDispatchPlan<ALOutboundTransportMessage>, ALMessage>(
                (refusal) => Either.ofLeft(refusal),
                (carried) => this.#publications.computeOriginRefusal({ carried, original, storedSend })
            );
    }

    private computeOriginReceiptKeyRefusal(
        frozen: ALMessage,
        { original, policy, storedSend }: RtcOriginRefusalInput
    ): Either<ALOutboundDispatchPlan<ALOutboundTransportMessage>, ALMessage> {
        return computeRtcReceiptKeyRefusal({
            msg: frozen,
            original,
            effective: policy.effective,
            room: this.readOutboundObservation(frozen).room,
            canVerify: this.canVerify,
            storedSend,
            nowMs: this.clock.nowMs()
        });
    }

    private planOriginatingDispatch(
        msg: ALMessage,
        availability: RtcOutboundCarrierAvailability,
        stage: RtcOutgoingPlanStage
    ): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
        const alreadyOwned = stage === 'dequeue';
        const context = availability.kind === 'available' ? availability.context : undefined;
        if (!msg.targets) {
            return toRtcUnaddressedDispatchPlan(msg, this.readOutgoingQosPolicy(msg, context).effective);
        }
        // A departed sender's own refusal holds for a peer-addressed room send as for any other (D1104).
        const departed = availability.kind === 'unauthorized' && availability.cause === 'sender-departed';
        if (msg.targets.mode === 'unicast' && !departed) {
            return this.planOriginOutboundDispatch(msg, this.planDirectDispatch(msg));
        }
        if (availability.kind === 'unavailable') {
            return this.planCarrierGap(msg, availability, alreadyOwned);
        }
        if (availability.kind === 'pending' && alreadyOwned) {
            throw new NotReadyException(50, availability.reason);
        }
        if (availability.kind === 'pending' || availability.kind === 'unauthorized') {
            return {
                dropReason: availability.reason,
                dropReasonCode: availability.kind === 'pending' ? 'not-yet-in-sync' : 'unauthorized',
                lane: 'volatile',
                msg,
                preparedMessages: []
            };
        }
        return context
            ? this.planOverlayDispatch(msg, context, stage)
            : toRtcNoRouteDispatchPlan(msg, 'without overlay context');
    }

    /** An admission whose every ready next hop is backpressured is planned again with that live state (D184). */
    private planOverlayDispatch(
        msg: ALMessage,
        context: OverlayMulticasterContext,
        stage: RtcOutgoingPlanStage
    ): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
        const multicaster = this.getOrCreateMulticaster(context.overlayId);
        const qos = resolveALQosNormalizationInput(
            msg,
            {
                direction: 'outbound',
                selfPeerId: this.connectionService.input.sessionId,
                connectedPeerIds: this.connectionService.readyPeerIdsForLane(),
                groupMemberPeerIds: readGroupMemberSessionIds(context.room),
                overlayNeighborPeerIds: context.overlay.nextHopSessionIds
            },
            this.qosProvider
        );
        const plan = multicaster.createOriginatingPlan(msg, context, qos);
        const acceptance = RTC_STORED_SEND_STAGES.has(stage)
            ? undefined
            : this.readOriginHopAcceptance(msg, this.readCarrierAvailability(msg));
        if (stage === 'hand-over' && !plan.handlingPlan.dropReason && isRtcOriginRouteUnavailable(acceptance)) {
            return { ...toRtcNoRouteDispatchPlan(msg, 'without a ready accepted RTC edge'), hopAcceptance: acceptance };
        }
        const planned = stage === 'admission' && this.decideBackpressure(msg, plan)
            ? multicaster.createOriginatingPlan(msg, context, { ...qos, live: { ...qos.live, backpressured: true } })
            : plan;
        const hold = resolveRtcUnplacedAudienceHold({ msg, plan: planned, overlay: context.overlay, stage });
        if (hold.kind === 'waiting') {
            throw new NotReadyException(50, hold.reason);
        }
        return {
            ...(hold.kind === 'held' ? hold.plan : this.planOriginOutboundDispatch(msg, planned)),
            hopAcceptance: toRtcPlannedHopAcceptance(acceptance, planned.handlingPlan.forwarding.nextHopPeerIds)
        };
    }

    /** The owned children of this session's own send, split by whether their lane is open now. */
    private readOriginHopAcceptance(
        msg: ALMessage,
        availability: RtcOutboundCarrierAvailability
    ): ALDeliveryHopAcceptance | undefined {
        return computeRtcOriginHopAcceptance({
            message: msg,
            availability,
            origin: this.#publications.toFreezingOrigin(msg),
            readyPeerIds: this.connectionService.readyPeerIdsForLane()
        });
    }

    /**
     * Whether a dispatchable data origination meets backpressure: a scripted fault holds the carrier for it, spending
     * one of the fault's counts, or every ready next hop's reliable channel is full. A control or a plan with nothing
     * to send reads neither.
     */
    private decideBackpressure(msg: ALMessage, plan: OverlayMulticastDispatchPlan): boolean {
        if (
            isALControlTypeId(msg.payload.typeId) || plan.handlingPlan.dropReason || plan.transportMessages.length === 0
        ) {
            return false;
        }
        if (this.faultPort.decideBackpressure('rtc', msg)) {
            return true;
        }
        return computeRtcBackpressure(
            plan.transportMessages.flatMap((copy) => {
                const peerId = copy.forwarding?.nextHopPeerIds?.[0];
                const health = peerId === undefined
                    ? undefined
                    : this.connectionService.readPeer(peerId)?.channel?.readHealth();
                return health?.readyState === 'open' ? [health] : [];
            })
        );
    }

    /** The carrier holds a durable origin send until its exact accepted overlay returns; nothing else waits. */
    private planCarrierGap(
        msg: ALMessage,
        gap: Extract<RtcOutboundCarrierAvailability, { kind: 'unavailable'; }>,
        alreadyOwned: boolean
    ): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
        const handling = planRtcCarrierGapHandling(msg, {
            admission: gap.admission,
            selfPeerId: this.connectionService.input.sessionId,
            connectedPeerIds: this.connectionService.readyPeerIdsForLane(),
            nowMs: this.clock.nowMs(),
            qosProvider: this.qosProvider
        });
        if (
            !isRtcCarrierGapHeld({
                message: msg,
                admission: gap.admission,
                handling,
                selfPeerId: this.connectionService.input.sessionId
            })
        ) {
            return toRtcNoRouteDispatchPlan(msg, `in a carrier gap: ${gap.reason}`);
        }
        if (alreadyOwned) {
            throw new NotReadyException(50, gap.reason);
        }
        return toRtcCarrierGapHeldDispatchPlan(msg, handling.effective);
    }

    private planOriginOutboundDispatch(
        msg: ALMessage,
        plan: OverlayMulticastDispatchPlan
    ): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
        const missingPeerId = this.readMissingImmediatePeer(plan);
        return missingPeerId === undefined ? toRtcOutboundDispatch(msg, plan) : {
            dropReason: `Skipping immediate RTC dispatch without RTC channel for peer ${missingPeerId}`,
            dropReasonCode: 'no-route',
            lane: 'volatile',
            msg,
            preparedMessages: []
        };
    }

    private readMissingImmediatePeer(plan: OverlayMulticastDispatchPlan): string | undefined {
        if (shouldAwaitALRoute(plan.handlingPlan.effective)) {
            return undefined;
        }
        return plan.transportMessages
            .map((message) => message.forwarding?.nextHopPeerIds?.[0])
            .find((peerId) => peerId !== undefined && !this.connectionService.readPeer(peerId)?.channel);
    }

    private async sendPreparedMessage(
        msg: ALMessage,
        lifecycle: ALOutboundMessageRuntime.SendLifecycle,
        ingressPeerId: string | null
    ): Promise<ALOutboundPreparedSendResult> {
        if (lifecycle.signal.aborted) {
            return { status: 'cancelled', submissionAttempted: false, reason: 'RTC transport owner was disposed.' };
        }
        const nowMs = this.clock.nowMs();
        if (lifecycle.expiresAtMs !== undefined && lifecycle.expiresAtMs <= nowMs) {
            return {
                status: 'expired',
                submissionAttempted: false,
                reason: 'RTC message deadline elapsed before native submission.'
            };
        }
        const childPeerId = msg.forwarding?.nextHopPeerIds?.[0];
        const canonicalMessage = lifecycle.canonicalMessage;
        const readRefusal = () => this.readDispatchRefusal(canonicalMessage, ingressPeerId, childPeerId);
        if (ingressPeerId === null || childPeerId === undefined) {
            return readRefusal() ?? await this.submission.send(msg, lifecycle);
        }
        return await this.lateChildCopies.send({
            copy: toRtcRelayedCopy(canonicalMessage, childPeerId),
            lifecycle,
            isOrdered: () =>
                this.readOutgoingQosPolicy(canonicalMessage, this.readRoutedOverlayContext(canonicalMessage))
                    .effective.supersedence.algo === 'none',
            readRefusal,
            submit: async () => await this.submission.send(msg, lifecycle)
        });
    }

    private readDispatchRefusal(
        message: ALMessage,
        ingressPeerId: string | null,
        recipientPeerId: string | undefined
    ): ALOutboundSettledSendResult | undefined {
        // The hop a relayed copy came over was judged at its arrival: a parent that left since ends no copy it gave.
        const admission = this.readRtcDispatchAuthority({
            message,
            ingressPeerId,
            ingressHopVerdict: 'already-judged',
            recipientPeerId
        });
        return toRtcDispatchRefusal(
            admission,
            ingressPeerId === null && message.id.senderId === this.connectionService.input.sessionId
        );
    }

    private readPendingAdmissionAuthority(
        message: ALMessage,
        preparedMessages: readonly ALOutboundTransportMessage[]
    ): ALOutboundMessageRuntime.PendingAdmissionAuthority {
        const heldWithoutCopies = preparedMessages.length === 0;
        const judged = { message, ingressHopVerdict: 'judged' as const };
        const admissions = heldWithoutCopies
            ? [this.readRtcDispatchAuthority({ ...judged, ingressPeerId: null, recipientPeerId: undefined })]
            : preparedMessages.map(({ ingressPeerId, forwarding }) =>
                this.readRtcDispatchAuthority({
                    ...judged,
                    ingressPeerId,
                    recipientPeerId: forwarding?.nextHopPeerIds?.[0]
                })
            );
        return toRtcHeldMessageAuthority({ message, heldWithoutCopies, admissions });
    }

    private readRtcDispatchAuthority(input: RtcDispatchAuthorityInput): RtcRoomSnapshotAdmission {
        const { message, ingressPeerId, ingressHopVerdict, recipientPeerId } = input;
        const observed = this.readOutboundObservation(message);
        const selfPeerId = this.connectionService.input.sessionId;
        const availability = computeRtcOutboundCarrierAvailability({
            message,
            observation: observed,
            selfPeerId,
            selfPrincipalId: this.selfPrincipalId
        });
        if (availability.kind === 'unavailable') {
            return { kind: 'pending', reason: availability.reason };
        }
        if (availability.kind !== 'available') {
            return availability;
        }
        const observation = {
            message,
            snapshot: readALTargetGroupRef(message) ? observed.room : undefined,
            overlay: observed.overlay,
            layoutChanges: observed.layoutChanges,
            selfPeerId,
            ingressHopVerdict,
            nowMs: observed.nowMs
        };
        if (ingressPeerId !== null) {
            const ingress = computeRtcRoomSnapshotAdmission({
                ...observation,
                fromPeerId: ingressPeerId,
                recipientPeerId: undefined
            });
            if (ingress.kind === 'pending' || ingress.kind === 'unauthorized') {
                return ingress;
            }
        }
        return computeRtcRoomSnapshotAdmission({ ...observation, fromPeerId: undefined, recipientPeerId });
    }
}
