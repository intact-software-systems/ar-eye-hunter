import { vi } from 'vitest';
import { createDefaultBrowserServerClockFixture } from './connection/browser-server-clock-fixture.ts';

import { BrowserALStorageAvailability } from '@shared-web/browser/al-runtime/browser-al-storage-availability.ts';
import { BrowserInboundOrderingCountersSink } from '@shared-web/browser/connection/browser-inbound-ordering-counters-sink.ts';
import { BrowserOutboundCongestionEpisodesSink } from '@shared-web/browser/connection/browser-outbound-congestion-episodes-sink.ts';
import { BrowserOutboundLinkEstimatesSink } from '@shared-web/browser/connection/link-estimate/browser-outbound-link-estimates-sink.ts';
import {
    createPassThroughALInboundRuntimeDiagnosticsSink,
    createPassThroughALOutboundRuntimeDiagnosticsSink
} from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarBrowserMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import { AL_ORDERED_TRACK_RATE_LIMITS, ALOrderedTrackRate } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { RtcLiveLinkPace } from '@shared/multicast/live-pace/rtc-live-link-pace.ts';
import { createPassThroughGroupStateSnapshotChangeSink } from '@shared/repository/group-state-snapshot-change-sink.ts';
import { Either } from '@shared/resilience/Either.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import {
    DEFAULT_RTC_DATA_CHANNEL_LANE_ID,
    type WebRtcConnectionService
} from '@shared/services/web-rtc-connection-service.ts';

import { NO_DECLARATIONS } from '../shared/api/ws-topic-policy/ws-topic-policy-messages.ts';
import { createDefaultVolatileSessionBudget } from './default-volatile-session-budget.ts';

/** The volatile ledger, the ordering counters and the diagnostics sinks are replaced whole: none has a meaningful partial. */
export type MiddlewareTestOverrides =
    & {
        readonly [
            K in Exclude<
                keyof RallarBrowserMiddleware,
                | 'orderedTrackRate'
                | 'volatileBudget'
                | 'orderingCounters'
                | 'congestionEpisodes'
                | 'linkEstimates'
                | 'outboundDiagnostics'
                | 'groupStateDiagnostics'
            >
        ]?: Partial<RallarBrowserMiddleware[K]>;
    }
    & {
        readonly orderedTrackRate?: RallarBrowserMiddleware['orderedTrackRate'];
        readonly volatileBudget?: RallarBrowserMiddleware['volatileBudget'];
        readonly orderingCounters?: RallarBrowserMiddleware['orderingCounters'];
        readonly congestionEpisodes?: RallarBrowserMiddleware['congestionEpisodes'];
        readonly linkEstimates?: RallarBrowserMiddleware['linkEstimates'];
        readonly outboundDiagnostics?: RallarBrowserMiddleware['outboundDiagnostics'];
        readonly groupStateDiagnostics?: RallarBrowserMiddleware['groupStateDiagnostics'];
    };

export interface ApiMiddlewareTestOverrides {
    readonly serverTime?: ApiMiddleware['serverTime'];
    readonly session?: Partial<AuthSession>;
    readonly middleware?: MiddlewareTestOverrides;
}

