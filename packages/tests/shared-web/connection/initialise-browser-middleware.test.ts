import {
    beforeEach,
    describe,
    expect,
    expectTypeOf,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { BrowserALDurableWorkClaim } from '@shared-web/browser/al-runtime/browser-al-durable-work-claim.ts';
import { configureBrowserALRuntimeStores } from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { BrowserALSessionChannel } from '@shared-web/browser/al-runtime/browser-al-session-channel.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { createDefaultBrowserSessionQosInputs } from '@shared-web/browser/composition/browser-session-composition.ts';
import * as connectionHttp from '@shared-web/browser/connection/connection-http-api.ts';
import {
    createBrowserTransportInput,
    initialiseMiddleware,
    toBrowserMiddleware,
    toBrowserWebSocketQueueBoxInput,
    toRtcOverlayMulticastManagerInput,
    type BrowserConnectedMiddleware,
    type BrowserConnectOptions,
    type BrowserTransportDependencies
} from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import { createBrowserRtcCapture } from '@shared-web/browser/rtc/create-browser-rtc-capture.ts';
import * as rtcEngine from '@shared-web/browser/rtc/initialise-browser-rtc-runtime.ts';
import * as heartbeat from '@shared-web/browser/session/browser-session-heartbeat.ts';
import { browserStateCacheLifecycle } from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import * as stateSnapshots from '@shared-web/browser/state-read/refresh-state-snapshots.ts';
import * as websocketFactory from '@shared-web/browser/websocket/create-browser-web-socket-queue-box.ts';
import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type {
    ALInboundRuntimeStores,
    ALVolatileInboundRuntimeStores
} from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type {
    ALInboundRuntimeDiagnosticsEvent,
    ALInboundRuntimeDiagnosticsSink
} from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { toALOutboundEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { AppTopics, type AuthSession } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata } from '@shared/api/group-director.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import * as groupStateSnapshotsRepository from '@shared/repository/group-state-snapshots-repository.ts';
import * as overlaysRepository from '@shared/repository/overlays-repository.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { decodeRtcDeadLinkReportRequest } from '@shared/rtc/rtc-dead-link-report-request.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import * as wsClientFactory from '@shared/services/ws-queue-box-client-service.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import '../../setup-browser-indexeddb.ts';
import { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { NO_DECLARATIONS } from '../../shared/api/ws-topic-policy/ws-topic-policy-messages.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from '../../shared/multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from '../../shared/multicast/rtc-topic-subscription-reader-fixtures.ts';
import { installNativeRtcRuntime, type SimulatedNativeRtcDataChannel } from '../../shared/native-rtc-connection-fixture.ts';
import {
    createAvailablePublicationCryptoFixture,
    UNAVAILABLE_PUBLICATION_CRYPTO
} from '../../shared/signature/publication-crypto-fixtures.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../../shared/ungated-test-peer-admission.ts';
import { DeterministicRtcOfferIds } from '../../shared/webrtc/deterministic-rtc-offer-ids.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createAcceptedGroupSnapshotFixture, createAcceptedOverlayFixture } from '../authoritative-group-fixtures.ts';
import { AnsweringServerDouble } from '../rtc/dead-link/answering-server-double.ts';

const SESSION: AuthSession = {
    clientId: 'client-1',
    sessionId: 'session-1',
    username: 'user',
    accessToken: 'test',
    expiresAtEpochMs: 60_000
};

const TRANSPORT_DEPENDENCIES: BrowserTransportDependencies = {
    rttCreationNowEpochMs: Date.now,
    nowEpochMs: Date.now,
    readServerExpiryEpochMs: Date.now,
    workNowEpochMs: Date.now,
    nowMonotonicMs: () => 0,
    publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
    publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
    wsTopicPolicy: NO_DECLARATIONS
};

const OPTIONS: BrowserConnectOptions = {
    readIceCandidates: (signal) => connectionHttp.readIceCandidates({ signal }),
    rtcCaptureConfiguration: { mode: 'off', origin: 'product-default' },
    ...createDefaultBrowserSessionQosInputs(),
    readVolatileSessionLimits: () => ({ ...AL_VOLATILE_SESSION_LIMITS, maxAdmissions: 3, maxBytes: 4_096 }),
    deliverySettlements: { ws: () => {}, rtc: () => {} },
    diagnosticsPorts: toRallarDiagnosticsPorts(undefined),
    onResyncRequired: () => {},
    onOrderingSkip: () => {},
    appHandOvers: new BrowserMessageHandOvers(),
    publicationCrypto: Promise.resolve(UNAVAILABLE_PUBLICATION_CRYPTO),
    publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
    topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
    serverBuildSink: () => {},
    durableWorkOwnership: new BrowserALDurableWorkClaim({
        scope: defaultStateScope(),
        sessionId: SESSION.sessionId,
        locks: undefined,
        sessionChannel: new BrowserALSessionChannel({
            scope: defaultStateScope(),
            sessionId: SESSION.sessionId,
            instanceId: 'session-channel',
            openPort: () => undefined,
            applySettlement: () => {}
        })
    })
};

beforeEach(() => {
    vi.stubGlobal('fetch', async (url: RequestInfo | URL) => {
        if (String(url).endsWith('/api/time')) {
            return Response.json({ serverPeerId: 'server', serverNowEpochMs: Date.now(), build: null });
        }
        throw new Error(`Unexpected HTTP request: ${url}`);
    });
    onTestFinished(() => {
        vi.unstubAllGlobals();
    });
});

describe('server clock startup gate', () => {
    it('hands transports the latest calibrated server bound and refuses reads after sample expiry', async () => {
        let monotonicNow = 0;
        const observed: number[] = [];
        const finished = new Error('Clock handoff observed');
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        vi.spyOn(Date, 'now').mockReturnValue(10_020_000);
        vi.spyOn(performance, 'now').mockImplementation(() => monotonicNow);
        vi.stubGlobal('fetch', async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000_000, build: null }));
        vi.spyOn(connectionHttp, 'readApiConfig').mockResolvedValue({
            serverPeerId: 'server',
            apiBaseUrl: 'http://test',
            wsBaseUrl: 'ws://test',
            endpoints: { createWs: '/ws' },
            rtcReplacedLayoutOverlapMs: 15_000,
            wsTopicPolicy: NO_DECLARATIONS
        });
        vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockImplementation(async (input) => {
            observed.push(input.nowEpochMs());
            monotonicNow = 50;
            observed.push(input.nowEpochMs());
            monotonicNow = 1_000_000;
            expect(() => input.nowEpochMs()).toThrow('Remote clock observation has expired.');
            throw finished;
        });
        await expect(initialiseMiddleware(SESSION, 'rtc', OPTIONS)).rejects.toBe(finished);
        expect(observed).toEqual([10_000_006, 10_000_056]);
    });

    it('closes a heartbeat acquired after cancellation instead of returning usable middleware', async () => {
        const controller = new AbortController();
        const failure = new Error('Connect cancelled during heartbeat acquisition');
        let heartbeatStopped = false;
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        configureFailedStartup('heartbeat', failure, () => {});
        vi.mocked(heartbeat.initHeartbeat).mockImplementation(async () => {
            controller.abort(failure);
            return {
                sessionId: SESSION.sessionId,
                generationId: 'late-heartbeat',
                stop: () => {
                    heartbeatStopped = true;
                }
            };
        });
        vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockResolvedValue(
            createDefaultApiMiddlewareTestDouble().middleware.webSocketQueueBox
        );

        await expect(initialiseMiddleware(SESSION, 'rtc', { ...OPTIONS, signal: controller.signal })).rejects.toBe(failure);
        expect(heartbeatStopped).toBe(true);
    });

    // Pins the join from the connect's diagnostics ports to its server clock: a renewal that fails while the connect
    // still waits for its transports reaches the port the caller supplied.
    it('hands each failed renewal of the connection clock to the supplied serverClockDiagnostics port', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] });
        const finished = new Error('Renewal observed');
        const failures: BrowserServerClockSession.RenewalFailure[] = [];
        onTestFinished(() => {
            vi.useRealTimers();
            vi.restoreAllMocks();
        });
        let timeReads = 0;
        vi.stubGlobal('fetch', async () =>
            ++timeReads === 1
                ? Response.json({ serverPeerId: 'server', serverNowEpochMs: Date.now(), build: null })
                : new Response('', { status: 503 }));
        vi.spyOn(connectionHttp, 'readApiConfig').mockResolvedValue({
            serverPeerId: 'server',
            apiBaseUrl: 'http://test',
            wsBaseUrl: 'ws://test',
            endpoints: { createWs: '/ws' },
            rtcReplacedLayoutOverlapMs: 15_000,
            wsTopicPolicy: NO_DECLARATIONS
        });
        vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockImplementation(async () => {
            // The first renewal is due after 15 s.
            await vi.advanceTimersByTimeAsync(15_100);
            throw finished;
        });
        const options = {
            ...OPTIONS,
            diagnosticsPorts: toRallarDiagnosticsPorts({ serverClockDiagnostics: (failure) => failures.push(failure) })
        };

        await expect(initialiseMiddleware(SESSION, 'rtc', options)).rejects.toBe(finished);

        expect(failures).toEqual([expect.objectContaining({ code: 'http', roundTripMs: undefined })]);
        expect(failures[0]!.remainingAgeMs).toBeGreaterThan(400_000);
    });

    it('drops the socket of the connection once its clock requests meet only silence', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const { connected } = await connectWithCarrierDoubles(OPTIONS, NO_DECLARATIONS);
        const { socket } = connected.middleware.webSocketQueueBox;
        const silent = new TestWebSocket('ws://test');
        silent.open();
        socket.ws = silent;
        const closes: string[] = [];
        socket.onWebsocketCallbacksDo('test', { onClose: ({ reason }) => closes.push(reason) });

        await vi.advanceTimersByTimeAsync(27_000);

        expect(closes).toEqual(['silent-socket']);
        expect(socket.ws).toBeUndefined();
    });

    it.each([
        { page: 'directs a room', director: SESSION, isKept: false },
        { page: 'is a player in one', director: { clientId: 'other', sessionId: 'other-1' }, isKept: true }
    ])('keeps a connection that brings frames but no clock answer: $isKept, for a page that $page', async ({ director, isKept }) => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] });
        onTestFinished(() => {
            vi.useRealTimers();
            vi.restoreAllMocks();
        });
        const { connected } = await connectWithCarrierDoubles(OPTIONS, NO_DECLARATIONS);
        const room = createAcceptedGroupSnapshotFixture([SESSION.sessionId, 'other-1']);
        const appointment = createRallarGroupDirectorAppointment({ session: director });
        groupStateSnapshotsRepository.setGroupStateSnapshot({
            ...room,
            group: { ...room.group, metadata: mergeRallarGroupDirectorMetadata(room.group.metadata, appointment) }
        });
        const slow = new TestWebSocket('ws://test');
        slow.open();
        connected.middleware.webSocketQueueBox.socket.ws = slow;

        for (let passedMs = 0; passedMs < 90_000; passedMs += 3_000) {
            await vi.advanceTimersByTimeAsync(3_000);
            slow.receive('{}');
        }

        expect(connected.serverClock.signal.aborted).toBe(!isKept);
    });

    it('refuses an unavailable server clock before starting transports', async () => {
        onTestFinished(() => {
            vi.restoreAllMocks();
            vi.unstubAllGlobals();
        });
        vi.spyOn(connectionHttp, 'readApiConfig').mockResolvedValue({
            serverPeerId: 'server',
            apiBaseUrl: 'http://test',
            wsBaseUrl: 'ws://test',
            endpoints: { createWs: '/ws' },
            rtcReplacedLayoutOverlapMs: 15_000,
            wsTopicPolicy: NO_DECLARATIONS
        });
        vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
        vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockRejectedValue(
            new Error('Transport started before calibration')
        );
        await expect(initialiseMiddleware(SESSION, 'rtc', OPTIONS)).rejects.toThrow(
            'Server clock request returned HTTP 503'
        );
    });
});

