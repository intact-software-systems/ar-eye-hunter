import { vi } from 'vitest';

import { ALInboundStoreCounts } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/al-inbound-store-counts.ts';
import {
    createBlackBoxRallarCongestionCounters,
    type BlackBoxRallarCongestionCounters
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-congestion-counters.ts';
import {
    type BlackBoxBrowserAuthDependency,
    type BlackBoxBrowserCrdtDependency,
    type BlackBoxBrowserDeliveriesDependency,
    type BlackBoxBrowserDiagnosticsDependency,
    type BlackBoxBrowserDirectorDependency,
    type BlackBoxBrowserMessagesDependency,
    type BlackBoxBrowserPeersDependency,
    type BlackBoxBrowserProductSocketDependency,
    type BlackBoxBrowserRallarRuntimeDependency,
    type BlackBoxBrowserRealtimeDependency,
    type BlackBoxBrowserRoomsDependency,
    type BlackBoxBrowserRtcDependency,
    type BlackBoxBrowserWsDependency
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/browser-rallar-runtime-composition.ts';
import type { BlackBoxProductSocketAction } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { BROWSER_DELIVERY_RETENTION } from '@shared-web/browser/composition/browser-delivery-composition.ts';
import {
    toRallarDiagnosticsPorts,
    type RallarDiagnosticsPorts
} from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import type {
    RallarMessageHandle,
    RallarMessageListener,
    RallarMessagePayload,
    RallarRoomMessageChannelDefinition,
    RallarTopicSubscription,
    RallarTopicSubscriptionStatus,
    RallarTypedMessageChannel,
    RallarTypedMessageSendOptions,
    RallarTypedPayloadListener
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesUsage } from '@shared-web/browser/messages/rallar-message-operations.ts';
import { normalizeRallarMessageSelector } from '@shared-web/browser/messages/rallar-message-selectors.ts';
import type { RallarScopedOperationOptions } from '@shared-web/browser/rallar-connection-facade.ts';
import type {
    RallarCrdtDocument,
    RallarCrdtOpenOptions
} from '@shared-web/browser/rallar-crdt.ts';
import type { RallarRealtimeListener } from '@shared-web/browser/rallar-realtime-facade.ts';
import type { RallarRoomTransportStatus } from '@shared-web/browser/rallar-rtc-facade.ts';
import type { RallarRoomFormation } from '@shared-web/browser/rooms/formation/rallar-room-formation-contracts.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { createALInboundOrderingCounters } from '@shared/alm/inbound/admission/al-inbound-ordering-counters.ts';
import { AL_ORDERED_TRACK_RATE_LIMITS } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import { toIdleALOutboundCongestionEpisodeFigures } from '@shared/alm/outbound/congestion/al-outbound-congestion-episodes.ts';
import { toIdleALOutboundPublicationStageReport } from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';
import type { RallarCrdtJsonValue, RallarCrdtOperationBatch } from '@shared/crdt/mod.ts';
import {
    createCountingIndexedDbOperationObserver,
    type CountingIndexedDbOperationObserver
} from '@shared/persistence/indexed-db-operation-observer.ts';
import {
    createScriptedStorageFaultPort,
    type ScriptedStorageFaultPort
} from '@shared/persistence/storage-fault-port.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    createScriptedTransportFaultPort,
    type ScriptedTransportFaultPort
} from '@shared/transport-faults/transport-fault-port.ts';

import {
    createSignallingPageReload,
    type SignallingPageReload
} from '../../shared-web/page-reload/page-reload-fixtures.ts';
import { IDLE_RALLAR_EDGE_ORDER_USAGE } from '../idle-rallar-edge-order-usage.ts';

export interface BrowserRuntimeFacadeRecords {
    readonly configurationWrites: Array<Parameters<BlackBoxBrowserRallarRuntimeDependency['configure']>[0]>;
    readonly defaultWrites: Array<Parameters<BlackBoxBrowserRallarRuntimeDependency['setDefaults']>[0]>;
    readonly loginAttempts: Array<Parameters<BlackBoxBrowserAuthDependency['login']>>;
    readonly registrationAttempts: Array<Parameters<BlackBoxBrowserAuthDependency['registerAndLogin']>>;
    readonly logoutAttempts: Array<Parameters<BlackBoxBrowserAuthDependency['logout']>>;
    restoreCount: number;
    readonly connectionAttempts: Array<Parameters<BlackBoxBrowserRallarRuntimeDependency['connect']>>;
    disconnectCount: number;
    wsLifecycleUnsubscribeCount: number;
    rtcLifecycleUnsubscribeCount: number;
    readonly roomStateRefreshes: Array<[GroupRef, RallarScopedOperationOptions]>;
    readonly roomJoins: Array<Parameters<BlackBoxBrowserRoomsDependency['join']>>;
    readonly roomLeaves: Array<Parameters<BlackBoxBrowserRoomsDependency['leave']>>;
    readonly realtimeSubscriptions: Array<[
        Parameters<BlackBoxBrowserRealtimeDependency['onJson']>[0],
        RallarRealtimeListener<never>
    ]>;
    realtimeUnsubscribeCount: number;
    readonly realtimeSends: Array<Parameters<BlackBoxBrowserRealtimeDependency['sendJson']>>;
    readonly rtcMessageSubscriptions: Array<[
        Parameters<BlackBoxBrowserMessagesDependency['rtc']['onMessage']>[0],
        RallarMessageListener<RallarMessagePayload>
    ]>;
    rtcMessageUnsubscribeCount: number;
    readonly rtcMessageSends: Array<Parameters<BlackBoxBrowserMessagesDependency['rtc']['send']>>;
    readonly wsMessageSubscriptions: Array<[
        Parameters<BlackBoxBrowserMessagesDependency['ws']['onMessage']>[0],
        RallarMessageListener<RallarMessagePayload>
    ]>;
    wsMessageUnsubscribeCount: number;
    readonly wsMessageSends: Array<Parameters<BlackBoxBrowserMessagesDependency['ws']['send']>>;
    readonly typedChannelOpens: RallarRoomMessageChannelDefinition[];
    readonly typedSends: Array<[
        RallarMessagePayload,
        RallarTypedMessageSendOptions<RallarMessagePayload> | undefined
    ]>;
    readonly typedWsListeners: Array<RallarTypedPayloadListener<RallarMessagePayload>>;
    readonly typedRtcListeners: Array<RallarTypedPayloadListener<RallarMessagePayload>>;
    /** Each granted channel `subscribe(listener)`'s listener, which the product calls for either carrier's copy. */
    readonly typedSubscribeListeners: Array<RallarTypedPayloadListener<RallarMessagePayload>>;
    typedUnsubscribeCount: number;
    readonly rtcDiagnosticsReads: Array<Parameters<BlackBoxBrowserRtcDependency['diagnostics']>>;
    readonly rtcRoomWaits: Array<Parameters<BlackBoxBrowserRtcDependency['waitForRoom']>>;
    readonly crdtOpens: Array<Parameters<BlackBoxBrowserCrdtDependency['open']>>;
    readonly directorAppointments: Array<Parameters<BlackBoxBrowserDirectorDependency['appoint']>>;
    readonly cancelledMessageIds: string[];
    /** Each product-socket action in the order the page took it. */
    readonly productSocketActions: BlackBoxProductSocketAction[];
}

export const facadeRecords: BrowserRuntimeFacadeRecords = {
    configurationWrites: [],
    defaultWrites: [],
    loginAttempts: [],
    registrationAttempts: [],
    logoutAttempts: [],
    restoreCount: 0,
    connectionAttempts: [],
    disconnectCount: 0,
    wsLifecycleUnsubscribeCount: 0,
    rtcLifecycleUnsubscribeCount: 0,
    roomStateRefreshes: [],
    roomJoins: [],
    roomLeaves: [],
    realtimeSubscriptions: [],
    realtimeUnsubscribeCount: 0,
    realtimeSends: [],
    rtcMessageSubscriptions: [],
    rtcMessageUnsubscribeCount: 0,
    rtcMessageSends: [],
    wsMessageSubscriptions: [],
    wsMessageUnsubscribeCount: 0,
    wsMessageSends: [],
    typedChannelOpens: [],
    typedSends: [],
    typedWsListeners: [],
    typedRtcListeners: [],
    typedSubscribeListeners: [],
    typedUnsubscribeCount: 0,
    rtcDiagnosticsReads: [],
    rtcRoomWaits: [],
    crdtOpens: [],
    directorAppointments: [],
    cancelledMessageIds: [],
    productSocketActions: []
};

const QUEUED_ADMISSION: ALDeliveryAdmissionVerdict = { kind: 'admitted', durable: true, queuedAttempts: 1 };

/** The ledger of a connected session that holds nothing, at the production limits. */
const IDLE_SESSION_REPORT: RallarMessagesUsage = {
    usage: { admissions: 0, bytes: 0, oldestAgeMs: 0, tracks: 0 },
    own: { admissions: 0, bytes: 0 },
    inbound: { admissions: 0, bytes: 0 },
    limits: AL_VOLATILE_SESSION_LIMITS,
    overloaded: false,
    repliesHeld: 0,
    replyWaitsOpen: 0,
    publication: toIdleALOutboundPublicationStageReport(AL_PUBLICATION_STAGE_LIMITS),
    ordering: createALInboundOrderingCounters(),
    congestionEpisodes: toIdleALOutboundCongestionEpisodeFigures(),
    edgeOrder: IDLE_RALLAR_EDGE_ORDER_USAGE,
    orderedTrackRate: AL_ORDERED_TRACK_RATE_LIMITS
};

export const facadeSession: AuthSession = {
    clientId: 'client-1',
    accessToken: 'access-token-1',
    username: 'alice',
    sessionId: 'session-1',
    expiresAtEpochMs: Date.now() + 60_000
};

export const facadeBehavior = {
    configure: vi.fn<BlackBoxBrowserRallarRuntimeDependency['configure']>(),
    setDefaults: vi.fn<BlackBoxBrowserRallarRuntimeDependency['setDefaults']>(),
    login: vi.fn<BlackBoxBrowserAuthDependency['login']>(),
    registerAndLogin: vi.fn<BlackBoxBrowserAuthDependency['registerAndLogin']>(),
    logout: vi.fn<BlackBoxBrowserAuthDependency['logout']>(),
    restore: vi.fn<BlackBoxBrowserAuthDependency['restore']>(),
    connect: vi.fn<(options?: RallarScopedOperationOptions) => Promise<void>>(),
    disconnect: vi.fn<BlackBoxBrowserRallarRuntimeDependency['disconnect']>(),
    isConnected: vi.fn<BlackBoxBrowserRallarRuntimeDependency['isConnected']>(),
    readUsage: vi.fn<BlackBoxBrowserMessagesDependency['readUsage']>(),
    readLinkEstimateDiagnostics: vi.fn<BlackBoxBrowserMessagesDependency['readLinkEstimateDiagnostics']>(),
    onOrderingTrackBreak: vi.fn<BlackBoxBrowserMessagesDependency['onOrderingTrackBreak']>(),
    roomStateRefresh: vi.fn<BlackBoxBrowserRallarRuntimeDependency['refreshRoomState']>(),
    hasRoomSnapshot: vi.fn<BlackBoxBrowserRallarRuntimeDependency['hasRoomSnapshot']>(),
    roomJoin: vi.fn<BlackBoxBrowserRoomsDependency['join']>(),
    roomLeave: vi.fn<BlackBoxBrowserRoomsDependency['leave']>(),
    roomFormation: vi.fn<BlackBoxBrowserRoomsDependency['formation']>(),
    realtimeHealth: vi.fn<BlackBoxBrowserRealtimeDependency['health']>(),
    realtimeSend: vi.fn<BlackBoxBrowserRealtimeDependency['sendJson']>(),
    realtimeOnJson: vi.fn<
        (
            laneId: Parameters<BlackBoxBrowserRealtimeDependency['onJson']>[0],
            listener: RallarRealtimeListener<never>
        ) => () => void
    >(),
    rtcStatus: vi.fn<BlackBoxBrowserRtcDependency['status']>(),
    rtcOnStatus: vi.fn<BlackBoxBrowserRtcDependency['onStatus']>(),
    rtcRoomStatus: vi.fn<BlackBoxBrowserRtcDependency['roomStatus']>(),
    rtcWaitForRoom: vi.fn<BlackBoxBrowserRtcDependency['waitForRoom']>(),
    rtcOnLifecycle: vi.fn<BlackBoxBrowserRtcDependency['onLifecycle']>(),
    wsOnLifecycle: vi.fn<BlackBoxBrowserWsDependency['onLifecycle']>(),
    rtcDiagnostics: vi.fn<BlackBoxBrowserRtcDependency['diagnostics']>(),
    rtcMessageSend: vi.fn<BlackBoxBrowserMessagesDependency['rtc']['send']>(),
    rtcMessageOnMessage: vi.fn<
        (
            selector: Parameters<BlackBoxBrowserMessagesDependency['rtc']['onMessage']>[0],
            listener: RallarMessageListener<RallarMessagePayload>
        ) => () => void
    >(),
    wsMessageSend: vi.fn<BlackBoxBrowserMessagesDependency['ws']['send']>(),
    wsMessageOnMessage: vi.fn<
        (
            selector: Parameters<BlackBoxBrowserMessagesDependency['ws']['onMessage']>[0],
            listener: RallarMessageListener<RallarMessagePayload>
        ) => () => void
    >(),
    /** The product's own check of a channel definition, which throws its validation error before any send. */
    typedChannelOpen: vi.fn<(definition: RallarRoomMessageChannelDefinition) => void>(),
    typedSend: vi.fn<
        (
            payload: RallarMessagePayload,
            options: RallarTypedMessageSendOptions<RallarMessagePayload> | undefined
        ) => Promise<RallarMessageHandle>
    >(),
    crdtOpen: vi.fn<BlackBoxBrowserCrdtDependency['open']>(),
    directorAppoint: vi.fn<BlackBoxBrowserDirectorDependency['appoint']>(),
    directorResign: vi.fn<BlackBoxBrowserDirectorDependency['resign']>(),
    directorStatus: vi.fn<BlackBoxBrowserDirectorDependency['status']>(),
    directorCreateRelay: vi.fn<BlackBoxBrowserDirectorDependency['createRelay']>(),
    replayCapturedMessage: vi.fn<BlackBoxBrowserDeliveriesDependency['replayCapturedMessage']>(),
    submitRawControl: vi.fn<BlackBoxBrowserDeliveriesDependency['submitRawControl']>(),
    resolveRoomSendFence: vi.fn<BlackBoxBrowserDeliveriesDependency['resolveRoomSendFence']>(),
    serverPeerId: vi.fn<BlackBoxBrowserPeersDependency['serverPeerId']>(),
    getRoomSnapshot: vi.fn<BlackBoxBrowserPeersDependency['getRoomSnapshot']>(),
    getRoomSessions: vi.fn<BlackBoxBrowserPeersDependency['getRoomSessions']>(),
    getRoomLeaderSessionId: vi.fn<BlackBoxBrowserPeersDependency['getRoomLeaderSessionId']>(),
    /** The status the server's first answer settles a new token to. */
    typedSubscribeAnswer: vi.fn<() => RallarTopicSubscriptionStatus>(),
    readConnectionGenerationId: vi.fn<BlackBoxBrowserProductSocketDependency['readConnectionGenerationId']>()
};

let connectState: ReturnType<BlackBoxBrowserRallarRuntimeDependency['status']> = 'idle';
let connectedDiagnosticsPorts: RallarDiagnosticsPorts | undefined;

const auth: BlackBoxBrowserAuthDependency = {
    login: async (request, options) => {
        facadeRecords.loginAttempts.push([request, options]);
        return await facadeBehavior.login(request, options);
    },
    registerAndLogin: async (request, options) => {
        facadeRecords.registrationAttempts.push([request, options]);
        return await facadeBehavior.registerAndLogin(request, options);
    },
    logout: async (options) => {
        facadeRecords.logoutAttempts.push([options]);
        try {
            await facadeBehavior.logout(options);
        }
        finally {
            connectState = 'idle';
            connectedDiagnosticsPorts = undefined;
        }
    },
    restore: () => {
        facadeRecords.restoreCount += 1;
        return facadeBehavior.restore();
    }
};

const rooms: BlackBoxBrowserRoomsDependency = {
    join: async (room, options) => {
        facadeRecords.roomJoins.push([room, options]);
        return await facadeBehavior.roomJoin(room, options);
    },
    leave: async (input) => {
        facadeRecords.roomLeaves.push([input]);
        return await facadeBehavior.roomLeave(input);
    },
    formation: (room) => facadeBehavior.roomFormation(room)
};

const realtime: BlackBoxBrowserRealtimeDependency = {
    sendJson: async (input) => {
        facadeRecords.realtimeSends.push([input]);
        return await facadeBehavior.realtimeSend(input);
    },
    onJson: (laneId, listener) => {
        facadeRecords.realtimeSubscriptions.push([laneId, listener]);
        const unsubscribe = facadeBehavior.realtimeOnJson(laneId, listener);
        return () => {
            facadeRecords.realtimeUnsubscribeCount += 1;
            unsubscribe();
        };
    },
    health: (options) => facadeBehavior.realtimeHealth(options)
};

const messages: BlackBoxBrowserMessagesDependency = {
    room: <T>(
        definition: RallarRoomMessageChannelDefinition
    ): RallarTypedMessageChannel<T> => {
        facadeRecords.typedChannelOpens.push(definition);
        facadeBehavior.typedChannelOpen(definition);
        return createTypedChannelTestDouble<T>();
    },
    rtc: {
        send: async (input) => {
            facadeRecords.rtcMessageSends.push([input]);
            return await facadeBehavior.rtcMessageSend(input);
        },
        onMessage: (selector, listener) => {
            // The product rule: RTC inbox callbacks are registered per typeId on the rx streamer.
            if (!normalizeRallarMessageSelector(selector).typeId) {
                throw new Error('RTC message subscriptions require a typeId.');
            }
            const recordedListener = toRecordedMessageListener(listener);
            facadeRecords.rtcMessageSubscriptions.push([selector, recordedListener]);
            const unsubscribe = facadeBehavior.rtcMessageOnMessage(
                selector,
                recordedListener
            );
            return () => {
                facadeRecords.rtcMessageUnsubscribeCount += 1;
                unsubscribe();
            };
        }
    },
    ws: {
        send: async (input) => {
            facadeRecords.wsMessageSends.push([input]);
            return await facadeBehavior.wsMessageSend(input);
        },
        onMessage: (selector, listener) => {
            const recordedListener = toRecordedMessageListener(listener);
            facadeRecords.wsMessageSubscriptions.push([selector, recordedListener]);
            const unsubscribe = facadeBehavior.wsMessageOnMessage(
                selector,
                recordedListener
            );
            return () => {
                facadeRecords.wsMessageUnsubscribeCount += 1;
                unsubscribe();
            };
        }
    },
    readUsage: () => facadeBehavior.readUsage(),
    readLinkEstimateDiagnostics: () => facadeBehavior.readLinkEstimateDiagnostics(),
    onOrderingTrackBreak: (listener) => facadeBehavior.onOrderingTrackBreak(listener)
};

const rtc: BlackBoxBrowserRtcDependency = {
    onLifecycle: (listener, options) => facadeBehavior.rtcOnLifecycle(listener, options),
    onStatus: (listener, options) => facadeBehavior.rtcOnStatus(listener, options),
    roomStatus: (room, options) => facadeBehavior.rtcRoomStatus(room, options),
    waitForRoom: async (room, options) => {
        facadeRecords.rtcRoomWaits.push([room, options]);
        return await facadeBehavior.rtcWaitForRoom(room, options);
    },
    status: (options) => facadeBehavior.rtcStatus(options),
    diagnostics: async (options) => {
        facadeRecords.rtcDiagnosticsReads.push([options]);
        return await facadeBehavior.rtcDiagnostics(options);
    }
};

const ws: BlackBoxBrowserWsDependency = {
    onLifecycle: (listener, options) => facadeBehavior.wsOnLifecycle(listener, options),
    status: () => ({
        connectState: 'idle',
        readyState: 'closed',
        isOpen: false,
        reconnecting: false,
        reconnectEnabled: false,
        reconnectAttempts: 0,
        maxReconnectAttempts: 0,
        reconnectExhausted: false
    })
};

const crdt: BlackBoxBrowserCrdtDependency = {
    open: openCrdtDocument
};

const director: BlackBoxBrowserDirectorDependency = {
    appoint: async (room, options) => {
        facadeRecords.directorAppointments.push([room, options]);
        return await facadeBehavior.directorAppoint(room, options);
    },
    resign: async (room, options) => await facadeBehavior.directorResign(room, options),
    status: (room, options) => facadeBehavior.directorStatus(room, options),
    createRelay: facadeBehavior.directorCreateRelay
};

let scriptedFaults = createScriptedTransportFaultPort();
let countingStorage = createCountingIndexedDbOperationObserver();
let scriptedStorageFaults = createScriptedStorageFaultPort();
let congestionCounters = createBlackBoxRallarCongestionCounters();
let inboundStoreCounts = new ALInboundStoreCounts();
/** Replaced per test: a runtime subscribes for its page's life, and a test's page ends with it. */
let pageReloadSignals = createSignallingPageReload();

/** Signals every runtime of the current test, as the page's reload state signals its connects' facade. */
export const facadePageReload: Pick<SignallingPageReload, 'signal'> = {
    signal: (signal) => pageReloadSignals.signal(signal)
};
let deliveryRegistry = createFacadeDeliveryRegistry();
let deliverySequence = 0;

const deliveries: BlackBoxBrowserDeliveriesDependency = {
    getHandle: (msgId) => deliveryRegistry.getHandle(msgId),
    replayCapturedMessage: async (replay) => await facadeBehavior.replayCapturedMessage(replay),
    submitRawControl: async (control, traceId) => await facadeBehavior.submitRawControl(control, traceId),
    resolveRoomSendFence: (roomRef) => facadeBehavior.resolveRoomSendFence(roomRef)
};

const peers: BlackBoxBrowserPeersDependency = {
    serverPeerId: () => facadeBehavior.serverPeerId(),
    session: () => facadeSession,
    getRoomSnapshot: (roomRef) => facadeBehavior.getRoomSnapshot(roomRef),
    getRoomSessions: (roomRef) => facadeBehavior.getRoomSessions(roomRef),
    getRoomLeaderSessionId: (roomRef) => facadeBehavior.getRoomLeaderSessionId(roomRef)
};

/** The one session registry the facade's senders open handles in and the harness reads them back from. */
export function getFacadeDeliveryRegistry(): BrowserRallarDeliveryRegistry {
    return deliveryRegistry;
}

const productSocket: BlackBoxBrowserProductSocketDependency = {
    close: () => {
        facadeRecords.productSocketActions.push('close');
    },
    reopen: async () => {
        facadeRecords.productSocketActions.push('reopen');
    },
    withholdReceived: (withholdReceived) => {
        facadeRecords.productSocketActions.push({ withholdReceived });
    },
    receiveAll: () => {
        facadeRecords.productSocketActions.push('receive-all');
    },
    isWithheld: () => false,
    readConnectionGenerationId: async () => await facadeBehavior.readConnectionGenerationId()
};

const diagnostics: BlackBoxBrowserDiagnosticsDependency = {
    get faults(): ScriptedTransportFaultPort {
        return scriptedFaults;
    },
    get storage(): CountingIndexedDbOperationObserver {
        return countingStorage;
    },
    get storageFaults(): ScriptedStorageFaultPort {
        return scriptedStorageFaults;
    },
    get congestion(): BlackBoxRallarCongestionCounters {
        return congestionCounters;
    },
    get inboundStoreCounts(): ALInboundStoreCounts {
        return inboundStoreCounts;
    }
};

export const rallarFacadeTestDouble: BlackBoxBrowserRallarRuntimeDependency = {
    rtcCapture: () => undefined,
    readRtcMessageNacks: async () => [],
    configure: (config) => {
        facadeRecords.configurationWrites.push(config);
        facadeBehavior.configure(config);
    },
    setDefaults: (defaults) => {
        facadeRecords.defaultWrites.push(defaults);
        facadeBehavior.setDefaults(defaults);
    },
    connect: async (options) => {
        facadeRecords.connectionAttempts.push([options]);
        const diagnosticsPorts = connectedDiagnosticsPorts ??
            toRallarDiagnosticsPorts(facadeRecords.defaultWrites.at(-1)?.diagnosticsPorts);
        connectState = 'connecting';
        try {
            await facadeBehavior.connect(options);
            connectState = 'connected';
            connectedDiagnosticsPorts = diagnosticsPorts;
        }
        catch (error) {
            connectState = 'idle';
            throw error;
        }
        return Object.freeze<BlackBoxBrowserRallarRuntimeDependency.ConnectCompletion>({
            rtcCapture: { status: 'unavailable', reason: 'absent' },
            diagnosticsPorts,
            captureOwnershipFailure: () => undefined
        });
    },
    disconnect: async () => {
        facadeRecords.disconnectCount += 1;
        try {
            await facadeBehavior.disconnect();
        }
        finally {
            connectState = 'idle';
            connectedDiagnosticsPorts = undefined;
        }
    },
    refreshRoomState: async (roomRef, options) => {
        facadeRecords.roomStateRefreshes.push([roomRef, options]);
        await facadeBehavior.roomStateRefresh(roomRef, options);
    },
    hasRoomSnapshot: (roomRef) => facadeBehavior.hasRoomSnapshot(roomRef),
    status: () => connectState,
    isConnected: () => facadeBehavior.isConnected(),
    session: () => facadeSession,
    auth,
    rooms,
    realtime,
    messages,
    rtc,
    ws,
    crdt,
    director,
    diagnostics,
    pageReload: {
        state: () => pageReloadSignals.state(),
        onSignal: (listener) => pageReloadSignals.onSignal(listener)
    },
    deliveries,
    peers,
    productSocket
};

export function resetBrowserRuntimeFacadeTestDouble(): void {
    vi.resetAllMocks();
    connectState = 'idle';
    connectedDiagnosticsPorts = undefined;
    clearRecords();
    scriptedFaults = createScriptedTransportFaultPort();
    countingStorage = createCountingIndexedDbOperationObserver();
    scriptedStorageFaults = createScriptedStorageFaultPort();
    congestionCounters = createBlackBoxRallarCongestionCounters();
    inboundStoreCounts = new ALInboundStoreCounts();
    pageReloadSignals = createSignallingPageReload();
    deliveryRegistry = createFacadeDeliveryRegistry();
    facadeBehavior.login.mockResolvedValue(facadeSession);
    facadeBehavior.registerAndLogin.mockResolvedValue(facadeSession);
    facadeBehavior.logout.mockResolvedValue(undefined);
    facadeBehavior.restore.mockReturnValue(undefined);
    facadeBehavior.connect.mockResolvedValue(undefined);
    facadeBehavior.disconnect.mockResolvedValue(undefined);
    facadeBehavior.isConnected.mockReturnValue(true);
    facadeBehavior.readUsage.mockReturnValue(IDLE_SESSION_REPORT);
    facadeBehavior.readLinkEstimateDiagnostics.mockImplementation(() => {
        throw new Error('The test states no link estimates.');
    });
    facadeBehavior.onOrderingTrackBreak.mockImplementation(() => () => {});
    facadeBehavior.typedSubscribeAnswer.mockReturnValue('active');
    facadeBehavior.readConnectionGenerationId.mockResolvedValue('generation-1');
    facadeBehavior.roomStateRefresh.mockResolvedValue(undefined);
    facadeBehavior.roomJoin.mockResolvedValue(undefined);
    facadeBehavior.roomLeave.mockResolvedValue(undefined);
    // The runtime installs the formation diagnostics on every room-scoped connect, so the double
    // answers with a handle that holds no room and subscribes to nothing.
    facadeBehavior.roomFormation.mockImplementation(() => createIdleRoomFormation());
    facadeBehavior.rtcOnStatus.mockImplementation(() => () => {});
    facadeBehavior.rtcRoomStatus.mockImplementation(() => createIdleRoomTransportStatus());
    facadeBehavior.rtcWaitForRoom.mockImplementation(async () => createIdleRoomTransportStatus());
    facadeBehavior.realtimeHealth.mockReturnValue([]);
    facadeBehavior.rtcOnLifecycle.mockImplementation((listener, options) => {
        if (options?.emitCurrent) {
            void listener({ kind: 'snapshot', atEpochMs: 123, status: rtc.status() });
        }
        return () => {
            facadeRecords.rtcLifecycleUnsubscribeCount += 1;
        };
    });
    facadeBehavior.wsOnLifecycle.mockImplementation((listener, options) => {
        if (options?.emitCurrent) {
            void listener({ kind: 'snapshot', atEpochMs: 123, status: ws.status() });
        }
        return () => {
            facadeRecords.wsLifecycleUnsubscribeCount += 1;
        };
    });
    facadeBehavior.realtimeSend.mockResolvedValue([]);
    facadeBehavior.realtimeOnJson.mockReturnValue(() => undefined);
    facadeBehavior.rtcMessageSend.mockImplementation(async () => openFacadeDelivery('rtc', QUEUED_ADMISSION));
    facadeBehavior.rtcMessageOnMessage.mockReturnValue(() => undefined);
    facadeBehavior.wsMessageSend.mockImplementation(async () => openFacadeDelivery('ws', QUEUED_ADMISSION));
    facadeBehavior.wsMessageOnMessage.mockReturnValue(() => undefined);
    facadeBehavior.typedSend.mockImplementation(async () => openFacadeDelivery('ws', QUEUED_ADMISSION));
    facadeBehavior.replayCapturedMessage.mockResolvedValue(QUEUED_ADMISSION);
}

/** Opens a handle the way the facade's sender would, in the registry the harness reads back from. */
export function openFacadeDelivery(
    carrier: ALDeliveryCarrier,
    verdict: ALDeliveryAdmissionVerdict | undefined
): RallarMessageHandle {
    deliverySequence += 1;
    const handle = deliveryRegistry.open({
        message: {
            id: {
                v: 4,
                msgId: `facade-message-${deliverySequence}`,
                ts: Date.now(),
                senderId: 'client-1',
                traceId: 'trace-browser-runtime-facade-test-double'
            },
            route: { topicId: 'room.alm-conformance', contextId: 'room-1', resourceId: 'room-1' },
            payload: { typeId: 'alm.conformance', contentType: 'application/json', resource: '{}' },
            delivery: { ack: 'receiver', reliability: 'at-least-once' }
        },
        carrier,
        readDeadlineEpochMs: Date.now
    });
    if (verdict) {
        deliveryRegistry.record({
            kind: 'admission',
            msgId: handle.msgId,
            carrier,
            atMs: Date.now(),
            verdict,
            trackedReceiptAlgo: handle.lifecycle().receiptAlgo,
            traceId: 'trace-browser-runtime-facade-test-double'
        });
    }
    return handle;
}

/** A presence entry of room-1 whose lease runs a minute past now, unless the case states its own. */
export function toRoomRosterSession(
    sessionId: string,
    lease: Readonly<{ status?: 'active' | 'disconnected'; expiresAtEpochMs?: number; principalId?: string; }> = {}
): GroupPresenceSession {
    const nowMs = Date.now();
    const entry = {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId: 'room-1',
        sessionId,
        // Hosted agents may all log in as one user, so by default the principal never tells two sessions apart.
        principalId: lease.principalId ?? 'client-1',
        generationId: `${sessionId}-generation`,
        connectionGenerationId: `${sessionId}-ws-generation`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: 1,
        connectedAtEpochMs: nowMs - 5_000,
        lastHeartbeatAtEpochMs: nowMs - 1_000,
        expiresAtEpochMs: lease.expiresAtEpochMs ?? nowMs + 60_000
    };
    return lease.status === 'disconnected'
        ? {
            ...entry,
            status: 'disconnected',
            disconnectedAtEpochMs: nowMs - 500,
            disconnectReason: 'closed'
        }
        : { ...entry, status: 'active', disconnectedAtEpochMs: null, disconnectReason: null };
}

/** The session registry's own bounds, driven by the faked clock. */
function createFacadeDeliveryRegistry(): BrowserRallarDeliveryRegistry {
    return new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: () => Date.now(),
        ...BROWSER_DELIVERY_RETENTION,
        cancel: (msgId) => {
            facadeRecords.cancelledMessageIds.push(msgId);
        }
    });
}