export function createDefaultApiMiddlewareTestDouble(
    overrides: ApiMiddlewareTestOverrides = {}
): ApiMiddleware {
    const session: AuthSession = { ...createDefaultTestSession(), ...overrides.session };
    const middlewareOverrides = overrides.middleware ?? {};

    return {
        session,
        serverTime: overrides.serverTime ?? createDefaultBrowserServerClockFixture(),
        middleware: {
            qboxEngine: createQboxEngineDouble(middlewareOverrides.qboxEngine),
            webSocketQueueBox: createWebSocketQueueBoxDouble(
                session.sessionId,
                middlewareOverrides.webSocketQueueBox
            ),
            webRtcConnectionService: createWebRtcConnectionServiceDouble(
                middlewareOverrides.webRtcConnectionService
            ),
            rtcRxStreamer: createRtcRxStreamerDouble(middlewareOverrides.rtcRxStreamer),
            webRtcGroupManager: toServiceTestDouble<RallarBrowserMiddleware['webRtcGroupManager']>({
                startReconcileWakes: vi.fn(),
                stopReconcileWakes: vi.fn(),
                isRevokedPeer: vi.fn(() => false),
                ...middlewareOverrides.webRtcGroupManager
            }),
            webRtcOverlayMulticastManager: toServiceTestDouble<RallarBrowserMiddleware['webRtcOverlayMulticastManager']>({
                dispose: vi.fn<NonNullable<RallarBrowserMiddleware['webRtcOverlayMulticastManager']>['dispose']>(() => Promise.resolve()),
                liveLinkPace: new RtcLiveLinkPace({ ask: () => undefined, isBusy: () => false }),
                ...middlewareOverrides.webRtcOverlayMulticastManager
            }),
            heartbeat: createHeartbeatDouble(
                session.sessionId,
                middlewareOverrides.heartbeat
            ),
            ownWsConnectionGeneration: toServiceTestDouble<RallarBrowserMiddleware['ownWsConnectionGeneration']>({
                read: vi.fn(async () => Either.ofRight<Error, string>(`ws-generation-${session.sessionId}`)),
                readKnown: vi.fn(() => `ws-generation-${session.sessionId}`),
                ...middlewareOverrides.ownWsConnectionGeneration
            }),
            storageAvailability: createStorageAvailabilityDouble(middlewareOverrides.storageAvailability),
            volatileBudget: middlewareOverrides.volatileBudget ?? createDefaultVolatileSessionBudget(),
            orderingCounters: middlewareOverrides.orderingCounters ??
                new BrowserInboundOrderingCountersSink(createPassThroughALInboundRuntimeDiagnosticsSink()),
            congestionEpisodes: middlewareOverrides.congestionEpisodes ??
                new BrowserOutboundCongestionEpisodesSink({
                    diagnostics: createPassThroughALOutboundRuntimeDiagnosticsSink(),
                    settlements: { ws: () => {}, rtc: () => {} }
                }),
            linkEstimates: middlewareOverrides.linkEstimates ??
                new BrowserOutboundLinkEstimatesSink({
                    diagnostics: createPassThroughALOutboundRuntimeDiagnosticsSink(),
                    settlements: { ws: () => {}, rtc: () => {} },
                    nowMonotonicMs: () => 0
                }),
            publicationStageLimits: { ...AL_PUBLICATION_STAGE_LIMITS, ...middlewareOverrides.publicationStageLimits },
            orderedTrackRate: middlewareOverrides.orderedTrackRate ?? new ALOrderedTrackRate(AL_ORDERED_TRACK_RATE_LIMITS),
            wsTopicPolicy: { ...NO_DECLARATIONS, ...middlewareOverrides.wsTopicPolicy },
            outboundDiagnostics: middlewareOverrides.outboundDiagnostics ?? createPassThroughALOutboundRuntimeDiagnosticsSink(),
            groupStateDiagnostics: middlewareOverrides.groupStateDiagnostics ?? createPassThroughGroupStateSnapshotChangeSink()
        }
    };
}

export function createDefaultTestSession(): AuthSession {
    return {
        clientId: 'principal-1',
        sessionId: 'session-1',
        username: 'principal-1',
        accessToken: 'token-1',
        expiresAtEpochMs: Date.now() + 60_000
    };
}

// Six service-valued RallarBrowserMiddleware members are concrete classes holding private state,
// so their doubles supply only the public members the browser facade calls. This is the single
// place in the test tree that asserts those partial shapes onto their real service types. Every
// override remains checked against the production signature, while heartbeat is complete below.
function toServiceTestDouble<TService>(members: Partial<TService>): TService {
    return members as TService;
}

// The override spread used for the other members would strip a class instance's methods, so a
// storage availability the test built passes through as it is; otherwise storage is available and
// never asks to persist.
function createStorageAvailabilityDouble(
    override: Partial<RallarBrowserMiddleware['storageAvailability']> | undefined
): RallarBrowserMiddleware['storageAvailability'] {
    return override instanceof BrowserALStorageAvailability
        ? override
        : new BrowserALStorageAvailability({
            initial: { kind: 'available' },
            requestPersist: undefined,
            storage: () => {}
        });
}

// A real engine a test built (to drive with `runOnce` on its own clock) passes through as it is, for the
// reason the storage availability does.
function createQboxEngineDouble(
    override: Partial<RallarBrowserMiddleware['qboxEngine']> = {}
): RallarBrowserMiddleware['qboxEngine'] {
    if (override instanceof InboxOutboxEngine) {
        return override;
    }
    return toServiceTestDouble<RallarBrowserMiddleware['qboxEngine']>({
        wake: vi.fn(),
        stop: vi.fn<RallarBrowserMiddleware['qboxEngine']['stop']>(() => Promise.resolve()),
        ...override
    });
}