describe('the server time bounds a connect hands its RTC channels and its layout history (D1166)', () => {
    const SERVER_EPOCH_MS = 10_000_000;
    const EARLIEST_EPOCH_MS = SERVER_EPOCH_MS - 1;
    const LATEST_EPOCH_MS = SERVER_EPOCH_MS + 6;
    let monotonicNowMs: number;

    beforeEach(() => {
        monotonicNowMs = 0;
        // The device is 20 s ahead, so a time read from its clock shows.
        vi.spyOn(Date, 'now').mockReturnValue(SERVER_EPOCH_MS + 20_000);
        vi.spyOn(performance, 'now').mockImplementation(() => monotonicNowMs);
        vi.stubGlobal('fetch', async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: SERVER_EPOCH_MS, build: null }));
    });

    it('judges a send deadline by the latest bound, and refuses it as closed without throwing once the clock ended', async () => {
        const nativeRuntime = installNativeRtcRuntime();
        onTestFinished(() => nativeRuntime.dispose());
        const room = createAcceptedGroupSnapshotFixture([SESSION.sessionId, 'peer']);
        const { connected } = await connectWithCarrierDoubles({ ...OPTIONS, scope: room.group }, NO_DECLARATIONS);
        const { webRtcConnectionService, webRtcGroupManager } = connected.middleware;
        groupStateSnapshotsRepository.setGroupStateSnapshot(room);
        await webRtcGroupManager.acceptGroupUpdate(room);
        overlaysRepository.setAcceptedOverlayById(toScopedOverlayId(room.group), createAcceptedOverlayFixture(room, 1, ['peer']));
        await webRtcGroupManager.notifyOverlayTopologyChanged();
        expect(webRtcConnectionService.ensurePeerConnectionStarted('peer', true).left).toBeUndefined();
        await Promise.all(nativeRuntime.createdConnections[0]!.channels.map((native) => native.open()));
        const channel = webRtcConnectionService.readPeerChannel('peer')!;

        expect(channel.sendRaw('elapsed', { expiresAtEpochMs: LATEST_EPOCH_MS }).status).toBe('expired');
        expect(channel.sendRaw('live', { expiresAtEpochMs: LATEST_EPOCH_MS + 1 }).status).toBe('sent');
        monotonicNowMs = 1_000_000;
        expect(channel.sendRaw('unjudged', { expiresAtEpochMs: Number.MAX_SAFE_INTEGER }).status).toBe('closed');
    });

    it('dates a replaced layout by the earliest bound, and by the last work time once the clock ended', async () => {
        await connectWithCarrierDoubles(OPTIONS, NO_DECLARATIONS);
        const room = createAcceptedGroupSnapshotFixture([SESSION.sessionId, 'peer']);
        const overlayId = toScopedOverlayId(room.group);
        const acceptLayout = (version: number) =>
            overlaysRepository.setCurrentAcceptedServerOverlayById(overlayId, createAcceptedOverlayFixture(room, version, ['peer']));

        acceptLayout(1);
        acceptLayout(2);
        monotonicNowMs = 1_000_000;
        acceptLayout(3);

        const transitions = overlaysRepository.readableLayoutTransitionsCache().read(overlayId);
        expect(transitions?.map(({ replacedAtEpochMs }) => replacedAtEpochMs)).toEqual([LATEST_EPOCH_MS, EARLIEST_EPOCH_MS]);
    });
});