function clearRecords(): void {
    for (
        const entries of [
            facadeRecords.configurationWrites,
            facadeRecords.defaultWrites,
            facadeRecords.loginAttempts,
            facadeRecords.registrationAttempts,
            facadeRecords.logoutAttempts,
            facadeRecords.connectionAttempts,
            facadeRecords.roomStateRefreshes,
            facadeRecords.roomJoins,
            facadeRecords.roomLeaves,
            facadeRecords.realtimeSubscriptions,
            facadeRecords.realtimeSends,
            facadeRecords.rtcMessageSubscriptions,
            facadeRecords.rtcMessageSends,
            facadeRecords.wsMessageSubscriptions,
            facadeRecords.wsMessageSends,
            facadeRecords.typedChannelOpens,
            facadeRecords.typedSends,
            facadeRecords.typedWsListeners,
            facadeRecords.typedRtcListeners,
            facadeRecords.typedSubscribeListeners,
            facadeRecords.rtcDiagnosticsReads,
            facadeRecords.rtcRoomWaits,
            facadeRecords.crdtOpens,
            facadeRecords.directorAppointments,
            facadeRecords.cancelledMessageIds,
            facadeRecords.productSocketActions
        ]
    ) {
        entries.length = 0;
    }
    facadeRecords.restoreCount = 0;
    facadeRecords.disconnectCount = 0;
    facadeRecords.wsLifecycleUnsubscribeCount = 0;
    facadeRecords.rtcLifecycleUnsubscribeCount = 0;
    facadeRecords.realtimeUnsubscribeCount = 0;
    facadeRecords.rtcMessageUnsubscribeCount = 0;
    facadeRecords.wsMessageUnsubscribeCount = 0;
    facadeRecords.typedUnsubscribeCount = 0;
}