function createWebSocketQueueBoxDouble(
    sessionId: string,
    override: Partial<RallarBrowserMiddleware['webSocketQueueBox']> = {}
): RallarBrowserMiddleware['webSocketQueueBox'] {
    const queueBox: RallarBrowserMiddleware['webSocketQueueBox'] = toServiceTestDouble<RallarBrowserMiddleware['webSocketQueueBox']>({
        serverPeerId: 'server',
        enqueueOutboxIfAbsent: vi.fn(async (message: ALMessage) => ({
            verdict: { kind: 'admitted' as const, durable: true, queuedAttempts: 1 },
            message,
            entries: [],
            trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
        })),
        // A handed-over copy is admitted as the double admits every send, through whichever port a test replaced.
        enqueueHandedOverIfAbsent: vi.fn(async (message: ALMessage) => await queueBox.enqueueOutboxIfAbsent(message)),
        readHealth: vi.fn(() => ({
            sessionId,
            url: 'ws://localhost/ws',
            readyState: 'missing' as const,
            isOpen: false,
            reconnecting: false,
            reconnectEnabled: false,
            reconnectAttempts: 0,
            maxReconnectAttempts: 12,
            reconnectExhausted: false,
            replaced: false
        })),
        close: vi.fn<RallarBrowserMiddleware['webSocketQueueBox']['close']>(() => Promise.resolve()),
        onAnyInboxMessageDo: vi.fn(() => queueBox),
        removeAnyInboxMessageCallback: vi.fn(() => true),
        onNoneKeptDo: vi.fn(() => queueBox),
        socket: createWebSocketClientDouble(),
        ...override
    });

    return queueBox;
}

function createWebSocketClientDouble(): RallarBrowserMiddleware['webSocketQueueBox']['socket'] {
    const socket: RallarBrowserMiddleware['webSocketQueueBox']['socket'] = toServiceTestDouble<RallarBrowserMiddleware['webSocketQueueBox']['socket']>({
        close: vi.fn(),
        onWebsocketCallbacksDo: vi.fn(() => socket),
        removeWebsocketCallbackById: vi.fn(() => true)
    });

    return socket;
}

function createWebRtcConnectionServiceDouble(
    override: Partial<RallarBrowserMiddleware['webRtcConnectionService']> = {}
): RallarBrowserMiddleware['webRtcConnectionService'] {
    const connectionService: RallarBrowserMiddleware['webRtcConnectionService'] = toServiceTestDouble<RallarBrowserMiddleware['webRtcConnectionService']>({
        peerIdsWithNoReconnectableLanes: vi.fn((): readonly string[] => []),
        knownPeerIds: vi.fn((): readonly string[] => []),
        activePeerIds: vi.fn((): readonly string[] => []),
        readyPeerIdsForLane: vi.fn((): readonly string[] => []),
        inFlightPeerIds: vi.fn((): readonly string[] => []),
        ensurePeerConnectionStarted: vi.fn(
            (peerId: string): WebRtcConnectionService.PeerConnectionResult =>
                Either.ofLeft({
                    kind: 'connect-failed',
                    peerId,
                    error: new Error('connect not mocked'),
                    startedSetup: false
                })
        ),
        ensurePeerLaneOpen: vi.fn(
            async (peerId: string, laneId: string = DEFAULT_RTC_DATA_CHANNEL_LANE_ID) => ({
                status: 'connect-failed' as const,
                peerId,
                laneId,
                error: new Error('connect not mocked')
            })
        ),
        disconnectPeer: vi.fn(() => true),
        readPeer: vi.fn(() => undefined),
        onRtcPeerLifecycleDo: vi.fn(() => connectionService),
        removeRtcPeerLifecycleById: vi.fn(() => true),
        ...override
    });

    return connectionService;
}

function createRtcRxStreamerDouble(
    override: Partial<RallarBrowserMiddleware['rtcRxStreamer']> = {}
): RallarBrowserMiddleware['rtcRxStreamer'] {
    const rtcRxStreamer: RallarBrowserMiddleware['rtcRxStreamer'] = toServiceTestDouble<RallarBrowserMiddleware['rtcRxStreamer']>({
        enqueueOutboxIfAbsent: vi.fn(async (message: ALMessage) => ({
            verdict: { kind: 'admitted' as const, durable: true, queuedAttempts: 1 },
            message,
            entries: [],
            trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message)
        })),
        handOverOutbox: vi.fn(async () => undefined),
        watchResumedFallbacks: vi.fn(async () => undefined),
        onInboxMessageDo: vi.fn(() => rtcRxStreamer),
        removeInboxMessageCallback: vi.fn(() => true),
        onRemoteStreamDo: vi.fn(() => rtcRxStreamer),
        removeOnRemoteStreamCallbackById: vi.fn(() => true),
        setLocalMediaStream: vi.fn(async () => undefined),
        setLocalAudioEnabled: vi.fn(),
        setLocalVideoEnabled: vi.fn(),
        setMediaPolicy: vi.fn(),
        stopLocalMedia: vi.fn(),
        stopAllHeartbeats: vi.fn(),
        dispose: vi.fn<RallarBrowserMiddleware['rtcRxStreamer']['dispose']>(() => Promise.resolve()),
        ...override
    });

    return rtcRxStreamer;
}

function createHeartbeatDouble(
    sessionId: string,
    override: Partial<RallarBrowserMiddleware['heartbeat']> = {}
): RallarBrowserMiddleware['heartbeat'] {
    return {
        sessionId,
        generationId: `generation-${sessionId}`,
        stop: vi.fn(),
        ...override
    };
}