describe('native observation handoff cleanup', () => {
    it.each(['rtc-transport', 'middleware'] as const)('disposes the original diagnostic scope on %s handoff failure', async (boundary) => {
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        const events: RtcSignalingDiagnostics.Event[] = [];
        const capture = createBrowserRtcCapture({
            configuration: { mode: 'native', origin: 'step' },
            connectionId: { status: 'observed', value: 'handoff' },
            record: (event) => events.push(event),
            nowEpochMs: () => 1
        });
        const service = new WebRtcConnectionService({ connect: async () => {}, send: async () => {} }, {
            sessionId: SESSION.sessionId,
            token: 'test',
            dataChannelName: 'test',
            rtcSignalingTopicId: 'rtc',
            iceCandidates: { iceServers: [], expiresAtEpochMs: 1000 }
        }, {
            nowEpochMs: () => 1,
            timers: { ...createDefaultTimers(), nowMs: () => 1 },
            createOfferId: () => 'offer',
            faultPort: createPassThroughTransportFaultPort(),
            signalingDiagnostics: capture.diagnostics,
            readServerExpiryEpochMs: () => Date.now(),
            firstConnectionGeneration: Date.now(),
            peerAdmission: UNGATED_TEST_PEER_ADMISSION
        });
        onTestFinished(() => service.disposeNativeObservations());
        const middleware = createDefaultApiMiddlewareTestDouble({
            middleware: { rtcRxStreamer: { onRttMeasurementDo: () => {}, setRttReportingPeerIds: () => {} } }
        });
        const failure = new Error('handoff-failure');
        vi.spyOn(connectionHttp, 'readApiConfig').mockResolvedValue({
            serverPeerId: 'server',
            apiBaseUrl: 'http://test',
            wsBaseUrl: 'ws://test',
            endpoints: { createWs: '/ws' },
            rtcReplacedLayoutOverlapMs: 15_000,
            wsTopicPolicy: NO_DECLARATIONS
        });
        vi.spyOn(connectionHttp, 'readIceCandidates').mockResolvedValue({ iceServers: [], expiresAtEpochMs: 1000 });
        vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockResolvedValue(middleware.middleware.webSocketQueueBox);
        vi.spyOn(rtcEngine, 'initialiseRtcConnectionService').mockResolvedValue({ webRtcConnectionService: service, rtcCaptureReceipt: capture.receipt });
        vi.spyOn(WebRtcGroupManager.prototype, 'startReconcileWakes').mockImplementation(() => {});
        const overlay = vi.spyOn(rtcEngine, 'initialiseRtcOverlayMulticastManager');
        if (boundary === 'rtc-transport') {
            overlay.mockImplementation(() => {
                throw failure;
            });
        }
        else {
            overlay.mockReturnValue(middleware.middleware.webRtcOverlayMulticastManager);
            vi.spyOn(rtcEngine, 'initialiseRtcRxStreamer').mockReturnValue(middleware.middleware.rtcRxStreamer);
            vi.spyOn(browserStateCacheLifecycle, 'initialise').mockImplementation(() => {});
            vi.spyOn(stateSnapshots, 'refreshStateSnapshots').mockRejectedValue(failure);
        }
        await expect(initialiseMiddleware(SESSION, 'rtc', OPTIONS)).rejects.toBe(failure);
        expect(events).toContainEqual(expect.objectContaining({ kind: 'native-observation-status', stage: 'disposed' }));
        expect(capture.diagnostics?.nativeObservation?.status === 'available' && capture.diagnostics.nativeObservation.scope.getActive()).toBe(false);
    });
});

describe('the inbound stores a connect hands its two carriers', () => {
    it('gives the WS client and the RTC receiver the one session store pair, so a second carrier\'s copy is a duplicate, and the one counting diagnostics sink', async () => {
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        const capture = createBrowserRtcCapture({
            configuration: { mode: 'off', origin: 'step' },
            connectionId: { status: 'observed', value: 'stores' },
            record: () => {},
            nowEpochMs: () => 1
        });
        const service = new WebRtcConnectionService({ connect: async () => {}, send: async () => {} }, {
            sessionId: SESSION.sessionId,
            token: 'test',
            dataChannelName: 'test',
            rtcSignalingTopicId: 'rtc',
            iceCandidates: { iceServers: [], expiresAtEpochMs: 1000 }
        }, {
            nowEpochMs: () => 1,
            timers: { ...createDefaultTimers(), nowMs: () => 1 },
            createOfferId: () => 'offer',
            faultPort: createPassThroughTransportFaultPort(),
            readServerExpiryEpochMs: () => Date.now(),
            firstConnectionGeneration: Date.now(),
            peerAdmission: UNGATED_TEST_PEER_ADMISSION
        });
        const middleware = createDefaultApiMiddlewareTestDouble({
            middleware: { rtcRxStreamer: { onRttMeasurementDo: () => {}, setRttReportingPeerIds: () => {} } }
        });
        vi.spyOn(Date, 'now').mockReturnValue(10_020_000);
        vi.spyOn(performance, 'now').mockReturnValue(0);
        vi.stubGlobal('fetch', async () => Response.json({ serverPeerId: 'server', serverNowEpochMs: 10_000_000, build: null }));
        const epochs: number[] = [];
        const carriers: Partial<Record<'ws' | 'rtc', readonly [ALInboundRuntimeStores, ALVolatileInboundRuntimeStores]>> = {};
        const sinks: Partial<Record<'ws' | 'rtc', ALInboundRuntimeDiagnosticsSink | undefined>> = {};
        const stop = new Error('the stores were handed over');
        vi.spyOn(connectionHttp, 'readApiConfig').mockResolvedValue({
            serverPeerId: 'server',
            apiBaseUrl: 'http://test',
            wsBaseUrl: 'ws://test',
            endpoints: { createWs: '/ws' },
            rtcReplacedLayoutOverlapMs: 15_000,
            wsTopicPolicy: NO_DECLARATIONS
        });
        vi.spyOn(connectionHttp, 'readIceCandidates').mockResolvedValue({ iceServers: [], expiresAtEpochMs: 1000 });
        vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockImplementation(async (input) => {
            carriers.ws = [input.inboundStores, input.inboundVolatileStores];
            sinks.ws = input.inboundDiagnostics;
            return middleware.middleware.webSocketQueueBox;
        });
        vi.spyOn(rtcEngine, 'initialiseRtcConnectionService').mockImplementation(async (input) => {
            epochs.push(input.creationEpochMs());
            return { webRtcConnectionService: service, rtcCaptureReceipt: capture.receipt };
        });
        vi.spyOn(rtcEngine, 'initialiseRtcOverlayMulticastManager').mockReturnValue(middleware.middleware.webRtcOverlayMulticastManager);
        vi.spyOn(rtcEngine, 'initialiseRtcRxStreamer').mockImplementation((input) => {
            epochs.push(input.rttCreationNowEpochMs(), input.nowEpochMs());
            carriers.rtc = [input.inboundStores, input.inboundVolatileStores];
            sinks.rtc = input.inboundDiagnostics;
            throw stop;
        });

        await expect(initialiseMiddleware(SESSION, 'rtc', OPTIONS)).rejects.toBe(stop);

        expect(epochs).toEqual([9_999_999, 9_999_999, 10_000_006]);
        expect(carriers.ws).toHaveLength(2);
        expect(carriers.rtc?.[0]).toBe(carriers.ws?.[0]);
        expect(carriers.rtc?.[1]).toBe(carriers.ws?.[1]);
        // The tee counts the connect's ordering positions in front of the session's port.
        expect(sinks.ws).toBeDefined();
        expect(sinks.ws).not.toBe(OPTIONS.diagnosticsPorts.inboundDiagnostics);
        expect(sinks.rtc).toBe(sinks.ws);
    });
});

describe('what the RTC receiver decides about a value', () => {
    it('is told to the connect\'s WS client, whose one reporter judges both carriers', async () => {
        const { connected, rxStreamerInput } = await connectWithCarrierDoubles(OPTIONS, NO_DECLARATIONS);
        const { webSocketQueueBox } = connected.middleware;
        const recorded: Parameters<typeof webSocketQueueBox.recordDataAdmission>[] = [];
        vi.spyOn(webSocketQueueBox, 'recordDataAdmission').mockImplementation((...told) => {
            recorded.push(told);
        });
        const value: ALMessage = {
            id: { v: 4, msgId: 'value-1', ts: 1, senderId: 'peer', traceId: 'trace-rtc-value' },
            route: { topicId: 'room.live', resourceId: 'avatar', contextId: 'room' },
            payload: { typeId: 'pose', contentType: 'application/json', resource: '{}' }
        };

        rxStreamerInput.onDataAdmission?.(value, { kind: 'not-admitted', reason: 'expired' });

        expect(recorded).toEqual([[value, { kind: 'not-admitted', reason: 'expired' }]]);
    });
});

describe('the connection generation a room send waits for', () => {
    it('is the one the connect\'s room presence reads, so a restored presence releases the send', async () => {
        const { connected, queueBoxInput } = await connectWithCarrierDoubles(OPTIONS, NO_DECLARATIONS);

        expect(queueBoxInput.ownWsConnectionGeneration).toBe(connected.middleware.ownWsConnectionGeneration);
    });
});

