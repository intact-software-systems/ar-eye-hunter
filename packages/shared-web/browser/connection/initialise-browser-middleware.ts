import {
    resolveBrowserALCheckpointStores,
    type BrowserALCheckpointStores
} from '@shared-web/browser/al-runtime/browser-al-checkpoint-stores.ts';
import { initBrowserALRuntimeExpiryEviction } from '@shared-web/browser/al-runtime/browser-al-runtime-cleanup.ts';
import { toBrowserSessionALInboundRuntimeStoreId } from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import {
    configureBrowserALRuntimeStores,
    createBrowserALVolatileInboundRuntimeStores,
    createBrowserALVolatileOutboundStores,
    resolveBrowserSessionALInboundRuntimeStores,
    type BrowserALVolatileOutboundStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import type { BrowserALStorageAvailability } from '@shared-web/browser/al-runtime/browser-al-storage-availability.ts';
import { readApiBaseUrl } from '@shared-web/browser/api-client-config.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { createWebSocketTicket } from '@shared-web/browser/auth/websocket-ticket-http-api.ts';
import { BrowserInboundOrderingCountersSink } from '@shared-web/browser/connection/browser-inbound-ordering-counters-sink.ts';
import { BrowserOutboundCongestionEpisodesSink } from '@shared-web/browser/connection/browser-outbound-congestion-episodes-sink.ts';
import { BrowserOwnWsConnectionGeneration } from '@shared-web/browser/connection/browser-own-ws-connection-generation.ts';
import { readApiConfig } from '@shared-web/browser/connection/connection-http-api.ts';
import {
    createBrowserSessionVolatileBound,
    type BrowserSessionVolatileBound
} from '@shared-web/browser/connection/create-browser-session-volatile-bound.ts';
import { BrowserOutboundLinkEstimatesSink } from '@shared-web/browser/connection/link-estimate/browser-outbound-link-estimates-sink.ts';
import type { RallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import { createBrowserQueueBoxEngine } from '@shared-web/browser/queuebox/create-browser-queue-box-engine.ts';
import type { RallarBrowserMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { DEFAULT_REALTIME_DATA_CHANNEL_LANE } from '@shared-web/browser/rallar-realtime-facade.ts';
import { startBrowserRtcDeadLinkReporter } from '@shared-web/browser/rtc/dead-link/start-browser-rtc-dead-link-reporter.ts';
import * as rtcEngine from '@shared-web/browser/rtc/initialise-browser-rtc-runtime.ts';
import * as heartbeat from '@shared-web/browser/session/browser-session-heartbeat.ts';
import { initialiseBrowserCacheRepositories } from '@shared-web/browser/state-cache/initialise-browser-cache-repositories.ts';
import {
    acceptAuthoritativeGroupLeaseAdvance,
    acceptAuthoritativeGroupStateSnapshot
} from '@shared-web/browser/state-cache/state-cache-snapshot-adoption.ts';
import { initGroupStateResyncOnReopen } from '@shared-web/browser/state-read/group-state-resync-on-reopen.ts';
import { hydrateGroupTopologyOverlays } from '@shared-web/browser/state-read/hydrate-group-topology-overlays.ts';
import { readStateClientSnapshot, readStateGroupSnapshot } from '@shared-web/browser/state-read/point-read.ts';
import { refreshStateSnapshots, type StateSnapshots } from '@shared-web/browser/state-read/refresh-state-snapshots.ts';
import { RtcGroupSnapshotRefresh } from '@shared-web/browser/state-read/rtc-group-snapshot-refresh.ts';
import { listStateGroups } from '@shared-web/browser/state-read/state-snapshot-http-api.ts';
import {
    createBrowserWebSocketQueueBox,
    type CreateBrowserWebSocketQueueBox
} from '@shared-web/browser/websocket/create-browser-web-socket-queue-box.ts';
import {
    newALRoute,
    newALUntargetedMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import type { ALQosInputProvider } from '@shared/al-contracts/al-policy.ts';
import type { ALPublicationStageLimits } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { ALCheckpointPort } from '@shared/alm/checkpoint/al-checkpoint.ts';
import { createDefaultEdgeConfirmationJoin } from '@shared/alm/edge-delivery/edge-confirmation-join.ts';
import { EdgeCopyOutcomes } from '@shared/alm/edge-delivery/edge-copy-outcomes.ts';
import {
    EDGE_DELIVERY_DEFAULT_POLICY,
    type EdgeDeliveryPolicy
} from '@shared/alm/edge-delivery/edge-delivery-policy.ts';
import { EdgeDelivery } from '@shared/alm/edge-delivery/edge-delivery.ts';
import type {
    ALInboundRuntimeStores,
    ALVolatileInboundRuntimeStores
} from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import type { ALSessionAppHandOvers } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import {
    ALOrderedTrackRate,
    type ALOrderedTrackRateLimits
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import { ALRuntimeStorage } from '@shared/alm/storage/al-runtime-storage.ts';
import type { ALVolatileSessionLimits } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import type { ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';
import type {
    ApiConfig,
    ApiConfigResponse,
    AuthSession,
    ClientInfo,
    IceConfig,
    RttMeasurementInfo
} from '@shared/api/api-config.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { toStateScope } from '@shared/api/api-type-utils.ts';
import { readSession } from '@shared/api/auth.ts';
import { validateAuthoritativeGroupSnapshotList } from '@shared/api/authoritative-state-validation.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { isRallarServerWsGrantedTopic } from '@shared/api/ws-topic-policy/is-rallar-server-ws-granted-topic.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { Command, type CommandOptions } from '@shared/cache/Command.ts';
import type { RtcPublicationProofVerifierPort } from '@shared/multicast/publication/rtc-publication-proof-verifier-port.ts';
import type { RtcTopicSubscriptionReader } from '@shared/multicast/publication/rtc-topic-subscription-reader.ts';
import { RtcRouteNeeds } from '@shared/multicast/route-need/rtc-route-needs.ts';
import type { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import * as groupStateSnapshotsRepository from '@shared/repository/group-state-snapshots-repository.ts';
import * as overlaysRepository from '@shared/repository/overlays-repository.ts';
import { pairKey } from '@shared/repository/rtt-repository.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { resolveBootstrapDegree } from '@shared/rtc/bootstrap-peer-selection.ts';
import {
    DEFAULT_WEBRTC_OVERLAY_TRANSITION_GRACE_MS,
    WebRtcGroupPeerLedger
} from '@shared/services/group-dial/web-rtc-group-peer-ledger.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type { RtcDataChannelLaneConfig, WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import type { WebRtcRxStreamerService } from '@shared/services/web-rtc-rx-streamer-service.ts';
import type { WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS } from '@shared/services/ws-queue-box-client-service.ts';
import type { PublicationCrypto } from '@shared/signature/publication-crypto.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import { JsonWebSocketClient, type WebSocketConnectOptions } from '@shared/websocket/json-web-socket-client.ts';
import { toApiWsUrl } from '@shared/websocket/to-api-ws-url.ts';

import type { RallarGroupPresencePolicy } from '../session/group-presence-policy.ts';
import {
    browserStateCacheLifecycle,
    type StateCacheScopeOptions
} from '../state-cache/browser-state-cache-lifecycle.ts';
import type { BrowserDeliverySettlements } from './browser-delivery-settlements.ts';
import {
    closeBrowserTransportResources,
    reportBrowserConnectionCleanupFailure
} from './close-browser-transport-resources.ts';
import { createBrowserRtcPeerAdmission } from './create-browser-rtc-peer-admission.ts';
import {
    readBrowserServerCreationEpochMs,
    readBrowserServerExpiryEpochMs,
    type BrowserServerClockSession
} from './server-clock/browser-server-clock-session.ts';
import type { BrowserServerClock } from './server-clock/browser-server-clock.ts';
import { startDefaultBrowserServerClockSession } from './server-clock/start-default-browser-server-clock-session.ts';
import { toBrowserHeartbeatOptions } from './to-browser-heartbeat-options.ts';

export interface MiddlewareInitOptions {
    readonly groupPresence?: RallarGroupPresencePolicy;
    readonly rtcCaptureConfiguration: RtcSignalingDiagnostics.CaptureConfiguration;
    readonly qosProvider: ALQosInputProvider;
    readonly readVolatileSessionLimits: () => ALVolatileSessionLimits;
    /** Read once per connect, as the volatile limits are. */
    readonly readPublicationStageLimits: () => ALPublicationStageLimits;
    /** Read once per connect, as the volatile limits are; the connect's one ordered-track ledger charges against it. */
    readonly readOrderedTrackRateLimits: () => ALOrderedTrackRateLimits;
    readonly deliverySettlements: BrowserDeliverySettlements.Carriers;
    readonly diagnosticsPorts: RallarDiagnosticsPorts;
    /** Where both carriers' inbound runtimes hand a message they can no longer order. */
    readonly onResyncRequired: (resync: ALInboundResyncRequired) => void;
    readonly onOrderingSkip: (skip: ALInboundOrderingSkip) => void;
    /** The tab's record of what it handed its consumers, kept apart per session. */
    readonly appHandOvers: BrowserMessageHandOvers;
    /** The key pair of the session this connect connects, read for it by the session controller; awaited once. */
    readonly publicationCrypto: Promise<PublicationCrypto>;
    /** Built once per page over its WebCrypto; each connect's RTC overlay verifies granted frames with it. */
    readonly publicationVerifier: RtcPublicationProofVerifierPort;
    /** The tab's held subscription tokens, which a granted RTC frame's local delivery reads. */
    readonly topicSubscriptions: RtcTopicSubscriptionReader;
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
    readonly dataChannelLanes?: readonly RtcDataChannelLaneConfig[];
    readonly maxPeerConnections?: number;
    /** Set, a receipted room send over RTC is delivered by its two ends, by these times; absent, by the relays' receipts. */
    readonly edgeDelivery?: EdgeDeliveryPolicy;
    readonly rttReportingDegreeLimit?: number;
    readonly bootstrapDegree?: number;
    readonly scope?: StateScope;
    readonly onAuthInvalid?: (error: Error) => void | Promise<void>;
}

/** One connect's options: the caller's, and the connect's claim on its session's durable work. */
export interface BrowserConnectOptions extends MiddlewareInitOptions {
    readonly durableWorkOwnership: ALDurableWorkOwnership;
    /** Hears the server build each of the connect's adopted clock observations states. */
    readonly serverBuildSink: BrowserServerClock.ServerBuildSink;
    /** The ICE expiry is server-issued, so the connect judges it with its calibrated server time. */
    readIceCandidates(signal: AbortSignal | undefined, serverNowEpochMs: () => number): Promise<IceConfig>;
}

/** One connect's middleware, and the checkpoints of its two carriers, which the connect's page lifecycle flushes. */
export interface BrowserConnectedMiddleware {
    readonly serverClock: BrowserServerClockSession.Port;
    readonly rtcCaptureReceipt: RtcSignalingDiagnostics.CaptureReceipt;
    readonly middleware: RallarBrowserMiddleware;
    readonly checkpoints: readonly ALCheckpointPort[];
}

export const BROWSER_RTT_HEARTBEAT_TTL_MS = 15_000;

export type BrowserWebSocketCarrier = Pick<
    CreateBrowserWebSocketQueueBox.Input,
    'qboxEngine' | 'socket' | 'ownWsConnectionGeneration' | 'serverPeerId'
>;

export type BrowserRtcOverlayCarrier = Pick<
    rtcEngine.InitialiseRtcOverlayMulticastManagerInput,
    | 'webRtcConnectionService'
    | 'qboxEngine'
    | 'replacedLayoutOverlapMs'
    | 'outboundSettlements'
    | 'outboundDiagnostics'
    | 'confirmationJoin'
>;

export interface BrowserMiddlewareCreation {
    readonly createMessage: typeof newALUntargetedMessage;
    newConnectionRequestId(): string;
}

/** The heartbeat registration needs only the active session and live WS sender. */
export interface BrowserRttEgressInput {
    readonly webSocketTransport: Pick<BrowserWebSocketTransport, 'webSocketQueueBox'>;
    readonly clientData: Pick<ClientInfo, 'sessionId'>;
    readonly creation: Pick<BrowserMiddlewareCreation, 'createMessage'>;
}

export interface InitialiseBrowserTransportInput {
    readonly nowEpochMs: () => number;
    readonly readServerExpiryEpochMs: rtcEngine.InitialiseRtcConnectionServiceInput['readServerExpiryEpochMs'];
    readonly rttCreationNowEpochMs: () => number;
    readonly workNowEpochMs: () => number;
    /** The page's monotonic clock, which the connect's link estimates time receipts on. */
    readonly nowMonotonicMs: () => number;
    readonly connectionId: RtcSignalingDiagnostics.Readout<string>;
    readonly creation: BrowserMiddlewareCreation;
    readonly session: AuthSession;
    readonly clientData: ClientInfo;
    /** The tab's record of what it handed, as this connect's session notes and reads it. */
    readonly appHandOvers: ALSessionAppHandOvers;
    readonly inboundStores: ALInboundRuntimeStores;
    readonly inboundVolatileStores: ALVolatileInboundRuntimeStores;
    readonly volatileBound: BrowserSessionVolatileBound;
    /** Built once per connect over one memory backend; the WS client and the RTC overlay each take their own pair. */
    readonly outboundVolatileStores: BrowserALVolatileOutboundStores;
    /**
     * Built once per connect; both carriers' outbounds charge it, so `rtc-with-ws-fallback` cannot split a track
     * between two buckets (R1). Its own dependency, not the volatile pairs': an ordered room send runs on the durable lane.
     */
    readonly orderedTrackRate: ALOrderedTrackRate;
    /** Built once per connect over the session's port; both carriers' runtimes report through it. */
    readonly inboundOrderingCounters: BrowserInboundOrderingCountersSink;
    readonly congestionEpisodes: BrowserOutboundCongestionEpisodesSink;
    /**
     * Built once per connect in front of `congestionEpisodes`: both carriers' runtimes state their diagnostics and
     * settlements to its ports, which hand each on to the episodes' and so to the connect's own sinks.
     */
    readonly linkEstimates: BrowserOutboundLinkEstimatesSink;
    readonly publicationStageLimits: ALPublicationStageLimits;
    readonly wsTopicPolicy: RallarServerWsTopicPolicy;
    /** Built once per connect, under its claim; the WS client and the RTC overlay each take their own. */
    readonly checkpointStores: BrowserALCheckpointStores;
    /** The session's one key, which each group heartbeat registers and the RTC overlay signs with. */
    readonly publicationCrypto: PublicationCrypto;
    readonly publicationVerifier: RtcPublicationProofVerifierPort;
    readonly options: BrowserConnectOptions;
}

/**
 * Dependencies acquired before transport construction: calibrated time, the session key, the page verifier and the
 * advertised topic policy.
 */
export type BrowserTransportDependencies = Pick<
    InitialiseBrowserTransportInput,
    | 'publicationCrypto'
    | 'publicationVerifier'
    | 'nowEpochMs'
    | 'readServerExpiryEpochMs'
    | 'workNowEpochMs'
    | 'nowMonotonicMs'
    | 'rttCreationNowEpochMs'
    | 'wsTopicPolicy'
>;

interface BrowserWebSocketTransport {
    readonly qboxEngine: InboxOutboxEngine;
    readonly webSocketQueueBox: WsQueueBoxClientService;
    readonly ownWsConnectionGeneration: BrowserOwnWsConnectionGeneration;
}

interface BrowserRtcTransport {
    readonly rtcCaptureReceipt: RtcSignalingDiagnostics.CaptureReceipt;
    readonly webRtcConnectionService: WebRtcConnectionService;
    readonly rtcRxStreamer: WebRtcRxStreamerService;
    readonly webRtcGroupManager: WebRtcGroupManager;
    readonly webRtcOverlayMulticastManager: WebRtcOverlayMulticastManager;
}

interface BrowserSessionPresence {
    readonly heartbeat: RallarBrowserMiddleware['heartbeat'];
    readonly ownWsConnectionGeneration: BrowserOwnWsConnectionGeneration;
}

interface BrowserTransports {
    readonly webSocketTransport: BrowserWebSocketTransport;
    readonly rtcTransport: BrowserRtcTransport;
}

/** The connection service with the group peer ledger its admission reads, which the group manager is built over. */
interface BrowserRtcConnection extends rtcEngine.BrowserRtcConnectionInitialization {
    readonly groupPeerLedger: WebRtcGroupPeerLedger;
}

/** Only successfully acquired RTC owners enter startup rollback; construction fills this journal. */
interface BrowserRtcAcquisitions {
    readonly webRtcConnectionService: WebRtcConnectionService;
    webRtcOverlayMulticastManager?: WebRtcOverlayMulticastManager;
    rtcRxStreamer?: WebRtcRxStreamerService;
    webRtcGroupManager?: WebRtcGroupManager;
}

interface InitialiseBrowserRtcTransportInput extends InitialiseBrowserTransportInput {
    readonly rtcSignalingTopicId: string;
    readonly webSocketTransport: BrowserWebSocketTransport;
    readonly replacedLayoutOverlapMs: number;
    /** The peer that the server names itself by when it tells its time. */
    readonly clockPeerId: string;
}

interface InitialiseBrowserStateTransportInput extends InitialiseBrowserTransportInput {
    readonly webSocketQueueBox: WsQueueBoxClientService;
    readonly webRtcGroupManager: WebRtcGroupManager;
    readonly bootstrapDegree: number;
}

interface BrowserRtcGroupSnapshotRequest {
    readonly roomRef: GroupRef;
    readonly minSnapshotVersion: number;
    readonly signal: AbortSignal;
}

export function createBrowserRttHeartbeatMessage(
    sessionId: string,
    rtt: RttMeasurementInfo,
    createMessage: typeof newALUntargetedMessage
): ALMessage {
    return createMessage<RttMeasurementInfo>(
        {
            createdAtEpochMs: rtt.createdAtEpochMs,
            senderId: sessionId,
            route: newALRoute(
                AppTopics.rtt,
                pairKey(rtt.sessionIdFrom, rtt.sessionIdTo),
                `${rtt.version}`
            ),
            typeId: AppTopics.rtt,
            resource: rtt,
            options: {
                ttlMs: BROWSER_RTT_HEARTBEAT_TTL_MS
            }
        }
    );
}

export async function initialiseMiddleware(
    session: AuthSession,
    rtcSignalingTopicId: string,
    options: BrowserConnectOptions
): Promise<BrowserConnectedMiddleware> {
    const apiBaseUrl = readApiBaseUrl();
    const publicationCrypto = await options.publicationCrypto;
    const apiConfig = await runMiddlewareCommand((signal) => readApiConfig({ signal }, apiBaseUrl), options);
    let transports: BrowserTransports | undefined;
    const serverClock = await startDefaultBrowserServerClockSession({
        baseUrl: apiBaseUrl,
        serverPeerId: toClockPeerId(apiConfig),
        readSocket: () => transports?.webSocketTransport.webSocketQueueBox.socket.ws,
        dropSilentSocket: () => transports?.webSocketTransport.webSocketQueueBox.socket.dropSilentSocket(),
        signal: options.signal,
        renewalDiagnostics: options.diagnosticsPorts.serverClockDiagnostics,
        serverBuildSink: options.serverBuildSink
    });
    const runtimeStorage = new ALRuntimeStorage();
    let presence: BrowserSessionPresence | undefined;
    try {
        const storageAvailability = initialiseBrowserRuntimeStores(
            session.sessionId,
            options.scope ?? defaultStateScope(),
            { diagnosticsPorts: options.diagnosticsPorts, runtimeStorage, serverClock }
        );
        const transportInput = createBrowserTransportInput(session, { ...options, signal: serverClock.signal }, {
            nowEpochMs: () => readBrowserServerExpiryEpochMs(serverClock),
            readServerExpiryEpochMs: () => serverClock.readWindow().right?.latestEpochMs,
            rttCreationNowEpochMs: () => readBrowserServerCreationEpochMs(serverClock),
            workNowEpochMs: () => serverClock.readWorkEpochMs(),
            nowMonotonicMs: () => globalThis.performance.now(),
            publicationCrypto,
            publicationVerifier: options.publicationVerifier,
            wsTopicPolicy: apiConfig.wsTopicPolicy
        });
        transports = await initialiseBrowserTransports(transportInput, rtcSignalingTopicId, apiConfig);
        presence = await initialiseBrowserSessionPresence(transportInput, transports);
        serverClock.signal.throwIfAborted();
        return {
            serverClock,
            rtcCaptureReceipt: transports.rtcTransport.rtcCaptureReceipt,
            middleware: toBrowserMiddleware(transportInput, {
                ...transports.webSocketTransport,
                ...transports.rtcTransport,
                ...presence,
                runtimeStorage,
                storageAvailability
            }),
            checkpoints: [
                transportInput.checkpointStores.wsClient.checkpoint,
                transportInput.checkpointStores.rtcOverlay.checkpoint
            ]
        };
    }
    catch (caught) {
        await closeBrowserTransportResources({
            ...transports?.webSocketTransport,
            ...transports?.rtcTransport,
            heartbeat: presence?.heartbeat
        })
            .catch((failure) => reportBrowserConnectionCleanupFailure(toError(failure)));
        // Startup still owns this unpublished clock. Queue work can read it while the transports drain.
        await closeBrowserTransportResources({ serverClock, runtimeStorage })
            .catch((failure) => reportBrowserConnectionCleanupFailure(toError(failure)));
        throw caught;
    }
}

function toClockPeerId(apiConfig: ApiConfigResponse): string {
    return apiConfig.clockPeerId ?? apiConfig.serverPeerId;
}

async function initialiseBrowserTransports(
    transportInput: InitialiseBrowserTransportInput,
    rtcSignalingTopicId: string,
    apiConfig: ApiConfigResponse
): Promise<BrowserTransports> {
    const webSocketTransport = await initialiseBrowserWebSocketTransport(transportInput, apiConfig);
    try {
        const rtcTransport = await initialiseBrowserRtcTransport({
            ...transportInput,
            rtcSignalingTopicId,
            webSocketTransport,
            replacedLayoutOverlapMs: apiConfig.rtcReplacedLayoutOverlapMs,
            clockPeerId: toClockPeerId(apiConfig)
        });
        return { webSocketTransport, rtcTransport };
    }
    catch (caught) {
        await closeBrowserTransportResources(webSocketTransport)
            .catch((failure) => reportBrowserConnectionCleanupFailure(toError(failure)));
        throw caught;
    }
}

export function createBrowserTransportInput(
    session: AuthSession,
    options: BrowserConnectOptions,
    dependencies: BrowserTransportDependencies
): InitialiseBrowserTransportInput {
    const clientData: ClientInfo = {
        clientId: session.clientId,
        sessionId: session.sessionId,
        isOnline: true
    };
    const volatileBound = createBrowserSessionVolatileBound({
        readVolatileSessionLimits: options.readVolatileSessionLimits,
        qosProvider: options.qosProvider,
        nowMs: dependencies.nowEpochMs
    });
    const congestionEpisodes = new BrowserOutboundCongestionEpisodesSink({
        diagnostics: options.diagnosticsPorts.outboundDiagnostics,
        settlements: options.deliverySettlements
    });
    return {
        connectionId: readBrowserConnectionIdentity(),
        session,
        clientData,
        appHandOvers: options.appHandOvers.toSessionHandOvers(session.sessionId),
        inboundStores: resolveBrowserSessionALInboundRuntimeStores(clientData.sessionId),
        inboundVolatileStores: createBrowserALVolatileInboundRuntimeStores(
            toBrowserSessionALInboundRuntimeStoreId(clientData.sessionId),
            volatileBound.budget,
            {
                storage: options.diagnosticsPorts.storage,
                nowMs: dependencies.nowEpochMs,
                workNowMs: dependencies.workNowEpochMs
            }
        ),
        volatileBound,
        outboundVolatileStores: createBrowserALVolatileOutboundStores(clientData.sessionId, volatileBound.budget, {
            nowMs: dependencies.nowEpochMs,
            workNowMs: dependencies.workNowEpochMs
        }),
        orderedTrackRate: new ALOrderedTrackRate(options.readOrderedTrackRateLimits()),
        inboundOrderingCounters: new BrowserInboundOrderingCountersSink(options.diagnosticsPorts.inboundDiagnostics),
        congestionEpisodes,
        linkEstimates: new BrowserOutboundLinkEstimatesSink({
            diagnostics: congestionEpisodes.diagnostics,
            settlements: congestionEpisodes.settlements,
            nowMonotonicMs: dependencies.nowMonotonicMs
        }),
        publicationStageLimits: options.readPublicationStageLimits(),
        checkpointStores: resolveBrowserALCheckpointStores(clientData.sessionId, options.durableWorkOwnership),
        ...dependencies,
        options,
        creation: {
            createMessage: newALUntargetedMessage,
            newConnectionRequestId: crypto.randomUUID.bind(crypto)
        }
    };
}

export function registerBrowserRttEgress(
    input: BrowserRttEgressInput,
    rtcRxStreamer: Pick<WebRtcRxStreamerService, 'onRttMeasurementDo'>
): void {
    rtcRxStreamer.onRttMeasurementDo(AppTopics.rtt, {
        onHeartbeat: (rtt: RttMeasurementInfo): Promise<void> => {
            input.webSocketTransport.webSocketQueueBox.sendLive(
                createBrowserRttHeartbeatMessage(input.clientData.sessionId, rtt, input.creation.createMessage)
            );
            return Promise.resolve();
        }
    });
}

function createBrowserOwnWsConnectionGeneration(
    session: AuthSession,
    socketScope: StateScope,
    socket: JsonWebSocketClient
): BrowserOwnWsConnectionGeneration {
    return new BrowserOwnWsConnectionGeneration({
        socket,
        sessionId: session.sessionId,
        readOwnClientSnapshot: async (signal) =>
            (await readStateClientSnapshot(session.clientId, socketScope, { signal, authSession: session })).snapshot
    });
}

async function initialiseBrowserSessionPresence(
    input: InitialiseBrowserTransportInput,
    transports: BrowserTransports
): Promise<BrowserSessionPresence> {
    const { webSocketTransport, rtcTransport } = transports;
    await initialiseBrowserStateTransport({
        ...input,
        webSocketQueueBox: webSocketTransport.webSocketQueueBox,
        webRtcGroupManager: rtcTransport.webRtcGroupManager,
        bootstrapDegree: resolveBootstrapDegree(input.options)
    });
    const { ownWsConnectionGeneration } = webSocketTransport;
    const heartbeatHandle = await heartbeat.initHeartbeat(
        input.clientData,
        toBrowserHeartbeatOptions(input, ownWsConnectionGeneration)
    );
    return { heartbeat: heartbeatHandle, ownWsConnectionGeneration };
}

/** The facade reads the one ledger the connect's carriers count against, never one of its own. */
export function toBrowserMiddleware(
    input: InitialiseBrowserTransportInput,
    carriers: Omit<
        RallarBrowserMiddleware,
        | 'volatileBudget'
        | 'orderingCounters'
        | 'congestionEpisodes'
        | 'linkEstimates'
        | 'publicationStageLimits'
        | 'orderedTrackRate'
        | 'wsTopicPolicy'
        | 'outboundDiagnostics'
        | 'groupStateDiagnostics'
    >
): RallarBrowserMiddleware {
    return {
        ...carriers,
        volatileBudget: input.volatileBound.budget,
        orderingCounters: input.inboundOrderingCounters,
        congestionEpisodes: input.congestionEpisodes,
        linkEstimates: input.linkEstimates,
        publicationStageLimits: input.publicationStageLimits,
        orderedTrackRate: input.orderedTrackRate,
        wsTopicPolicy: input.wsTopicPolicy,
        outboundDiagnostics: input.linkEstimates.diagnostics,
        groupStateDiagnostics: input.options.diagnosticsPorts.groupStateDiagnostics
    };
}

export function toBrowserWebSocketQueueBoxInput(
    input: InitialiseBrowserTransportInput,
    carrier: BrowserWebSocketCarrier
): CreateBrowserWebSocketQueueBox.Input {
    return {
        ...carrier,
        nowEpochMs: input.nowEpochMs,
        workNowEpochMs: input.workNowEpochMs,
        qosProvider: input.volatileBound.qosProvider,
        outboundVolatileStores: input.outboundVolatileStores.wsClient,
        orderedTrackRate: input.orderedTrackRate,
        checkpointStores: input.checkpointStores.wsClient,
        submissionReadinessFaultPort: input.options.diagnosticsPorts.submissionReadinessFaultPort,
        clientData: input.clientData,
        inboundStores: input.inboundStores,
        inboundVolatileStores: input.inboundVolatileStores,
        durableWorkOwnership: input.options.durableWorkOwnership,
        signal: input.options.signal,
        connectTimeoutMs: input.options.timeoutMs ??
            DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS.connectTimeoutMsecs,
        newConnectionRequestId: input.creation.newConnectionRequestId,
        outboundDiagnostics: input.linkEstimates.diagnostics,
        outboundSettlements: input.linkEstimates.settlements.ws,
        inboundDiagnostics: input.inboundOrderingCounters.sink,
        onResyncRequired: input.options.onResyncRequired,
        onOrderingSkip: input.options.onOrderingSkip,
        appHandOvers: input.appHandOvers
    };
}

export function toRtcOverlayMulticastManagerInput(
    input: InitialiseBrowserTransportInput,
    carrier: BrowserRtcOverlayCarrier
): rtcEngine.InitialiseRtcOverlayMulticastManagerInput {
    return {
        ...carrier,
        nowEpochMs: input.nowEpochMs,
        workNowEpochMs: input.workNowEpochMs,
        qosProvider: input.volatileBound.qosProvider,
        volatileStores: input.outboundVolatileStores.rtcOverlay,
        orderedTrackRate: input.orderedTrackRate,
        checkpointStores: input.checkpointStores.rtcOverlay,
        durableWorkOwnership: input.options.durableWorkOwnership,
        // Every browser composition registers the delivery lifecycle, whose `resumed-fallback-sends` participant
        // watches the connect's resumed sends and so lets the durable and checkpoint lanes claim (P4).
        holdsResumedFallbacks: true,
        faultPort: input.options.diagnosticsPorts.transportFaultPort,
        // A topic's name or the advertised policy makes it granted, whether or not the frame names a room.
        grantedTopics: {
            isGrantedTopic: (_, topicId) => isRallarServerWsGrantedTopic(input.wsTopicPolicy.topics, topicId)
        },
        publicationCrypto: input.publicationCrypto,
        publicationVerifier: input.publicationVerifier,
        topicSubscriptions: input.options.topicSubscriptions,
        selfPrincipalId: input.clientData.clientId
    };
}

function assertRtcGroupSnapshotRefreshIsCurrent(
    input: InitialiseBrowserRtcTransportInput,
    signal: AbortSignal
): void {
    signal.throwIfAborted();
    if (readSession()?.sessionId !== input.clientData.sessionId) {
        throw new Error('RTC group-snapshot refresh belongs to an inactive browser session.');
    }
}

function toCommandOptions<T>(
    options: MiddlewareInitOptions
): CommandOptions<T> {
    return {
        signal: options.signal,
        timeoutMs: options.timeoutMs
    };
}

interface BrowserRuntimeStorageInput {
    readonly serverClock: BrowserServerClockSession.Port;
    readonly diagnosticsPorts: RallarDiagnosticsPorts;
    readonly runtimeStorage: ALRuntimeStorage;
}

function initialiseBrowserRuntimeStores(
    sessionId: string,
    scope: StateScope,
    storage: BrowserRuntimeStorageInput
): BrowserALStorageAvailability {
    const { diagnosticsPorts, runtimeStorage, serverClock } = storage;
    // The earliest server time it can be, so that an overlap never opens in the future of the clock that judges it. A
    // layout can still arrive after the clock ended; the frozen work clock dates it, and no transport reads it then.
    initialiseBrowserCacheRepositories(() =>
        serverClock.readWindow().right?.earliestEpochMs ?? serverClock.readWorkEpochMs()
    );
    const storageAvailability = configureBrowserALRuntimeStores(sessionId, {
        scope,
        diagnosticsPorts,
        runtimeStorage,
        nowMs: () => readBrowserServerExpiryEpochMs(serverClock),
        workNowMs: () => serverClock.readWorkEpochMs()
    });
    initBrowserALRuntimeExpiryEviction({
        currentScope: scope,
        storage: diagnosticsPorts.storage,
        signal: serverClock.signal,
        nowMs: () => readBrowserServerCreationEpochMs(serverClock)
    }).catch((error) => {
        if (!serverClock.signal.aborted) {
            reportBrowserConnectionCleanupFailure(toError(error));
        }
    });
    return storageAvailability;
}

async function initialiseBrowserWebSocketTransport(
    input: InitialiseBrowserTransportInput,
    apiConfig: ApiConfigResponse
): Promise<BrowserWebSocketTransport> {
    const socket = createBrowserWebSocketClient(input, apiConfig);
    const ownWsConnectionGeneration = createBrowserOwnWsConnectionGeneration(
        input.session,
        input.options.scope ?? defaultStateScope(),
        socket
    );
    const qboxEngine = createBrowserQueueBoxEngine(input.workNowEpochMs);
    let webSocketQueueBox: WsQueueBoxClientService;
    try {
        webSocketQueueBox = await createBrowserWebSocketQueueBox(
            toBrowserWebSocketQueueBoxInput(input, {
                qboxEngine,
                socket,
                ownWsConnectionGeneration,
                serverPeerId: apiConfig.serverPeerId
            })
        ).catch((caught) => {
            const error = toError(caught);
            try {
                console.error('Failed to connect WebSocket client:', error);
            }
            catch { /* Preserve the actual connection failure if its reporting sink fails. */ }
            throw error;
        });
    }
    catch (caught) {
        await qboxEngine.stop().catch((failure) => reportBrowserConnectionCleanupFailure(toError(failure)));
        throw caught;
    }
    return { qboxEngine, webSocketQueueBox, ownWsConnectionGeneration };
}

function createBrowserWebSocketClient(
    input: InitialiseBrowserTransportInput,
    apiConfig: ApiConfig
): JsonWebSocketClient {
    return new JsonWebSocketClient(
        async (options) => await readBrowserWebSocketUrl(input, apiConfig, options),
        input.options.diagnosticsPorts.transportFaultPort
    );
}

async function readBrowserWebSocketUrl(
    input: InitialiseBrowserTransportInput,
    apiConfig: ApiConfig,
    connectOptions: WebSocketConnectOptions
): Promise<string> {
    if (!connectOptions.requestId) {
        throw new Error('WebSocket connection request identity is missing.');
    }
    const wsTicket = await createWebSocketTicket({
        requestId: connectOptions.requestId,
        signal: connectOptions.signal
    });
    if (wsTicket.sessionId !== input.session.sessionId) {
        throw new Error('WebSocket ticket does not match the current session.');
    }
    return toApiWsUrl({
        wsBaseUrl: apiConfig.wsBaseUrl,
        createWsPath: apiConfig.endpoints.createWs,
        sessionId: input.session.sessionId,
        ticket: wsTicket.ticket,
        scope: input.options.scope
    });
}

async function initialiseBrowserRtcTransport(
    input: InitialiseBrowserRtcTransportInput
): Promise<BrowserRtcTransport> {
    const iceCandidates: IceConfig = await runMiddlewareCommand(
        (signal) => input.options.readIceCandidates(signal, input.nowEpochMs),
        input.options
    );
    const connection = await initialiseBrowserRtcConnection(input, iceCandidates);
    const { webRtcConnectionService, rtcCaptureReceipt } = connection;
    const acquired: BrowserRtcAcquisitions = { webRtcConnectionService };
    try {
        const confirmationJoin = createDefaultEdgeConfirmationJoin(input.options.edgeDelivery, input.workNowEpochMs);
        const edgeOutcomes = new EdgeCopyOutcomes(input.linkEstimates.settlements.rtc);
        const webRtcOverlayMulticastManager = rtcEngine.initialiseRtcOverlayMulticastManager(
            toRtcOverlayMulticastManagerInput(input, {
                webRtcConnectionService,
                qboxEngine: input.webSocketTransport.qboxEngine,
                replacedLayoutOverlapMs: input.replacedLayoutOverlapMs,
                outboundSettlements: (settlement) => edgeOutcomes.accept(settlement),
                outboundDiagnostics: (event) =>
                    input.linkEstimates.diagnostics(edgeOutcomes.toMessageDiagnostic(event)),
                confirmationJoin
            })
        );
        acquired.webRtcOverlayMulticastManager = webRtcOverlayMulticastManager;
        const edgeDelivery = createBrowserEdgeDelivery(input, {
            carrier: webRtcOverlayMulticastManager,
            confirmationJoin,
            outcomes: edgeOutcomes
        });
        const rtcRxStreamer = initialiseBrowserRtcRxStreamer(input, webRtcOverlayMulticastManager, edgeDelivery);
        acquired.rtcRxStreamer = rtcRxStreamer;
        registerBrowserRttEgress(input, rtcRxStreamer);
        registerBrowserRtcPeerStreaming(webRtcConnectionService, rtcRxStreamer);
        const webRtcGroupManager = initBrowserRtcGroupManager(
            input,
            connection,
            rtcRxStreamer
        );
        acquired.webRtcGroupManager = webRtcGroupManager;
        return {
            rtcCaptureReceipt,
            webRtcConnectionService,
            rtcRxStreamer,
            webRtcGroupManager,
            webRtcOverlayMulticastManager
        };
    }
    catch (caught) {
        await closeBrowserTransportResources(acquired)
            .catch((failure) => reportBrowserConnectionCleanupFailure(toError(failure)));
        throw caught;
    }
}

function initialiseBrowserRtcRxStreamer(
    input: InitialiseBrowserRtcTransportInput,
    webRtcOverlayMulticastManager: WebRtcOverlayMulticastManager,
    edgeDelivery: EdgeDelivery
): WebRtcRxStreamerService {
    return rtcEngine.initialiseRtcRxStreamer({
        webRtcOverlayMulticastManager,
        nowEpochMs: input.nowEpochMs,
        rttCreationNowEpochMs: input.rttCreationNowEpochMs,
        workNowEpochMs: input.workNowEpochMs,
        publicationCrypto: input.publicationCrypto,
        qboxEngine: input.webSocketTransport.qboxEngine,
        clientData: input.clientData,
        inboundStores: input.inboundStores,
        inboundVolatileStores: input.inboundVolatileStores,
        durableWorkOwnership: input.options.durableWorkOwnership,
        roomAuthorityRefresh: createBrowserRtcGroupSnapshotRefresh(input),
        inboundDiagnostics: input.inboundOrderingCounters.sink,
        onDataAdmission: (message, admission) =>
            input.webSocketTransport.webSocketQueueBox.recordDataAdmission(message, admission),
        onResyncRequired: input.options.onResyncRequired,
        onOrderingSkip: input.options.onOrderingSkip,
        appHandOvers: input.appHandOvers,
        edgeDelivery
    });
}

/** Every page reads the frames of edge delivery, so a room may hold pages with the setting and without it. */
function createBrowserEdgeDelivery(
    input: InitialiseBrowserRtcTransportInput,
    way: Pick<EdgeDelivery.Dependencies, 'carrier' | 'confirmationJoin' | 'outcomes'>
): EdgeDelivery {
    return new EdgeDelivery({
        selfSessionId: input.clientData.sessionId,
        sends: input.options.edgeDelivery !== undefined,
        policy: input.options.edgeDelivery ?? EDGE_DELIVERY_DEFAULT_POLICY,
        ...way,
        settlements: (settlement) => way.outcomes.accept(settlement),
        savedSends: input.checkpointStores.rtcOverlay.edgeSavedSends,
        diagnostics: input.linkEstimates.diagnostics,
        queueEngine: input.webSocketTransport.qboxEngine,
        nowMs: input.workNowEpochMs,
        random: Math.random,
        // Eight random characters tell the streams of one page apart, also from those before a reload.
        newStreamId: () => crypto.randomUUID().slice(0, 8)
    });
}

function createBrowserRtcGroupSnapshotRefresh(
    input: InitialiseBrowserRtcTransportInput
): RtcGroupSnapshotRefresh {
    return new RtcGroupSnapshotRefresh({
        refreshGroupSnapshot: async (roomRef, minSnapshotVersion, signal) =>
            await refreshBrowserRtcGroupSnapshot(input, { roomRef, minSnapshotVersion, signal }),
        timers: { ...createDefaultTimers(), nowMs: input.workNowEpochMs },
        selfPrincipalId: input.clientData.clientId,
        selfSessionId: input.clientData.sessionId
    });
}

async function refreshBrowserRtcGroupSnapshot(
    input: InitialiseBrowserRtcTransportInput,
    request: BrowserRtcGroupSnapshotRequest
): Promise<void> {
    const { roomRef, minSnapshotVersion, signal } = request;
    assertRtcGroupSnapshotRefreshIsCurrent(input, signal);
    const scope = toStateScope(roomRef);
    const observed = groupStateSnapshotsRepository.findGroupStateSnapshotByRef(roomRef);
    const { snapshot } = await new Command(
        async (commandSignal) =>
            await readStateGroupSnapshot(
                roomRef.groupId,
                scope,
                {
                    authSession: input.session,
                    signal: commandSignal,
                    minCausalRevision: {
                        groupRevision: minSnapshotVersion,
                        presenceRevision: 0
                    }
                }
            ),
        { signal, timeoutMs: input.options.timeoutMs }
    ).run();
    assertRtcGroupSnapshotRefreshIsCurrent(input, signal);
    await acceptAuthoritativeGroupStateSnapshot(
        snapshot,
        scope,
        {
            assertCanMutate: () => assertRtcGroupSnapshotRefreshIsCurrent(input, signal),
            rereadGroupSnapshots: async (refreshScope) => await rereadBrowserRtcGroups(input, refreshScope, signal)
        }
    );
    assertRtcGroupSnapshotRefreshIsCurrent(input, signal);
    if (observed) {
        acceptAuthoritativeGroupLeaseAdvance({
            expected: observed,
            acquired: snapshot,
            scope,
            assertCanMutate: () => assertRtcGroupSnapshotRefreshIsCurrent(input, signal)
        });
    }
    await groupStateSnapshotsRepository.waitForGroupStateSnapshotChangesIdle();
    assertRtcGroupSnapshotRefreshIsCurrent(input, signal);
    input.webSocketTransport.qboxEngine.wake();
}

async function rereadBrowserRtcGroups(
    input: InitialiseBrowserRtcTransportInput,
    refreshScope: StateScope,
    signal: AbortSignal
): Promise<readonly GroupSnapshot[]> {
    const groups = await new Command(
        async (commandSignal) =>
            await listStateGroups(
                refreshScope,
                {
                    authSession: input.session,
                    signal: commandSignal
                }
            ),
        { signal, timeoutMs: input.options.timeoutMs }
    ).run();
    assertRtcGroupSnapshotRefreshIsCurrent(input, signal);
    validateAuthoritativeGroupSnapshotList(groups, refreshScope);
    return groups;
}

async function initialiseBrowserRtcConnection(
    input: InitialiseBrowserRtcTransportInput,
    iceCandidates: IceConfig
): Promise<BrowserRtcConnection> {
    const groupPeerLedger = createBrowserGroupPeerLedger(input);
    const initialization = await rtcEngine.initialiseRtcConnectionService({
        creationEpochMs: input.rttCreationNowEpochMs,
        readServerExpiryEpochMs: input.readServerExpiryEpochMs,
        rtcCaptureConfiguration: input.options.rtcCaptureConfiguration,
        connectionId: input.connectionId,
        webSocketQueueBox: input.webSocketTransport.webSocketQueueBox,
        clientData: input.clientData,
        iceCandidates,
        dataChannelName: 'rtc-data-channel',
        rtcSignalingTopicId: input.rtcSignalingTopicId,
        dataChannelLanes: input.options.dataChannelLanes ??
            [DEFAULT_REALTIME_DATA_CHANNEL_LANE],
        maxPeerConnections: input.options.maxPeerConnections,
        faultPort: input.options.diagnosticsPorts.transportFaultPort,
        signalingDiagnostics: input.options.diagnosticsPorts.signalingDiagnostics,
        peerAdmission: createBrowserRtcPeerAdmission(groupPeerLedger),
        resolveSignalRoom: (peerId) => groupPeerLedger.resolveSignalRoomOfPeer(peerId)
    });
    return { ...initialization, groupPeerLedger };
}

function createBrowserGroupPeerLedger(input: InitialiseBrowserRtcTransportInput): WebRtcGroupPeerLedger {
    return new WebRtcGroupPeerLedger({
        localSessionId: input.clientData.sessionId,
        connectionScope: input.options.scope ?? defaultStateScope(),
        repositories: {
            groupCache: groupStateSnapshotsRepository.readableGroupStateSnapshotCache(),
            plannedOverlayCache: overlaysRepository.readablePlannedOverlayCache(),
            acceptedOverlayCache: overlaysRepository.readableAcceptedOverlayCache()
        },
        maxPeerConnections: input.options.maxPeerConnections,
        overlayTransitionGraceMs: DEFAULT_WEBRTC_OVERLAY_TRANSITION_GRACE_MS,
        nowEpochMs: () => Date.now()
    });
}

function registerBrowserRtcPeerStreaming(
    webRtcConnectionService: WebRtcConnectionService,
    rtcRxStreamer: WebRtcRxStreamerService
): void {
    webRtcConnectionService.onRtcPeerLifecycleDo('rtc-rx-streamer', {
        onCreated(peer: WebRtcConnectionService.Peer) {
            rtcRxStreamer.addPeer(peer);
        },
        onDeleted(peer: WebRtcConnectionService.Peer) {
            rtcRxStreamer.removePeer(peer);
        }
    });
}

function initBrowserRtcGroupManager(
    input: InitialiseBrowserRtcTransportInput,
    connection: BrowserRtcConnection,
    rtcRxStreamer: WebRtcRxStreamerService
): WebRtcGroupManager {
    const { webRtcConnectionService, groupPeerLedger } = connection;
    const deadLinkReporter = startBrowserRtcDeadLinkReporter({
        session: input.session,
        ledger: groupPeerLedger,
        connections: webRtcConnectionService,
        webSocketQueueBox: input.webSocketTransport.webSocketQueueBox,
        serverPeerId: input.clockPeerId,
        createMessage: input.creation.createMessage,
        creationNowEpochMs: input.rttCreationNowEpochMs,
        newReportId: crypto.randomUUID.bind(crypto),
        nowMonotonicMs: () => performance.now(),
        timers: createDefaultTimers(),
        signal: input.options.signal
    });
    const routeNeeds = startBrowserRtcRouteNeeds(input, connection);
    const webRtcGroupManager = new WebRtcGroupManager(
        webRtcConnectionService,
        groupPeerLedger,
        {
            rttReportingDegreeLimit: input.options.rttReportingDegreeLimit,
            onDesiredPeerIdsChanged: ({ rttReportingPeerIds }) =>
                rtcRxStreamer.setRttReportingPeerIds(rttReportingPeerIds),
            onReconcilePassEnded: () => {
                webRtcConnectionService.releaseHeldInboundSignals();
                deadLinkReporter?.observeLinks();
                routeNeeds.observeRooms();
            },
            timers: createDefaultTimers()
        }
    );
    webRtcGroupManager.startReconcileWakes();
    rtcRxStreamer.setRttReportingPeerIds(
        webRtcGroupManager.rttReportingPeerIds({ degreeLimit: input.options.rttReportingDegreeLimit })
    );
    return webRtcGroupManager;
}

/** Runs until the page's connection ends. */
function startBrowserRtcRouteNeeds(
    input: InitialiseBrowserRtcTransportInput,
    { webRtcConnectionService, groupPeerLedger }: BrowserRtcConnection
): RtcRouteNeeds {
    const routeNeeds = new RtcRouteNeeds({
        selfPeerId: groupPeerLedger.localSessionId,
        readRooms: () => groupPeerLedger.groups().flatMap((group) => group.readGroup() ?? []),
        connections: webRtcConnectionService,
        prolongConnections: (peerIds, keepForMs) =>
            groupPeerLedger.retainedPeers.prolongRetainedPeers(peerIds, keepForMs),
        acceptedOverlays: overlaysRepository.readableAcceptedOverlayCache(),
        layoutTransitions: overlaysRepository.readableLayoutTransitionsCache(),
        setReplacedLayoutNeeded: overlaysRepository.setReplacedLayoutNeeded,
        replacedLayoutOverlapMs: input.replacedLayoutOverlapMs,
        nowEpochMs: overlaysRepository.readLayoutTransitionClockEpochMs,
        timers: createDefaultTimers()
    });
    routeNeeds.start();
    input.options.signal?.addEventListener('abort', () => routeNeeds.stop(), { once: true });
    return routeNeeds;
}

async function initialiseBrowserStateTransport(
    input: InitialiseBrowserStateTransportInput
): Promise<void> {
    const stateCacheOptions: StateCacheScopeOptions = {
        scope: input.options.scope,
        rereadGroupSnapshots: async () =>
            (await refreshStateSnapshots(input.options.scope, {
                command: toCommandOptions(input.options)
            }, input.session)).groups,
        groupFormation: { bootstrapDegree: input.bootstrapDegree }
    };
    browserStateCacheLifecycle.initialise({
        inbox: input.webSocketQueueBox,
        webRtcGroupManager: input.webRtcGroupManager,
        clientData: input.clientData,
        options: stateCacheOptions,
        groupStateDiagnostics: input.options.diagnosticsPorts.groupStateDiagnostics
    });
    const snapshots = await refreshStateSnapshots(input.options.scope, {
        command: toCommandOptions(input.options)
    }, input.session);
    await hydrateBrowserStateCaches(input, stateCacheOptions, snapshots);
    await hydrateBrowserGroupTopologies(input, snapshots.groups);
    installBrowserStateResync(input, stateCacheOptions);
}

async function hydrateBrowserStateCaches(
    input: InitialiseBrowserStateTransportInput,
    stateCacheOptions: StateCacheScopeOptions,
    snapshots: StateSnapshots
): Promise<void> {
    await browserStateCacheLifecycle.hydrate({
        webRtcGroupManager: input.webRtcGroupManager,
        clientData: input.clientData,
        clientSnapshots: snapshots.clients,
        groupSnapshots: snapshots.groups,
        options: stateCacheOptions,
        groupStateDiagnostics: input.options.diagnosticsPorts.groupStateDiagnostics
    });
}

async function hydrateBrowserGroupTopologies(
    input: InitialiseBrowserStateTransportInput,
    groupSnapshots: readonly GroupSnapshot[]
): Promise<void> {
    await hydrateGroupTopologyOverlays({
        groupSnapshots,
        sessionId: input.clientData.sessionId,
        webRtcGroupManager: input.webRtcGroupManager,
        scope: input.options.scope ?? defaultStateScope(),
        apiRequest: { authSession: input.session }
    });
}

function installBrowserStateResync(
    input: InitialiseBrowserStateTransportInput,
    stateCacheOptions: StateCacheScopeOptions
): void {
    initGroupStateResyncOnReopen({
        cancelSnapshotAssemblies: () => browserStateCacheLifecycle.cancelSnapshotAssemblies(),
        socket: input.webSocketQueueBox.socket,
        resyncStateSnapshots: async () => await resyncBrowserStateSnapshots(input, stateCacheOptions),
        resyncGroupTopologies: async (refreshedGroups) => {
            await hydrateBrowserGroupTopologies(input, refreshedGroups);
        },
        isCurrentGeneration: () => readSession()?.sessionId === input.clientData.sessionId
    });
}

async function resyncBrowserStateSnapshots(
    input: InitialiseBrowserStateTransportInput,
    stateCacheOptions: StateCacheScopeOptions
): Promise<readonly GroupSnapshot[]> {
    const refreshed = await refreshStateSnapshots(input.options.scope, {
        command: toCommandOptions(input.options)
    }, input.session);
    await hydrateBrowserStateCaches(input, stateCacheOptions, refreshed);
    return refreshed.groups;
}

function runMiddlewareCommand<T>(
    supplier: (signal?: AbortSignal) => T | Promise<T>,
    options: MiddlewareInitOptions
): Promise<T> {
    return new Command<T>(supplier, toCommandOptions(options)).run();
}

function readBrowserConnectionIdentity(): RtcSignalingDiagnostics.Readout<string> {
    try {
        const identity = crypto.randomUUID();
        return Object.freeze(
            identity.length > 0
                ? { status: 'observed', value: identity }
                : { status: 'unavailable', reason: 'identity-invalid' }
        );
    }
    catch {
        return Object.freeze({ status: 'unavailable', reason: 'identity-source-failed' });
    }
}