function createTypedChannelTestDouble<T>(): RallarTypedMessageChannel<T> {
    const unsupported = (): never => {
        throw new Error(
            'The facade test double only drives typed channel send and subscribe.'
        );
    };
    return {
        send: async (payload, options) => {
            const recordedPayload = toRecordedPayload(payload);
            facadeRecords.typedSends.push([recordedPayload, options]);
            return await facadeBehavior.typedSend(recordedPayload, options);
        },
        sendRtc: unsupported,
        sendWs: unsupported,
        onWs: (listener) => {
            facadeRecords.typedWsListeners.push(
                listener as RallarTypedPayloadListener<RallarMessagePayload>
            );
            return () => {
                facadeRecords.typedUnsubscribeCount += 1;
            };
        },
        onRtc: (listener) => {
            facadeRecords.typedRtcListeners.push(
                listener as RallarTypedPayloadListener<RallarMessagePayload>
            );
            return () => {
                facadeRecords.typedUnsubscribeCount += 1;
            };
        },
        subscribe: (listener) => {
            facadeRecords.typedSubscribeListeners.push(listener as RallarTypedPayloadListener<RallarMessagePayload>);
            return createTopicSubscriptionTestDouble(facadeBehavior.typedSubscribeAnswer());
        }
    };
}

/** A token the server answered at once; its release lapses it, as the product owner's does. */
function createTopicSubscriptionTestDouble(answer: RallarTopicSubscriptionStatus): RallarTopicSubscription {
    let status = answer;
    return {
        status: () => status,
        wait: async () => status,
        unsubscribe: async () => {
            status = 'lapsed';
        }
    };
}