describe('browser RTC layout adoption composition', () => {
    it('applies an offer the browser held for its layout as soon as the connect adopts that layout', async () => {
        const nativeRuntime = installNativeRtcRuntime();
        onTestFinished(() => nativeRuntime.dispose());
        const group = createAcceptedGroupSnapshotFixture([SESSION.sessionId, 'startup-peer']);
        const options: BrowserConnectOptions = { ...OPTIONS, scope: group.group };

        const { connected } = await connectWithCarrierDoubles(options, NO_DECLARATIONS);
        const { webSocketQueueBox, webRtcGroupManager } = connected.middleware;
        await webSocketQueueBox.acceptIncomingMessage(toHeldOfferEnvelope('startup-peer', 'held-offer'));
        expect(nativeRuntime.createdConnections).toEqual([]);

        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        // The room is known before its layout, so the pass this update runs dials no one.
        await webRtcGroupManager.acceptGroupUpdate(group);
        overlaysRepository.setAcceptedOverlayById(toScopedOverlayId(group.group), createAcceptedOverlayFixture(group, 1, ['startup-peer']));
        await webRtcGroupManager.notifyOverlayTopologyChanged();

        await vi.waitFor(
            () => expect(nativeRuntime.createdConnections[0]?.receivedDescriptions).toEqual([{ type: 'offer', sdp: 'held-offer-sdp' }]),
            { timeout: 400 }
        );
    });

    it('applies an offer of a peer it already has as soon as the connect adopts a layout that names the peer again', async () => {
        const page = await connectWithNeighbours(['startup-peer']);
        const { webSocketQueueBox, webRtcConnectionService } = page.connected.middleware;
        await webSocketQueueBox.acceptIncomingMessage(toHeldOfferEnvelope('startup-peer', 'first-offer'));
        await vi.advanceTimersByTimeAsync(0);
        await page.adoptLayout([]);
        await webSocketQueueBox.acceptIncomingMessage(toHeldOfferEnvelope('startup-peer', 'second-offer', 2));
        await vi.advanceTimersByTimeAsync(0);
        const readAppliedOfferSdp = () => webRtcConnectionService.readPeer('startup-peer')?.connection.status.pc?.remoteDescription?.sdp;
        expect(readAppliedOfferSdp()).toBe('first-offer-sdp');

        await page.adoptLayout(['startup-peer']);
        // No timer runs: the holds are looked at again on their own only after a second.
        await vi.advanceTimersByTimeAsync(0);

        expect(readAppliedOfferSdp()).toBe('second-offer-sdp');
    });
});

describe('browser dead-link report composition', () => {
    it('reports a neighbour whose lane closed, until the session ends', async () => {
        const page = await connectWithNeighbours(['peer-1', 'peer-2']);
        await page.lane('peer-1').open();
        await page.lane('peer-2').open();

        await page.lane('peer-1').close();
        await vi.advanceTimersByTimeAsync(1_499);
        expect(page.reportedPeerIds).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect(page.reportedPeerIds).toEqual(['peer-1']);

        await page.lane('peer-2').close();
        await page.connected.serverClock.close();

        // Nothing is left that could report the second one.
        expect(vi.getTimerCount()).toBe(0);
        expect(page.reportedPeerIds).toEqual(['peer-1']);
    });

    it('does not report sooner when the device\'s clock is set forward', async () => {
        const page = await connectWithNeighbours(['peer-1']);

        vi.setSystemTime(Date.now() + 60_000);
        await page.connected.middleware.webRtcGroupManager.ensureAllGroupsConnected();

        expect(page.reportedPeerIds).toEqual([]);
    });

    it('reports a neighbour whose lane never opens', async () => {
        const page = await connectWithNeighbours(['peer-1']);

        await vi.advanceTimersByTimeAsync(9_999);
        expect(page.reportedPeerIds).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);

        expect(page.reportedPeerIds).toEqual(['peer-1']);
    });
});

describe('browser connection construction identity', () => {
    it('captures a fresh opaque identity independently of the signaling request source', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const source = vi.spyOn(crypto, 'randomUUID').mockReturnValueOnce('00000000-0000-0000-0000-000000000052');
        onTestFinished(() => source.mockRestore());
        const constructed = createBrowserTransportInput(SESSION, OPTIONS, TRANSPORT_DEPENDENCIES);
        expect(constructed.connectionId).toEqual({ status: 'observed', value: '00000000-0000-0000-0000-000000000052' });
        expect(constructed.creation.newConnectionRequestId()).not.toBe('00000000-0000-0000-0000-000000000052');
    });

    it('keeps identity-source failure as evidence while constructing the normal carrier inputs', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const source = vi.spyOn(crypto, 'randomUUID').mockImplementationOnce(() => {
            throw new Error('identity unavailable');
        });
        onTestFinished(() => source.mockRestore());
        const constructed = createBrowserTransportInput(SESSION, OPTIONS, TRANSPORT_DEPENDENCIES);
        expect(constructed.connectionId).toEqual({ status: 'unavailable', reason: 'identity-source-failed' });
        expect(constructed.clientData).toEqual({ clientId: 'client-1', sessionId: 'session-1', isOnline: true });
        expect(constructed.options).toBe(OPTIONS);
    });

    it('gives the connect\'s lanes the tab\'s record of what it handed as this session alone reads it', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const handOvers = new BrowserMessageHandOvers();
        const handed = { senderId: 'peer-1', msgId: 'message-1' };
        handOvers.toSessionHandOvers('session-before').noteHanded(handed);

        const constructed = createBrowserTransportInput(SESSION, { ...OPTIONS, appHandOvers: handOvers }, TRANSPORT_DEPENDENCIES);
        constructed.appHandOvers.noteHanded({ senderId: 'peer-1', msgId: 'message-2' });

        expect(constructed.appHandOvers.isHanded(handed)).toBe(false);
        expect(handOvers.toSessionHandOvers(SESSION.sessionId).isHanded({ senderId: 'peer-1', msgId: 'message-2' })).toBe(true);
    });
});

describe('the one volatile bound a browser session hands its carriers (D74)', () => {
    it('gives the inbound pair, the WS client, the RTC overlay and the middleware the same budget and provider', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const qboxEngine = new InboxOutboxEngine();
        onTestFinished(() => qboxEngine.stop());
        const input = createBrowserTransportInput(SESSION, OPTIONS, TRANSPORT_DEPENDENCIES);

        const ws = toBrowserWebSocketQueueBoxInput(input, {
            qboxEngine,
            socket: new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort()),
            ownWsConnectionGeneration: { readKnown: () => undefined },
            serverPeerId: 'server'
        });
        const rtc = toRtcOverlayMulticastManagerInput(input, {
            qboxEngine,
            webRtcConnectionService: createConnectionService(),
            replacedLayoutOverlapMs: 15_000
        });

        const { budget, qosProvider } = input.volatileBound;
        expect(input.inboundVolatileStores.budget).toBe(budget);
        expect(ws.outboundVolatileStores).toBe(input.outboundVolatileStores.wsClient);
        expect(ws.outboundVolatileStores.budget).toBe(budget);
        expect(ws.inboundVolatileStores).toBe(input.inboundVolatileStores);
        expect(ws.qosProvider).toBe(qosProvider);
        expect(rtc.volatileStores).toBe(input.outboundVolatileStores.rtcOverlay);
        expect(rtc.volatileStores.budget).toBe(budget);
        // Both carriers' volatile pairs are built here, over the connect's one memory backend (ruling 10).
        expect(rtc.volatileStores.workQueue).toBe(ws.outboundVolatileStores.workQueue);
        expect(rtc.qosProvider).toBe(qosProvider);
        // The carriers stand in with a ledger of their own, which the session's must replace.
        expect(toBrowserMiddleware(input, createDefaultApiMiddlewareTestDouble().middleware).volatileBudget).toBe(budget);
    });

    it('bounds the budget by the limits the session reads', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const { budget } = createBrowserTransportInput(SESSION, OPTIONS, TRANSPORT_DEPENDENCIES).volatileBound;
        const nowMs = Date.now();

        const admissions = [1, 2, 3, 4].map((index) =>
            budget.tryAdmit({ msgId: `sent-${index}`, bytes: 1, deadlineAtMs: nowMs + 30_000, nowMs, trackKey: undefined }).left !== undefined
        );

        expect(admissions).toEqual([false, false, false, true]);
    });
});

