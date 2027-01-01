import { Temporal } from '@js-temporal/polyfill';

import { resolveBrowserRtcOverlayALOutboundRuntimeStores } from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import {
    AL_RTC_OVERLAY_CAPABILITIES,
    toALCarrierQosInputProvider
} from '@shared/al-contracts/al-carrier-capabilities.ts';
import type { ALQosInputProvider } from '@shared/al-contracts/al-policy.ts';
import type { ALDeliverySettlementSink } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { EdgeConfirmationJoin } from '@shared/alm/edge-delivery/edge-confirmation-join.ts';
import type {
    ALInboundRuntimeStores,
    ALVolatileInboundRuntimeStores
} from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import type { ALSessionAppHandOvers } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import type { ALOrderedTrackRate } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type {
    ALCheckpointOutboundRuntimeStores,
    ALOutboundRuntimeDiagnosticsSink,
    ALVolatileOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';
import type {
    ClientInfo,
    IceConfig,
    OverlayId
} from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { WebRtcOverlayMulticaster } from '@shared/multicast/overlay-multicast-contracts.ts';
import type { RtcGrantedTopicReader } from '@shared/multicast/publication/rtc-granted-topic-reader.ts';
import type { RtcPublicationProofVerifierPort } from '@shared/multicast/publication/rtc-publication-proof-verifier-port.ts';
import type { RtcTopicSubscriptionReader } from '@shared/multicast/publication/rtc-topic-subscription-reader.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import { WebRtcOverlayMulticastService } from '@shared/multicast/web-rtc-overlay-multicast-service.ts';
import * as groupStateSnapshotsRepository from '@shared/repository/group-state-snapshots-repository.ts';
import * as overlaysRepository from '@shared/repository/overlays-repository.ts';
import { toCircuitBreaker } from '@shared/resilience/circuit-breaker.ts';
import { toRateLimiter } from '@shared/resilience/rate-limiter.ts';
import { createDefaultElapsedTimers, createDefaultTimers } from '@shared/resilience/timers.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import {
    DEFAULT_WEB_RTC_PEER_CONNECTION_ATTEMPT_BUDGET_POLICY,
    DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY,
    WebRtcConnectionService,
    type RtcDataChannelLaneConfig
} from '@shared/services/web-rtc-connection-service.ts';
import { defaultMaxMissedPings, defaultPingFrequencyMsecs } from '@shared/services/web-rtc-heartbeat-service.ts';
import {
    createDefaultWebRtcRxStreamerService,
    WebRtcRxStreamerService
} from '@shared/services/web-rtc-rx-streamer-service.ts';
import type { WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import type { PublicationCrypto } from '@shared/signature/publication-crypto.ts';
import type { TransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import {
    disposeRtcNativeObservationScope,
    type RtcSignalingDiagnostics
} from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import { WsRtcSignalingTransportUsingWsQBox } from '@shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts';

import { createBrowserRtcCapture } from './create-browser-rtc-capture.ts';

export interface InitialiseRtcOverlayMulticastManagerInput {
    readonly nowEpochMs: () => number;
    readonly workNowEpochMs: () => number;
    readonly creationNow?: QueueBoxUtilities.CreationClock;
    /** The server's bound on how long a replaced room layout stays routable, read once at connect. */
    readonly replacedLayoutOverlapMs: number;
    readonly qosProvider: ALQosInputProvider;
    /** The connect's volatile pair of the RTC overlay, over the session's one memory backend. */
    readonly volatileStores: ALVolatileOutboundRuntimeStores<ALOutboundTransportMessage>;
    /** The session's ordered-track ledger, the same one the WS client charges. */
    readonly orderedTrackRate: ALOrderedTrackRate;
    /** The connect's checkpoint pair of the RTC overlay, which its `local-checkpoint` admissions go to. */
    readonly checkpointStores: ALCheckpointOutboundRuntimeStores<ALOutboundTransportMessage>;
    readonly outboundSettlements: ALDeliverySettlementSink;
    readonly webRtcConnectionService: WebRtcConnectionService;
    readonly qboxEngine: InboxOutboxEngine;
    /** The connect's claim on its session's durable work, which only the durable lanes take. */
    readonly durableWorkOwnership: ALDurableWorkOwnership;
    /**
     * Whether the durable lane claims nothing, and the checkpoint lane starts no batch while the page owns the durable
     * work, until the connect's resumed sends with a WS fallback went to their watcher (P4): only a connect whose page
     * runs the `resumed-fallback-sends` lifecycle participant may say so.
     */
    readonly holdsResumedFallbacks: boolean;
    readonly outboundDiagnostics?: ALOutboundRuntimeDiagnosticsSink;
    /** The session's transport faults, the same port its data channels decide their frames by. */
    readonly faultPort: TransportFaultPort;
    readonly grantedTopics: RtcGrantedTopicReader;
    /** The session's one key, which signs each granted RTC publication. */
    readonly publicationCrypto: PublicationCrypto;
    /** The page's one verifier, which each granted RTC frame is verified by before it is forwarded or delivered. */
    readonly publicationVerifier: RtcPublicationProofVerifierPort;
    readonly topicSubscriptions: RtcTopicSubscriptionReader;
    /** The session's principal, whose subscribe grant a granted frame's delivery reads. */
    readonly selfPrincipalId: string;
    /** Absent, the page sends each confirmation of edge delivery in a frame of its own. */
    readonly confirmationJoin: EdgeConfirmationJoin | undefined;
}

export function initialiseRtcOverlayMulticastManager(
    input: InitialiseRtcOverlayMulticastManagerInput
) {
    const { webRtcConnectionService, qboxEngine } = input;
    const stores = resolveBrowserRtcOverlayALOutboundRuntimeStores(webRtcConnectionService.input.sessionId);
    const webRtcOverlayMulticastManager = new WebRtcOverlayMulticastManager({
        quotaNow: Date.now,
        timers: createDefaultTimers(),
        creationNow: input.creationNow ?? Temporal.Now.instant,
        connectionService: webRtcConnectionService,
        groupCache: groupStateSnapshotsRepository.readableGroupStateSnapshotCache(),
        overlayCache: overlaysRepository.readableAcceptedOverlayCache(),
        layoutTransitionsCache: overlaysRepository.readableLayoutTransitionsCache(),
        plannedOverlayCache: overlaysRepository.readablePlannedOverlayCache(),
        replacedLayoutOverlapMs: input.replacedLayoutOverlapMs,
        multicasterFactory: (overlayId: OverlayId): WebRtcOverlayMulticaster =>
            new WebRtcOverlayMulticastService(overlayId, webRtcConnectionService),
        outboundRuntime: createDefaultALOutboundRuntimeResources({
            nowMs: input.nowEpochMs,
            workNowMs: input.workNowEpochMs,
            decodePrepared: decodeALOutboundTransportMessage,
            queueEngine: qboxEngine,
            stores,
            volatileStores: input.volatileStores,
            checkpointStores: input.checkpointStores,
            durableWorkOwnership: input.durableWorkOwnership,
            orderedTrackRate: input.orderedTrackRate,
            holdsResumedFallbacks: input.holdsResumedFallbacks
        }),
        dequeueResilience: createDefaultALOutboundDequeueResilience(),
        outboundDiagnostics: input.outboundDiagnostics,
        outboundSettlements: input.outboundSettlements,
        qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, input.qosProvider),
        circuitBreaker: toCircuitBreaker(),
        rateLimiter: toRateLimiter(),
        faultPort: input.faultPort,
        grantedTopics: input.grantedTopics,
        publicationCrypto: input.publicationCrypto,
        publicationVerifier: input.publicationVerifier,
        topicSubscriptions: input.topicSubscriptions,
        selfPrincipalId: input.selfPrincipalId,
        confirmationJoin: input.confirmationJoin
    });

    return webRtcOverlayMulticastManager;
}

export interface InitialiseRtcRxStreamerInput {
    readonly nowEpochMs: () => number;
    readonly rttCreationNowEpochMs: () => number;
    readonly workNowEpochMs: () => number;
    readonly webRtcOverlayMulticastManager: WebRtcOverlayMulticastManager;
    /** The session's one key, which signs the receipts its inbound runtime sends for it, never through the manager. */
    readonly publicationCrypto: PublicationCrypto;
    readonly qboxEngine: InboxOutboxEngine;
    readonly clientData: ClientInfo;
    readonly inboundStores: ALInboundRuntimeStores;
    /** The session's inbound memory pair, the same one the WS client holds. */
    readonly inboundVolatileStores: ALVolatileInboundRuntimeStores;
    /** The connect's claim on its session's durable work, which only the durable lanes take. */
    readonly durableWorkOwnership: ALDurableWorkOwnership;
    readonly roomAuthorityRefresh?: WebRtcRxStreamerService.Input['roomAuthorityRefresh'];
    readonly inboundDiagnostics?: ALInboundRuntimeDiagnosticsSink;
    /** Absent, nothing is reported of the live values this receiver keeps none of. */
    readonly onDataAdmission?: WebRtcRxStreamerService.Input['onDataAdmission'];
    /** Absent, no recovery owner is told of a track this receiver can no longer order: a transport built without the messaging composition. */
    readonly onResyncRequired?: (resync: ALInboundResyncRequired) => void;
    /** Hears each range of a conversation this receiver skips. */
    readonly onOrderingSkip: (skip: ALInboundOrderingSkip) => void;
    /** Absent, this receiver's app was handed nothing, as far as its lanes can tell. */
    readonly appHandOvers?: ALSessionAppHandOvers;
    /** Absent, the page neither sends nor reads the frames of edge delivery. */
    readonly edgeDelivery?: WebRtcRxStreamerService.Input['edgeDelivery'];
}

export function initialiseRtcRxStreamer(
    input: InitialiseRtcRxStreamerInput
): WebRtcRxStreamerService {
    const { webRtcOverlayMulticastManager, qboxEngine, clientData } = input;
    return createDefaultWebRtcRxStreamerService({
        queueEngine: qboxEngine,
        multicast: webRtcOverlayMulticastManager,
        publicationCrypto: input.publicationCrypto,
        sessionId: clientData.sessionId,
        inboundStores: input.inboundStores,
        inboundVolatileStores: input.inboundVolatileStores,
        nowEpochMs: input.nowEpochMs,
        rttCreationNowEpochMs: input.rttCreationNowEpochMs,
        workNowEpochMs: input.workNowEpochMs,
        heartbeat: { maxMissedPings: defaultMaxMissedPings, pingFrequencyMsecs: defaultPingFrequencyMsecs },
        roomAuthorityRefresh: input.roomAuthorityRefresh,
        inboundDiagnostics: input.inboundDiagnostics,
        onDataAdmission: input.onDataAdmission,
        onResyncRequired: input.onResyncRequired,
        onOrderingSkip: input.onOrderingSkip,
        appHandOvers: input.appHandOvers,
        edgeDelivery: input.edgeDelivery,
        durableWorkOwnership: input.durableWorkOwnership
    });
}

export interface InitialiseRtcConnectionServiceInput {
    readonly creationEpochMs: () => number;
    readonly readServerExpiryEpochMs: WebRtcConnectionService.Dependencies['readServerExpiryEpochMs'];
    readonly webSocketQueueBox: WsQueueBoxClientService;
    readonly clientData: ClientInfo;
    readonly iceCandidates: IceConfig;
    readonly dataChannelName: string;
    readonly rtcSignalingTopicId: string;
    readonly faultPort: TransportFaultPort;
    readonly connectionId: RtcSignalingDiagnostics.Readout<string>;
    readonly rtcCaptureConfiguration: RtcSignalingDiagnostics.CaptureConfiguration;
    readonly signalingDiagnostics?: RtcSignalingDiagnostics['record'];
    readonly dataChannelLanes?: readonly RtcDataChannelLaneConfig[];
    readonly maxPeerConnections?: number;
    readonly peerAdmission: WebRtcConnectionService.PeerAdmission;
    /** The room a signal to the peer names, in the connection's application and workspace; undefined when it names none. */
    readonly resolveSignalRoom: (peerId: string) => GroupRef | undefined;
}

export interface BrowserRtcConnectionInitialization {
    readonly webRtcConnectionService: WebRtcConnectionService;
    readonly rtcCaptureReceipt: RtcSignalingDiagnostics.CaptureReceipt;
}

export async function initialiseRtcConnectionService(
    input: InitialiseRtcConnectionServiceInput
): Promise<BrowserRtcConnectionInitialization> {
    const signaler = new WsRtcSignalingTransportUsingWsQBox(
        input.webSocketQueueBox,
        input.rtcSignalingTopicId,
        {
            creationEpochMs: input.creationEpochMs,
            resolveSignalRoom: input.resolveSignalRoom
        }
    );
    // The server's time, not the device's: a page's next connect must number above this one after the device's clock went
    // back. The earliest that time can be, so that a slow answer to this connect's reading cannot put it above the next.
    const firstConnectionGeneration = Math.floor(input.creationEpochMs());
    const nowEpochMs = Date.now;
    const capture = createBrowserRtcCapture({
        configuration: input.rtcCaptureConfiguration,
        connectionId: input.connectionId,
        record: input.signalingDiagnostics,
        nowEpochMs
    });
    const dependencies: WebRtcConnectionService.Dependencies = {
        faultPort: input.faultPort,
        createOfferId: () => crypto.randomUUID(),
        nowEpochMs,
        readServerExpiryEpochMs: input.readServerExpiryEpochMs,
        firstConnectionGeneration,
        timers: createDefaultElapsedTimers(),
        signalingDiagnostics: capture.diagnostics,
        peerAdmission: input.peerAdmission
    };
    try {
        const connectionService = new WebRtcConnectionService(
            signaler,
            toBrowserRtcConnectionServiceInput(input),
            dependencies
        );
        await connectionService.connectSignaler();

        return { webRtcConnectionService: connectionService, rtcCaptureReceipt: capture.receipt };
    }
    catch (caught) {
        disposeRtcNativeObservationScope(capture.diagnostics, input.clientData.sessionId);
        throw caught;
    }
}

function toBrowserRtcConnectionServiceInput(
    input: InitialiseRtcConnectionServiceInput
): WebRtcConnectionService.InputDto {
    return {
        sessionId: input.clientData.sessionId,
        token: 'NOT_CREATED_YET',
        iceCandidates: input.iceCandidates,
        dataChannelName: input.dataChannelName,
        dataChannelLanes: input.dataChannelLanes,
        rtcSignalingTopicId: input.rtcSignalingTopicId,
        peerEstablishmentTimeout: {
            ...DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY,
            enabled: true
        },
        peerConnectionAttemptBudget: {
            ...DEFAULT_WEB_RTC_PEER_CONNECTION_ATTEMPT_BUDGET_POLICY,
            enabled: true
        },
        maxPeerConnections: input.maxPeerConnections
    };
}