async function openCrdtDocument<TValue extends RallarCrdtJsonValue, TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch>(
    name: string,
    options?: RallarCrdtOpenOptions<TValue, TPayload>
): Promise<RallarCrdtDocument<TValue, TPayload>> {
    facadeRecords.crdtOpens.push([name, options]);
    // Vitest's mock erases the SDK method's generic result; the fixture supplies this document's matching schema.
    return await facadeBehavior.crdtOpen(name, options) as RallarCrdtDocument<TValue, TPayload>;
}

function toRecordedPayload<T>(payload: T): RallarMessagePayload {
    if (payload === null) {
        return null;
    }
    if (
        typeof payload === 'object' || typeof payload === 'string' ||
        typeof payload === 'number' || typeof payload === 'boolean'
    ) {
        return payload;
    }
    throw new Error('The facade test double records JSON-compatible message payloads only.');
}

function toRecordedMessageListener<T>(
    listener: RallarMessageListener<T>
): RallarMessageListener<RallarMessagePayload> {
    return listener as RallarMessageListener<RallarMessagePayload>;
}

function createIdleRoomFormation(): RallarRoomFormation {
    const unsupported = (): never => {
        throw new Error('The facade test double does not drive room formation.');
    };
    return {
        roomRef: {
            applicationId: 'app',
            workspaceId: 'workspace',
            groupId: 'room'
        },
        status: () => undefined,
        readView: unsupported,
        plan: unsupported,
        connect: unsupported,
        activate: unsupported,
        reconfigure: unsupported,
        pause: unsupported,
        resume: unsupported,
        reset: unsupported,
        start: unsupported,
        waitForStage: unsupported,
        waitForCondition: unsupported,
        waitForLayout: unsupported,
        onChange: () => () => {},
        onLayout: () => () => {}
    };
}

function createIdleRoomTransportStatus(): RallarRoomTransportStatus {
    return {
        ws: ws.status(),
        rtc: {
            desired: false,
            mode: 'off',
            state: 'off',
            desiredPeerIds: [],
            knownPeerIds: [],
            activePeerIds: [],
            readyPeerIds: [],
            failedPeerIds: [],
            peers: [],
            laneId: 'lane'
        }
    };
}