describe('the one ordered-track ledger a browser session hands its carriers (R1)', () => {
    it('gives the WS client and the RTC overlay the same ledger, and the middleware the figures it charges', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const qboxEngine = new InboxOutboxEngine();
        onTestFinished(() => qboxEngine.stop());
        const limits = { sendsPerSecond: 1, burst: 1 };
        const input = createBrowserTransportInput(
            SESSION,
            { ...OPTIONS, readOrderedTrackRateLimits: () => limits },
            TRANSPORT_DEPENDENCIES
        );

        const ws = toBrowserWebSocketQueueBoxInput(input, {
            qboxEngine,
            socket: new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort()),
            ownWsConnectionGeneration: { readKnown: () => undefined },
            serverPeerId: 'server'
        });
        const rtc = toRtcOverlayMulticastManagerInput(input, {
            qboxEngine,
            webRtcConnectionService: createConnectionService(),
            replacedLayoutOverlapMs: 15_000
        });

        expect(ws.orderedTrackRate).toBe(input.orderedTrackRate);
        expect(rtc.orderedTrackRate).toBe(input.orderedTrackRate);
        expect(input.orderedTrackRate.limits).toBe(limits);
        expect(toBrowserMiddleware(input, createDefaultApiMiddlewareTestDouble().middleware).orderedTrackRate.limits)
            .toBe(limits);
    });
});

describe('the ordering counters a connect keeps beside its inbound diagnostics port', () => {
    it('hands the WS client the counting tee over the session\'s port and the middleware its report', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const qboxEngine = new InboxOutboxEngine();
        onTestFinished(() => qboxEngine.stop());
        const forwarded: ALInboundRuntimeDiagnosticsEvent[] = [];
        const input = createBrowserTransportInput(
            SESSION,
            { ...OPTIONS, diagnosticsPorts: toRallarDiagnosticsPorts({ inboundDiagnostics: (event) => forwarded.push(event) }) },
            TRANSPORT_DEPENDENCIES
        );
        const ws = toBrowserWebSocketQueueBoxInput(input, {
            qboxEngine,
            socket: new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort()),
            ownWsConnectionGeneration: { readKnown: () => undefined },
            serverPeerId: 'server'
        });
        const middleware = toBrowserMiddleware(input, createDefaultApiMiddlewareTestDouble().middleware);
        const event: ALInboundRuntimeDiagnosticsEvent = {
            kind: 'ordering-position',
            workerId: 'worker-1',
            trackKey: 'track-a',
            seq: 1,
            priorSeq: 0,
            status: 'entered',
            carrier: 'ws',
            traceId: 'trace-1',
            corrId: 'corr-1'
        };

        ws.inboundDiagnostics?.(event);

        expect(forwarded).toEqual([event]);
        expect(middleware.orderingCounters.readReport()).toEqual({ entered: 1, omitted: 0, witnessed: 0, beforeEntry: 0 });
    });
});

describe('the congestion episodes a connect measures across its diagnostics and settlement ports', () => {
    it('hands both carriers the measuring tee over the session\'s ports and the middleware its report', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const qboxEngine = new InboxOutboxEngine();
        onTestFinished(() => qboxEngine.stop());
        const forwardedDiagnostics: string[] = [];
        const forwardedSettlements: string[] = [];
        const input = createBrowserTransportInput(
            SESSION,
            {
                ...OPTIONS,
                diagnosticsPorts: toRallarDiagnosticsPorts({
                    outboundDiagnostics: (event) => forwardedDiagnostics.push(event.kind)
                }),
                deliverySettlements: {
                    ws: (settlement) => forwardedSettlements.push(`ws ${settlement.kind}`),
                    rtc: (settlement) => forwardedSettlements.push(`rtc ${settlement.kind}`)
                }
            },
            TRANSPORT_DEPENDENCIES
        );
        const ws = toBrowserWebSocketQueueBoxInput(input, {
            qboxEngine,
            socket: new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort()),
            ownWsConnectionGeneration: { readKnown: () => undefined },
            serverPeerId: 'server'
        });
        const middleware = toBrowserMiddleware(input, createDefaultApiMiddlewareTestDouble().middleware);
        const trace = { traceId: 'trace-1', corrId: 'corr-1' };

        ws.outboundDiagnostics?.({
            kind: 'congestion',
            carrier: 'ws',
            cause: 'backpressured',
            action: 'defer',
            priority: 5,
            msgId: 'm1',
            atMs: 1_000,
            ...trace
        });
        // The dispatch reports its hand-overs through the middleware's sink, which is the same tee.
        middleware.outboundDiagnostics({ kind: 'rtc-queued-bytes-high-water', queuedBytes: 1 });
        ws.outboundSettlements?.({
            kind: 'attempt-settled',
            msgId: 'm1',
            traceId: 'trace-1',
            carrier: 'ws',
            lane: 'volatile',
            atMs: 1_075,
            attemptId: 'attempt-2',
            outcome: 'sent',
            submissionAttempted: true,
            detail: undefined,
            willRetry: false
        });

        expect(forwardedDiagnostics).toEqual(['congestion', 'rtc-queued-bytes-high-water']);
        expect(forwardedSettlements).toEqual(['ws attempt-settled']);
        expect(middleware.congestionEpisodes.readReport()).toMatchObject({
            openEpisodes: 0,
            unrecordedSamples: 0,
            durationMs: { count: 1, sum: 75 }
        });
    });
});

describe('the link estimates a connect measures in front of its congestion episodes', () => {
    it('times a receipt on the connect\'s monotonic clock and hands every event on to the episodes and the session', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const qboxEngine = new InboxOutboxEngine();
        onTestFinished(() => qboxEngine.stop());
        const forwarded: string[] = [];
        let monotonicMs = 0;
        const input = createBrowserTransportInput(
            SESSION,
            {
                ...OPTIONS,
                diagnosticsPorts: toRallarDiagnosticsPorts({
                    outboundDiagnostics: (event) => forwarded.push(`diagnostic ${event.kind}`)
                }),
                deliverySettlements: {
                    ws: (settlement) => forwarded.push(`ws ${settlement.kind}`),
                    rtc: (settlement) => forwarded.push(`rtc ${settlement.kind}`)
                }
            },
            { ...TRANSPORT_DEPENDENCIES, nowMonotonicMs: () => monotonicMs }
        );
        const ws = toBrowserWebSocketQueueBoxInput(input, {
            qboxEngine,
            socket: new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort()),
            ownWsConnectionGeneration: { readKnown: () => undefined },
            serverPeerId: 'server'
        });
        const middleware = toBrowserMiddleware(input, createDefaultApiMiddlewareTestDouble().middleware);
        const stamp = { msgId: 'm1', traceId: 'trace-1', carrier: 'ws' as const, lane: 'volatile' as const };
        const attemptId = toALOutboundEffectId(['send', 'm1', 'immediate', 'initial', 0, 'fingerprint']);

        ws.outboundSettlements?.({ kind: 'attempt-started', ...stamp, atMs: 5_000, attemptId });
        middleware.outboundDiagnostics({
            kind: 'congestion',
            carrier: 'ws',
            cause: 'backpressured',
            action: 'defer',
            priority: 5,
            msgId: 'm1',
            atMs: 5_000,
            traceId: 'trace-1',
            corrId: 'corr-1'
        });
        monotonicMs = 100;
        ws.outboundSettlements?.({
            kind: 'attempt-settled',
            ...stamp,
            atMs: 5_040,
            attemptId,
            outcome: 'sent',
            submissionAttempted: true,
            detail: undefined,
            willRetry: false
        });
        monotonicMs = 180;
        ws.outboundSettlements?.({
            kind: 'acknowledgement',
            ...stamp,
            // The server-clock stamp stepped back across a renewal; the estimate reads the monotonic clock alone.
            atMs: 4_900,
            mode: 'receiver',
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['peer-a'],
            confirmedRecipientPeerIds: ['peer-a'],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: true
        });
        monotonicMs = 200;

        expect(forwarded).toEqual(['ws attempt-started', 'diagnostic congestion', 'ws attempt-settled', 'ws acknowledgement']);
        expect(middleware.congestionEpisodes.readReport()).toMatchObject({ openEpisodes: 0, durationMs: { count: 1, sum: 40 } });
        expect(middleware.linkEstimates.readReport()).toMatchObject({
            ws: {
                receiptLatency: { receiver: { meanMs: 80, sampleCount: 1, lastSampleAgeMs: 20 }, hop: undefined },
                backpressure: { firstSends: 1, deferredFirstSends: 1 }
            },
            rtc: { receiptLatency: [] },
            openMessages: 0,
            unrecordedSamples: 0
        });
    });
});

describe('the durable work claim a connect hands its carriers', () => {
    it('gives the WS client and the RTC overlay the connect\'s claim', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const qboxEngine = new InboxOutboxEngine();
        onTestFinished(() => qboxEngine.stop());
        const input = createBrowserTransportInput(SESSION, OPTIONS, TRANSPORT_DEPENDENCIES);

        const ws = toBrowserWebSocketQueueBoxInput(input, {
            qboxEngine,
            socket: new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort()),
            ownWsConnectionGeneration: { readKnown: () => undefined },
            serverPeerId: 'server'
        });
        const rtc = toRtcOverlayMulticastManagerInput(input, {
            qboxEngine,
            webRtcConnectionService: createConnectionService(),
            replacedLayoutOverlapMs: 15_000
        });

        expect(ws.durableWorkOwnership).toBe(OPTIONS.durableWorkOwnership);
        expect(rtc.durableWorkOwnership).toBe(OPTIONS.durableWorkOwnership);
    });
});

describe('the transport faults a connect hands its RTC overlay', () => {
    it('gives the RTC overlay the session\'s transport fault port, which its data channels decide frames by', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const qboxEngine = new InboxOutboxEngine();
        onTestFinished(() => qboxEngine.stop());
        const input = createBrowserTransportInput(SESSION, OPTIONS, TRANSPORT_DEPENDENCIES);

        const rtc = toRtcOverlayMulticastManagerInput(input, {
            qboxEngine,
            webRtcConnectionService: createConnectionService(),
            replacedLayoutOverlapMs: 15_000
        });

        expect(rtc.faultPort).toBe(OPTIONS.diagnosticsPorts.transportFaultPort);
    });
});

describe('the page key a connect hands its RTC overlay', () => {
    it('gives the RTC overlay the page\'s awaited key, which its granted legs sign by', async () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const qboxEngine = new InboxOutboxEngine();
        onTestFinished(() => qboxEngine.stop());
        const publicationCrypto = await createAvailablePublicationCryptoFixture();
        const input = createBrowserTransportInput(SESSION, OPTIONS, { ...TRANSPORT_DEPENDENCIES, publicationCrypto });

        const rtc = toRtcOverlayMulticastManagerInput(input, {
            qboxEngine,
            webRtcConnectionService: createConnectionService(),
            replacedLayoutOverlapMs: 15_000
        });

        expect(rtc.publicationCrypto).toBe(publicationCrypto);
    });

    it('gives the RTC overlay the page\'s one verifier, the tab\'s held tokens and the session\'s principal', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const qboxEngine = new InboxOutboxEngine();
        onTestFinished(() => qboxEngine.stop());
        const input = createBrowserTransportInput(SESSION, OPTIONS, TRANSPORT_DEPENDENCIES);

        const rtc = toRtcOverlayMulticastManagerInput(input, {
            qboxEngine,
            webRtcConnectionService: createConnectionService(),
            replacedLayoutOverlapMs: 15_000
        });

        expect(rtc.publicationVerifier).toBe(KEYLESS_PUBLICATION_VERIFIER);
        expect(rtc.topicSubscriptions).toBe(OPTIONS.topicSubscriptions);
        expect(rtc.selfPrincipalId).toBe(SESSION.clientId);
    });
});

describe('the checkpoint stores a connect hands its carriers', () => {
    it('gives the WS client and the RTC overlay each the checkpoint pair of its own store', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const qboxEngine = new InboxOutboxEngine();
        onTestFinished(() => qboxEngine.stop());
        const input = createBrowserTransportInput(SESSION, OPTIONS, TRANSPORT_DEPENDENCIES);
        onTestFinished(() => {
            input.checkpointStores.wsClient.checkpoint.dispose();
            input.checkpointStores.rtcOverlay.checkpoint.dispose();
        });

        const ws = toBrowserWebSocketQueueBoxInput(input, {
            qboxEngine,
            socket: new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort()),
            ownWsConnectionGeneration: { readKnown: () => undefined },
            serverPeerId: 'server'
        });
        const rtc = toRtcOverlayMulticastManagerInput(input, {
            qboxEngine,
            webRtcConnectionService: createConnectionService(),
            replacedLayoutOverlapMs: 15_000
        });

        expect(ws.checkpointStores).toBe(input.checkpointStores.wsClient);
        expect(rtc.checkpointStores).toBe(input.checkpointStores.rtcOverlay);
        expect(ws.checkpointStores.admissionStore.namespace).toBe(
            'browser:browser-ws-client-checkpoint:session-1:outbound:admission'
        );
        expect(rtc.checkpointStores.admissionStore.namespace).toBe(
            'browser:browser-rtc-overlay-checkpoint:session-1:outbound:admission'
        );
    });
});

function toHeldOfferEnvelope(senderId: string, offerId: string, connectionGeneration = 1): ALMessage {
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: newALEventRoute('rtc', SESSION.sessionId),
        toPeerId: SESSION.sessionId,
        typeId: 'rtc',
        resource: {
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: senderId,
            toId: SESSION.sessionId,
            sessionId: senderId,
            token: 'test-token',
            signalType: 'Offer',
            offerId,
            connectionGeneration,
            payload: { description: { type: 'offer', sdp: `${offerId}-sdp` }, candidate: null }
        }
    });
    return { ...message, id: { ...message.id, msgId: offerId } };
}

function createConnectionService(): WebRtcConnectionService {
    return new WebRtcConnectionService({
        send: async () => undefined,
        connect: async () => undefined
    }, {
        sessionId: SESSION.sessionId,
        token: 'test-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
        dataChannelName: 'test',
        rtcSignalingTopicId: 'rtc-signaling'
    }, {
        faultPort: createPassThroughTransportFaultPort(),
        createOfferId: new DeterministicRtcOfferIds().createOfferId,
        nowEpochMs: () => Date.now(),
        timers: createDefaultTimers(),
        readServerExpiryEpochMs: () => Date.now(),
        firstConnectionGeneration: Date.now(),
        peerAdmission: UNGATED_TEST_PEER_ADMISSION
    });
}

describe('the room a connect\'s RTC signals name', () => {
    it.each([
        { connection: 'the default scope', scope: undefined },
        { connection: 'the scope it is given', scope: { applicationId: 'app-1', workspaceId: 'workspace-1' } }
    ])('is a room of $connection that holds the peer, and a peer only a room of another scope holds is sent none', async ({ scope }) => {
        const nativeRuntime = installNativeRtcRuntime();
        onTestFinished(() => nativeRuntime.dispose());
        const { connected } = await connectWithCarrierDoubles({ ...OPTIONS, scope }, NO_DECLARATIONS);
        const { webSocketQueueBox, webRtcGroupManager } = connected.middleware;
        const sent = vi.spyOn(webSocketQueueBox, 'enqueueOutboxIfAbsent');
        const ownRoom = { ...(scope ?? defaultStateScope()), groupId: 'own-room' };
        await enterRoom(webRtcGroupManager, { ...ownRoom, workspaceId: 'other', groupId: 'other-room' }, ['room-peer', 'other-peer']);
        await enterRoom(webRtcGroupManager, ownRoom, ['room-peer']);

        await webSocketQueueBox.acceptIncomingMessage(toHeldOfferEnvelope('room-peer', 'held-offer'));
        const otherOffer = toHeldOfferEnvelope('other-peer', 'held-offer');
        await webSocketQueueBox.acceptIncomingMessage({ ...otherOffer, id: { ...otherOffer.id, msgId: 'other-offer' } });

        const readSentTargets = () => sent.mock.calls.map(([message]) => message.targets);
        await vi.waitFor(() => {
            expect(readSentTargets()).toContainEqual({ mode: 'unicast', toPeerId: 'room-peer', groupRef: ownRoom });
        }, { timeout: 2_000 });
        expect(readSentTargets()).not.toContainEqual(expect.objectContaining({ toPeerId: 'other-peer' }));
    });
});

/** Puts the page in the room with the peers, under an accepted layout that connects it to each of them. */
async function enterRoom(manager: WebRtcGroupManager, room: GroupRef, peerIds: readonly string[]): Promise<void> {
    const accepted = createAcceptedGroupSnapshotFixture([SESSION.sessionId, ...peerIds]);
    const snapshot = { ...accepted, group: { ...accepted.group, ...room } };
    groupStateSnapshotsRepository.setGroupStateSnapshot(snapshot);
    overlaysRepository.setAcceptedOverlayById(toScopedOverlayId(room), createAcceptedOverlayFixture(snapshot, 1, peerIds));
    await manager.acceptGroupUpdate(snapshot);
}

describe('the publication stage limits a connect hands its middleware (D477)', () => {
    it('gives the middleware the limits the session reads when the connect begins', () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const limits = { ...AL_PUBLICATION_STAGE_LIMITS, maxStagedValues: 2 };
        const input = createBrowserTransportInput(
            SESSION,
            { ...OPTIONS, readPublicationStageLimits: () => limits },
            TRANSPORT_DEPENDENCIES
        );

        expect(toBrowserMiddleware(input, createDefaultApiMiddlewareTestDouble().middleware).publicationStageLimits)
            .toBe(limits);
    });
});

describe('the page publication crypto stays off the public middleware', () => {
    it('keeps the awaited page crypto on the transport input and out of the middleware the advanced facade returns', async () => {
        configureBrowserALRuntimeStores(SESSION.sessionId, { scope: defaultStateScope(), diagnosticsPorts: OPTIONS.diagnosticsPorts });
        const publicationCrypto = await createAvailablePublicationCryptoFixture();
        const input = createBrowserTransportInput(SESSION, OPTIONS, { ...TRANSPORT_DEPENDENCIES, publicationCrypto });

        expect(input.publicationCrypto).toBe(publicationCrypto);
        expect(toBrowserMiddleware(input, createDefaultApiMiddlewareTestDouble().middleware))
            .not.toHaveProperty('publicationCrypto');
        expectTypeOf<ReturnType<RallarFacade['advanced']['middleware']>['middleware']>()
            .not.toHaveProperty('publicationCrypto');
    });
});

describe('failed browser startup owns acquired transport completion', () => {
    it('preserves the real WS connection Error when the startup reporting sink throws and joins acquired engine work', async () => {
        const failure = new Error('initial WS connection');
        const sinkFailure = new Error('startup reporting sink');
        const gate = Promise.withResolvers<void>();
        const entered = Promise.withResolvers<void>();
        let readFinished = false;
        let acquiredEngine: InboxOutboxEngine | undefined;
        let completed = false;
        onTestFinished(async () => {
            gate.resolve();
            if (acquiredEngine) {
                await acquiredEngine.stop();
            }
            vi.restoreAllMocks();
        });
        vi.spyOn(console, 'error').mockImplementation(() => {
            throw sinkFailure;
        });
        vi.spyOn(connectionHttp, 'readApiConfig').mockResolvedValue({
            serverPeerId: 'server',
            apiBaseUrl: 'http://test',
            wsBaseUrl: 'ws://test',
            endpoints: { createWs: '/ws' },
            rtcReplacedLayoutOverlapMs: 15_000,
            wsTopicPolicy: NO_DECLARATIONS
        });
        const original = wsClientFactory.createDefaultWsQueueBoxClientService;
        vi.spyOn(wsClientFactory, 'createDefaultWsQueueBoxClientService').mockImplementation((input) => {
            if (!input.queueEngine) {
                throw new Error('Browser startup must supply its owned queue engine');
            }
            acquiredEngine = input.queueEngine;
            input.queueEngine.includeTask('initial-connect-readiness', {
                name: 'initial-connect-readiness',
                maxConcurrency: () => 1,
                ongoingTasks: [],
                runnable: () => {},
                isWork: async () => {
                    entered.resolve();
                    await gate.promise;
                    readFinished = true;
                    return false;
                }
            });
            void input.queueEngine.runOnce();
            return original(input);
        });
        vi.spyOn(JsonWebSocketClient.prototype, 'connect').mockImplementation(async () => {
            await entered.promise;
            throw failure;
        });
        const outcome = initialiseMiddleware(SESSION, 'rtc', OPTIONS).catch((error) => {
            completed = true;
            return error;
        });
        await entered.promise;
        await new Promise<void>((resolve) => setImmediate(resolve));
        try {
            expect(completed).toBe(false);
            expect(readFinished).toBe(false);
        }
        finally {
            gate.resolve();
        }
        expect(await outcome).toBe(failure);
        expect(readFinished).toBe(true);
    });

    it.each((['rtc-request', 'state', 'heartbeat'] as const).flatMap((boundary) => ['records', 'throws'].map((reporting) => ({ boundary, reporting }))))(
        'joins acquired WS and engine work after $boundary fails and cleanup reporting $reporting',
        async ({ boundary, reporting }) => {
            const failure = new Error(`startup-${boundary}`);
            const reported = vi.spyOn(console, 'error').mockImplementation(() => {
                if (reporting === 'throws') {
                    throw new Error('reporting failed');
                }
            });
            const cleanupFailure = new Error('secondary socket cleanup failure');
            const gate = Promise.withResolvers<void>();
            const entered = Promise.withResolvers<void>();
            const failed = Promise.withResolvers<void>();
            let completed = false;
            let readFinished = false;
            let acquired: { engine: InboxOutboxEngine; close: () => Promise<void>; } | undefined;
            onTestFinished(async () => {
                gate.resolve();
                if (acquired) {
                    await Promise.allSettled([acquired.close(), acquired.engine.stop()]);
                }
                vi.restoreAllMocks();
            });
            configureFailedStartup(boundary, failure, failed.resolve);
            const socketClosed = vi.fn();
            vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockImplementation(async (input) => {
                const service = createDefaultWsQueueBoxClientService({
                    onOrderingSkip: () => {},
                    qosProvider: {},
                    sessionId: input.clientData.sessionId,
                    serverPeerId: input.serverPeerId,
                    socket: input.socket,
                    queueEngine: input.qboxEngine,
                    outbox: new InMemoryQueueBox(),
                    inboundStores: input.inboundStores
                });
                vi.spyOn(input.socket, 'close').mockImplementation(() => {
                    socketClosed();
                    throw cleanupFailure;
                });
                acquired = { engine: input.qboxEngine, close: () => service.close() };
                input.qboxEngine.includeTask('startup-readiness', {
                    name: 'startup-readiness',
                    maxConcurrency: () => 1,
                    ongoingTasks: [],
                    runnable: () => {},
                    isWork: async () => {
                        entered.resolve();
                        await gate.promise;
                        readFinished = true;
                        return false;
                    }
                });
                void input.qboxEngine.runOnce();
                await entered.promise;
                return service;
            });
            const initialization = initialiseMiddleware(SESSION, 'rtc', OPTIONS);
            const rejection = initialization.catch((error) => {
                completed = true;
                return error;
            });
            await failed.promise;
            await new Promise<void>((resolve) => setImmediate(resolve));
            try {
                expect(readFinished).toBe(false);
                expect(completed, 'Startup failure escaped before acquired engine completion').toBe(false);
                expect(socketClosed).toHaveBeenCalledOnce();
            }
            finally {
                gate.resolve();
            }
            expect(await rejection).toBe(failure);
            expect(reported).toHaveBeenCalledWith(
                expect.any(String),
                expect.objectContaining({
                    errors: [expect.objectContaining({ errors: [cleanupFailure] })]
                })
            );
            expect(readFinished).toBe(true);
        }
    );
});

function configureFailedStartup(
    boundary: 'rtc-request' | 'state' | 'heartbeat',
    failure: Error,
    failed: () => void
): void {
    const reject = async () => {
        failed();
        throw failure;
    };
    vi.spyOn(connectionHttp, 'readApiConfig').mockResolvedValue({
        serverPeerId: 'server',
        apiBaseUrl: 'http://test',
        wsBaseUrl: 'ws://test',
        endpoints: { createWs: '/ws' },
        rtcReplacedLayoutOverlapMs: 15_000,
        wsTopicPolicy: NO_DECLARATIONS
    });
    const ice = vi.spyOn(connectionHttp, 'readIceCandidates');
    if (boundary === 'rtc-request') {
        ice.mockImplementation(reject);
        return;
    }
    ice.mockResolvedValue({ iceServers: [], expiresAtEpochMs: 1000 });
    const service = createConnectionService();
    const capture = createBrowserRtcCapture({
        configuration: OPTIONS.rtcCaptureConfiguration,
        connectionId: { status: 'observed', value: 'startup' },
        record: () => {},
        nowEpochMs: () => 1
    });
    onTestFinished(() => service.disposeNativeObservations());
    const middleware =
        createDefaultApiMiddlewareTestDouble({ middleware: { rtcRxStreamer: { onRttMeasurementDo: () => {}, setRttReportingPeerIds: () => {} } } }).middleware;
    vi.spyOn(rtcEngine, 'initialiseRtcConnectionService').mockResolvedValue({ webRtcConnectionService: service, rtcCaptureReceipt: capture.receipt });
    vi.spyOn(rtcEngine, 'initialiseRtcOverlayMulticastManager').mockReturnValue(middleware.webRtcOverlayMulticastManager);
    vi.spyOn(rtcEngine, 'initialiseRtcRxStreamer').mockReturnValue(middleware.rtcRxStreamer);
    vi.spyOn(WebRtcGroupManager.prototype, 'startReconcileWakes').mockImplementation(() => {});
    vi.spyOn(browserStateCacheLifecycle, 'initialise').mockImplementation(() => {});
    const refresh = vi.spyOn(stateSnapshots, 'refreshStateSnapshots');
    if (boundary === 'state') {
        refresh.mockImplementation(reject);
        return;
    }
    refresh.mockResolvedValue({ clients: [], groups: [] });
    vi.spyOn(browserStateCacheLifecycle, 'hydrate').mockResolvedValue();
    vi.spyOn(heartbeat, 'initHeartbeat').mockImplementation(reject);
}

describe('the topic policy a connect reads from /api/config (A7)', () => {
    const policy: RallarServerWsTopicPolicy = {
        ...NO_DECLARATIONS,
        topics: [{ topicId: 'room.granted-feed', participation: 'granted', fanout: 'outbox' }]
    };

    it('keeps the advertised policy on the connect\'s middleware', async () => {
        const { connected } = await connectWithCarrierDoubles(OPTIONS, policy);

        expect(connected.middleware.wsTopicPolicy).toBe(policy);
    });

    it('gives the RTC overlay a granted reader that follows the connect\'s advertised policy alone', async () => {
        const { grantedTopics } = (await connectWithCarrierDoubles(OPTIONS, policy)).overlayInput;
        const roomRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };

        expect(grantedTopics.isGrantedTopic(roomRef, 'room.granted-feed')).toBe(true);
        expect(grantedTopics.isGrantedTopic(undefined, 'room.granted-feed')).toBe(true);
        expect(grantedTopics.isGrantedTopic(roomRef, 'room.members-feed')).toBe(false);
    });
});

interface ConnectedOverCarrierDoubles {
    readonly connected: BrowserConnectedMiddleware;
    /** What the connect built its RTC overlay from. */
    readonly overlayInput: rtcEngine.InitialiseRtcOverlayMulticastManagerInput;
    readonly queueBoxInput: websocketFactory.CreateBrowserWebSocketQueueBox.Input;
    readonly rxStreamerInput: rtcEngine.InitialiseRtcRxStreamerInput;
}

/** A connect that succeeds over carrier doubles and the given advertised policy; the test's end closes it. */
interface ConnectedWithNeighbours {
    readonly connected: Awaited<ReturnType<typeof initialiseMiddleware>>;
    /** The neighbours that the page has reported as dead, in order. */
    readonly reportedPeerIds: readonly string[];
    /** The first native channel of the lane that the page judges a link by. */
    lane(peerId: string): SimulatedNativeRtcDataChannel;
    /** The page adopts an accepted layout of its room that names these neighbours. */
    adoptLayout(neighbourPeerIds: readonly string[]): Promise<void>;
}

/** A connected page, on fake time, that has dialled these neighbours of its layout; none of their lanes is open yet. */
async function connectWithNeighbours(peerIds: readonly string[]): Promise<ConnectedWithNeighbours> {
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
        vi.useRealTimers();
    });
    const nativeRuntime = installNativeRtcRuntime();
    onTestFinished(() => nativeRuntime.dispose());
    const room = createAcceptedGroupSnapshotFixture([SESSION.sessionId, ...peerIds]);
    const { connected } = await connectWithCarrierDoubles({ ...OPTIONS, scope: room.group }, NO_DECLARATIONS);
    const { webRtcConnectionService, webRtcGroupManager, webSocketQueueBox } = connected.middleware;
    const reportedPeerIds: string[] = [];
    webSocketQueueBox.socket.ws = new AnsweringServerDouble().openSocket();
    vi.spyOn(webSocketQueueBox, 'sendLive').mockImplementation((message) => {
        if (message.route.topicId === AppTopics.rtcDeadLink) {
            reportedPeerIds.push(decodeRtcDeadLinkReportRequest(JSON.parse(message.payload.resource)).reportedSessionId);
        }
        return 'sent';
    });
    groupStateSnapshotsRepository.setGroupStateSnapshot(room);
    let layoutVersion = 1;
    overlaysRepository.setAcceptedOverlayById(toScopedOverlayId(room.group), createAcceptedOverlayFixture(room, layoutVersion, peerIds));
    await webRtcGroupManager.acceptGroupUpdate(room);
    return {
        connected,
        reportedPeerIds,
        lane: (peerId) => {
            const connection = webRtcConnectionService.readPeer(peerId)!.connection.status.pc;
            return nativeRuntime.createdConnections.find((native) => native === connection)!.channels[0]!;
        },
        adoptLayout: async (neighbourPeerIds) => {
            layoutVersion += 1;
            overlaysRepository.setAcceptedOverlayById(
                toScopedOverlayId(room.group),
                createAcceptedOverlayFixture(room, layoutVersion, neighbourPeerIds)
            );
            await webRtcGroupManager.notifyOverlayTopologyChanged();
        }
    };
}

async function connectWithCarrierDoubles(
    options: BrowserConnectOptions,
    wsTopicPolicy: RallarServerWsTopicPolicy
): Promise<ConnectedOverCarrierDoubles> {
    configureTestCacheRepositories();
    let acquired: { engine: InboxOutboxEngine; close: () => Promise<void>; } | undefined;
    onTestFinished(async () => {
        if (acquired) {
            await Promise.allSettled([acquired.close(), acquired.engine.stop()]);
        }
        vi.restoreAllMocks();
    });
    const doubles = createDefaultApiMiddlewareTestDouble({
        middleware: { rtcRxStreamer: { onRttMeasurementDo: () => {}, setRttReportingPeerIds: () => {} } }
    }).middleware;
    vi.spyOn(connectionHttp, 'readApiConfig').mockResolvedValue({
        serverPeerId: 'server',
        apiBaseUrl: 'http://test',
        wsBaseUrl: 'ws://test',
        endpoints: { createWs: '/ws' },
        rtcReplacedLayoutOverlapMs: 15_000,
        wsTopicPolicy
    });
    vi.spyOn(connectionHttp, 'readIceCandidates').mockResolvedValue({ iceServers: [], expiresAtEpochMs: Date.now() + 600_000 });
    vi.spyOn(JsonWebSocketClient.prototype, 'connect').mockResolvedValue();
    const queueBoxFactory = vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockImplementation(async (input) => {
        const queueBox = createDefaultWsQueueBoxClientService({
            onOrderingSkip: () => {},
            qosProvider: {},
            sessionId: input.clientData.sessionId,
            serverPeerId: input.serverPeerId,
            socket: input.socket,
            queueEngine: input.qboxEngine,
            outbox: new InMemoryQueueBox(),
            inboundStores: input.inboundStores,
            inboundVolatileStores: input.inboundVolatileStores,
            inboundDiagnostics: input.inboundDiagnostics
        });
        acquired = { engine: input.qboxEngine, close: () => queueBox.close() };
        input.qboxEngine.start();
        return queueBox;
    });
    const overlay = vi.spyOn(rtcEngine, 'initialiseRtcOverlayMulticastManager')
        .mockReturnValue(doubles.webRtcOverlayMulticastManager);
    const rxStreamer = vi.spyOn(rtcEngine, 'initialiseRtcRxStreamer').mockReturnValue(doubles.rtcRxStreamer);
    vi.spyOn(browserStateCacheLifecycle, 'initialise').mockImplementation(() => {});
    vi.spyOn(browserStateCacheLifecycle, 'hydrate').mockResolvedValue();
    vi.spyOn(stateSnapshots, 'refreshStateSnapshots').mockResolvedValue({ clients: [], groups: [] });
    vi.spyOn(heartbeat, 'initHeartbeat').mockResolvedValue(doubles.heartbeat);

    const connected = await initialiseMiddleware(SESSION, 'rtc', options);
    onTestFinished(() => connected.serverClock.close());
    return {
        connected,
        overlayInput: overlay.mock.calls[0][0],
        queueBoxInput: queueBoxFactory.mock.calls[0][0],
        rxStreamerInput: rxStreamer.mock.calls[0][0]
    };
}
