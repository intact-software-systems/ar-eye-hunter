import { resolveBrowserRtcOverlayALOutboundRuntimeStores } from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { readBrowserPageLifecycle } from '@shared-web/browser/al-runtime/browser-page-lifecycle-flush.ts';
import {
    type BrowserMessagingComposition,
    type BrowserRealtimeCoreComposition
} from '@shared-web/browser/composition/browser-communication-composition.ts';
import { browserDeliveryComposition } from '@shared-web/browser/composition/browser-delivery-composition.ts';
import {
    registerBrowserDeliveryLifecycle,
    registerBrowserStateLifecycle,
    registerBrowserTransportLifecycle
} from '@shared-web/browser/composition/browser-lifecycle-composition.ts';
import {
    createBrowserDirectorComposition,
    createBrowserRoomsComposition,
    type BrowserDirectorComposition,
    type BrowserRoomsComposition
} from '@shared-web/browser/composition/browser-product-composition.ts';
import {
    createDefaultBrowserRuntimeFoundation,
    type BrowserRuntimeFoundation,
    type BrowserStateComposition,
    type BrowserStateEventComposition
} from '@shared-web/browser/composition/browser-runtime-composition.ts';
import {
    createBrowserCrdtComposition,
    type BrowserCrdtComposition,
    type BrowserSessionCoreComposition
} from '@shared-web/browser/composition/browser-session-composition.ts';
import { createBrowserParticipantCore } from '@shared-web/browser/composition/create-browser-participant-core.ts';
import type { RallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { BrowserRallarCrdtFacade } from '@shared-web/browser/crdt/create-rallar-crdt-facade.ts';
import type {
    RallarDirectorFacade,
    RallarDirectorRelayConfig,
    RallarDirectorRelayHandle
} from '@shared-web/browser/director/rallar-director-facade.ts';
import type { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import type { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import type { RallarMessagePayload } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import type { RallarPageReloadFacade } from '@shared-web/browser/page-reload/rallar-page-reload-facade.ts';
import type {
    RallarConnectionOperations
} from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarAuthFacade } from '@shared-web/browser/rallar-core.ts';
import type {
    RallarRealtimeFacade,
    RallarWsFacade
} from '@shared-web/browser/rallar-realtime-facade.ts';
import type { RallarRtcFacade } from '@shared-web/browser/rallar-rtc-facade.ts';
import type { BrowserRallarRooms } from '@shared-web/browser/rooms/browser-rallar-rooms.ts';
import type { RallarRoomFormation } from '@shared-web/browser/rooms/formation/rallar-room-formation-contracts.ts';
import type { RoomSendFence } from '@shared-web/browser/rooms/room-state-store.ts';
import type { ALNackPayload } from '@shared/al-contracts/al-control.ts';
import type { ALPublicationStageLimits } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOrderedTrackRateLimits } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALVolatileSessionLimits } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { resolveRallarGroupLeaderSessionId } from '@shared/api/group-director.ts';
import type { GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import {
    createCountingIndexedDbOperationObserver,
    type CountingIndexedDbOperationObserver
} from '@shared/persistence/indexed-db-operation-observer.ts';
import {
    createScriptedStorageFaultPort,
    type ScriptedStorageFaultPort
} from '@shared/persistence/storage-fault-port.ts';
import {
    createScriptedTransportFaultPort,
    type ScriptedTransportFaultPort
} from '@shared/transport-faults/transport-fault-port.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';

import { ALInboundStoreCounts } from './al-inbound-store-counts.ts';
import {
    createBlackBoxRallarCongestionCounters,
    type BlackBoxRallarCongestionCounters
} from './black-box-rallar-congestion-counters.ts';
import type {
    BlackBoxRallarControlSubmitInput,
    BlackBoxRallarDirectorOutputRecord
} from './black-box-rallar-operation-contracts.ts';
import {
    createProductSocketReceiveFault,
    type ProductSocketReceiveFault
} from './connection/product-socket-receive-fault.ts';
import {
    replayBlackBoxCapturedMessage,
    type BlackBoxCapturedMessageReplay
} from './messaging/replay-black-box-captured-message.ts';
import { submitBlackBoxRawControl, type SubmitBlackBoxRawControl } from './messaging/submit-black-box-raw-control.ts';
import {
    refreshBlackBoxBrowserRoomState,
    type BlackBoxRoomStateRefreshOptions
} from './refresh-black-box-browser-room-state.ts';

export namespace BlackBoxBrowserRallarRuntimeDependency {
    export interface ConnectCompletion {
        readonly rtcCapture: RtcSignalingDiagnostics.Readout<RtcSignalingDiagnostics.CaptureReceipt>;
        readonly diagnosticsPorts: RallarDiagnosticsPorts;
        captureOwnershipFailure(): ReturnType<BrowserSessionDeliveries['captureOwnershipFailure']>;
    }
}

// The runner awaits these effects but deliberately does not expose browser middleware or room handles.
export interface BlackBoxBrowserRallarRuntimeDependency
    extends
        Pick<
            RallarConnectionOperations,
            'configure' | 'setDefaults' | 'status' | 'isConnected' | 'session' | 'rtcCapture'
        > {
    connect(
        options?: Parameters<RallarConnectionOperations['connect']>[0]
    ): Promise<BlackBoxBrowserRallarRuntimeDependency.ConnectCompletion>;
    disconnect(): Promise<void>;
    refreshRoomState(
        roomRef: GroupRef,
        options: BlackBoxRoomStateRefreshOptions
    ): Promise<void>;
    /** Whether the page's room-state store holds a snapshot of the room, which the state sync then keeps current. */
    hasRoomSnapshot(roomRef: GroupRef): boolean;
    readRtcMessageNacks(messageId: string): Promise<readonly ALNackPayload[]>;
    readonly auth: BlackBoxBrowserAuthDependency;
    readonly rooms: BlackBoxBrowserRoomsDependency;
    readonly messages: BlackBoxBrowserMessagesDependency;
    readonly realtime: BlackBoxBrowserRealtimeDependency;
    readonly ws: BlackBoxBrowserWsDependency;
    readonly rtc: BlackBoxBrowserRtcDependency;
    readonly crdt: BlackBoxBrowserCrdtDependency;
    readonly director: BlackBoxBrowserDirectorDependency;
    readonly diagnostics: BlackBoxBrowserDiagnosticsDependency;
    /** The page's reload state: an agent records it and never reloads (D1116 Q6). */
    readonly pageReload: RallarPageReloadFacade;
    readonly deliveries: BlackBoxBrowserDeliveriesDependency;
    readonly peers: BlackBoxBrowserPeersDependency;
    readonly productSocket: BlackBoxBrowserProductSocketDependency;
}

/**
 * The connected session's own product socket, which a harness fault drops, reopens or keeps frames from as a network
 * would. `close` and `reopen` throw while the page holds no connected session; the receive fault can be set without one.
 */
export interface BlackBoxBrowserProductSocketDependency extends ProductSocketReceiveFault {
    /** Disables reconnect first, so the closed socket stays closed until `reopen`. */
    close(): void;
    /** A new authorised connect under a request id of its own, which the server stamps with a new connection generation. */
    reopen(): Promise<void>;
    /** Undefined while the socket is closed or its generation cannot be read yet. */
    readConnectionGenerationId(): Promise<string | undefined>;
}

export interface BlackBoxBrowserAuthDependency
    extends Pick<RallarAuthFacade, 'login' | 'registerAndLogin' | 'logout' | 'restore'> {}

export interface BlackBoxBrowserRoomsDependency {
    join(
        room: Parameters<BrowserRallarRooms['join']>[0],
        options?: Parameters<BrowserRallarRooms['join']>[1]
    ): Promise<void>;
    leave(input?: Parameters<BrowserRallarRooms['leave']>[0]): ReturnType<BrowserRallarRooms['leave']>;
    formation(
        room: Parameters<BrowserRallarRooms['formation']>[0]
    ): RallarRoomFormation;
}

export interface BlackBoxBrowserMessagesDependency
    extends
        Pick<
            RallarMessagesOperations,
            'room' | 'rtc' | 'ws' | 'readUsage' | 'readLinkEstimateDiagnostics' | 'onOrderingTrackBreak'
        > {}

/** The session registry that the facade senders open handles in, so the ledger holds none of its own. */
export interface BlackBoxBrowserDeliveriesDependency extends Pick<BrowserRallarDeliveryRegistry, 'getHandle'> {
    replayCapturedMessage(replay: BlackBoxCapturedMessageReplay): Promise<ALDeliveryAdmissionVerdict>;
    /** `traceId` is that of the message the control acknowledges, which the control inherits. */
    submitRawControl(
        control: BlackBoxRallarControlSubmitInput,
        traceId: string
    ): Promise<SubmitBlackBoxRawControl.Submission>;
    /** The fence the product stamps on a room send that states no floor: the sender's cached room and roster versions. */
    resolveRoomSendFence(roomRef: GroupRef): RoomSendFence;
}

/** What the page reads to name a peer by its lane role: the WS server's id, its own session and the room's roster. */
export interface BlackBoxBrowserPeersDependency extends Pick<RallarConnectionOperations, 'serverPeerId' | 'session'> {
    /** Undefined while the page holds no snapshot of the room. */
    getRoomSnapshot(roomRef: GroupRef): GroupSnapshot | undefined;
    /** Undefined while the page holds no snapshot of the room. */
    getRoomSessions(roomRef: GroupRef): readonly GroupPresenceSession[] | undefined;
    /** Undefined while the page holds no snapshot of the room, or the room has no active director. */
    getRoomLeaderSessionId(roomRef: GroupRef): string | undefined;
}

/** The scripted ports the runtime hands the browser facade and reads back for fault and storage commands. */
export interface BlackBoxBrowserDiagnosticsDependency {
    readonly faults: ScriptedTransportFaultPort;
    readonly storage: CountingIndexedDbOperationObserver;
    /** Decides each IndexedDB operation after `storage` has counted it. */
    readonly storageFaults: ScriptedStorageFaultPort;
    readonly congestion: BlackBoxRallarCongestionCounters;
    readonly inboundStoreCounts: ALInboundStoreCounts;
}

export interface BlackBoxBrowserRealtimeDependency
    extends Pick<RallarRealtimeFacade, 'sendJson' | 'onJson' | 'health'> {}

export interface BlackBoxBrowserWsDependency extends Pick<RallarWsFacade, 'status' | 'onLifecycle'> {}

export interface BlackBoxBrowserRtcDependency extends
    Pick<
        RallarRtcFacade,
        | 'status'
        | 'diagnostics'
        | 'onLifecycle'
        | 'roomStatus'
        | 'waitForRoom'
        | 'onStatus'
    > {}

export interface BlackBoxBrowserCrdtDependency extends Pick<BrowserRallarCrdtFacade, 'open'> {}

export interface BlackBoxBrowserDirectorDependency extends Pick<RallarDirectorFacade, 'appoint' | 'resign' | 'status'> {
    createRelay(
        config: RallarDirectorRelayConfig<
            RallarMessagePayload,
            BlackBoxRallarDirectorOutputRecord,
            RallarMessagePayload
        >
    ): RallarDirectorRelayHandle<RallarMessagePayload, BlackBoxRallarDirectorOutputRecord, RallarMessagePayload>;
}

export interface CreateBlackBoxBrowserRallarRuntimeDependencyInput {
    /** Read once per session initialisation (D74); a connect sets what it returns before it connects. */
    readonly readVolatileSessionLimits: () => ALVolatileSessionLimits;
    /** Read once per session initialisation, as the volatile limits are (D477). */
    readonly readPublicationStageLimits: () => ALPublicationStageLimits;
    /** Read once per session initialisation, as the volatile limits are. */
    readonly readOrderedTrackRateLimits: () => ALOrderedTrackRateLimits;
}

export function createBlackBoxBrowserRallarRuntimeDependency(
    input: CreateBlackBoxBrowserRallarRuntimeDependencyInput
): BlackBoxBrowserRallarRuntimeDependency {
    const faults = createScriptedTransportFaultPort();
    const storage = createCountingIndexedDbOperationObserver();
    const storageFaults = createScriptedStorageFaultPort();
    const congestion = createBlackBoxRallarCongestionCounters();
    const inboundStoreCounts = new ALInboundStoreCounts();
    const foundation = createDefaultBrowserRuntimeFoundation();
    const { state, session, stateEvents, messaging, realtime } = createBrowserParticipantCore({
        foundation,
        delivery: browserDeliveryComposition,
        qosProvider: {},
        readVolatileSessionLimits: input.readVolatileSessionLimits,
        readPublicationStageLimits: input.readPublicationStageLimits,
        readOrderedTrackRateLimits: input.readOrderedTrackRateLimits
    });
    const director = createBrowserDirectorComposition({
        state,
        messaging,
        session: session.session
    });
    const rooms = createBrowserRoomsComposition({
        lifecycle: foundation.lifecycle,
        page: readBrowserPageLifecycle(),
        state,
        stateEvents,
        messaging,
        realtime,
        session: session.session,
        directorRelays: director.directorRelays
    });
    registerBlackBoxBrowserRallarLifecycle({
        foundation,
        state,
        stateEvents,
        messaging,
        realtime
    });
    const crdt = createBrowserCrdtComposition({
        session,
        state,
        messaging
    });
    return toBlackBoxBrowserRuntimeDependency({
        session,
        rooms,
        messaging,
        realtime,
        crdt,
        director,
        diagnostics: { faults, storage, storageFaults, congestion, inboundStoreCounts },
        pageReload: foundation.pageReload,
        ...toBlackBoxBrowserMessagingPorts({ session, state }),
        productSocket: createBlackBoxBrowserProductSocket(session)
    });
}

/** The close code and reason a dropped product socket carries, which no server close uses. */
const PRODUCT_SOCKET_DROP = { code: 4000, reason: 'black-box-socket-drop' } as const;

function createBlackBoxBrowserProductSocket(
    session: BrowserSessionCoreComposition
): BlackBoxBrowserProductSocketDependency {
    const requireQueueBox = () => {
        const middleware = session.session.readMiddleware()?.middleware;
        if (middleware === undefined) {
            throw new Error('fault.inject on the product-socket carrier needs a connected session.');
        }
        return middleware.webSocketQueueBox;
    };
    const receiveFault = createProductSocketReceiveFault((socket) =>
        session.session.readMiddleware()?.middleware.webSocketQueueBox.socket.ws === socket
    );
    return {
        ...receiveFault,
        close: () => {
            const queueBox = requireQueueBox();
            queueBox.disableReconnect();
            queueBox.socket.close(PRODUCT_SOCKET_DROP.code, PRODUCT_SOCKET_DROP.reason);
        },
        reopen: async () => {
            const queueBox = requireQueueBox();
            queueBox.enableReconnect();
            await queueBox.socket.connect({ requestId: crypto.randomUUID() });
        },
        readConnectionGenerationId: async () => {
            const generation = session.session.readMiddleware()?.middleware.ownWsConnectionGeneration;
            return generation === undefined ? undefined : (await generation.read()).fold(() => undefined, (id) => id);
        }
    };
}

interface BlackBoxBrowserMessagingPortsInput {
    readonly session: BrowserSessionCoreComposition;
    readonly state: BrowserStateComposition;
}

function toBlackBoxBrowserMessagingPorts(
    input: BlackBoxBrowserMessagingPortsInput
): Pick<BlackBoxBrowserRuntimeComponents, 'deliveries' | 'peers'> {
    const { session, state } = input;
    return {
        deliveries: {
            getHandle: (msgId) => browserDeliveryComposition.deliveries.getHandle(msgId),
            replayCapturedMessage: async (replay) =>
                await replayBlackBoxCapturedMessage({
                    ...replay,
                    sessionId: session.connection.session()?.sessionId,
                    context: session.session.readMiddleware()
                }),
            submitRawControl: async (control, traceId) =>
                await submitBlackBoxRawControl({
                    control,
                    sessionId: session.connection.session()?.sessionId,
                    context: session.session.readMiddleware(),
                    nowMs: Date.now(),
                    traceId
                }),
            resolveRoomSendFence: (roomRef) => state.roomStateStore.resolveRoomSendFence(roomRef)
        },
        peers: {
            serverPeerId: () => session.connection.serverPeerId(),
            session: () => session.connection.session(),
            getRoomSnapshot: (roomRef) => state.roomStateStore.findGroupSnapshot(roomRef),
            getRoomSessions: (roomRef) => state.roomStateStore.findGroupSnapshot(roomRef)?.activeSessions,
            getRoomLeaderSessionId: (roomRef) => {
                const snapshot = state.roomStateStore.findGroupSnapshot(roomRef);
                return snapshot === undefined ? undefined : resolveRallarGroupLeaderSessionId(snapshot);
            }
        }
    };
}

export async function readBlackBoxRtcMessageNacks(
    sessionId: string | undefined,
    messageId: string
): Promise<readonly ALNackPayload[]> {
    if (!sessionId) {
        throw new Error(
            'RTC message diagnostics require an authenticated session.'
        );
    }
    const { admissionStore } = resolveBrowserRtcOverlayALOutboundRuntimeStores(sessionId);
    if (!admissionStore) {
        throw new Error('RTC outbound admission diagnostics are unavailable.');
    }
    const observation = await admissionStore.readRepairMessage(
        messageId,
        (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: []
        })
    );
    return observation.nacks;
}

interface RegisterBlackBoxBrowserRallarLifecycleInput {
    readonly foundation: BrowserRuntimeFoundation;
    readonly state: BrowserStateComposition;
    readonly stateEvents: BrowserStateEventComposition;
    readonly messaging: BrowserMessagingComposition;
    readonly realtime: BrowserRealtimeCoreComposition;
}

function registerBlackBoxBrowserRallarLifecycle(
    input: RegisterBlackBoxBrowserRallarLifecycleInput
): void {
    registerBrowserStateLifecycle({
        lifecycle: input.foundation.lifecycle,
        stateStore: input.state.stateStore
    });
    registerBrowserTransportLifecycle({
        lifecycle: input.foundation.lifecycle,
        messageSubscriptions: input.messaging.messagesController.subscriptions,
        noneKeptLosses: input.messaging.messagesController.noneKeptLosses,
        wsInbox: input.stateEvents.wsInbox,
        topicSubscriptions: input.messaging.topicSubscriptions,
        wsController: input.realtime.wsController,
        realtimeReceive: input.realtime.realtimeReceive,
        rtcLifecycle: input.realtime.rtcController.lifecycle
    });
    registerBrowserDeliveryLifecycle({
        lifecycle: input.foundation.lifecycle,
        deliveries: browserDeliveryComposition.deliveries,
        resumedSends: input.messaging.messagesController
    });
}

interface BlackBoxBrowserRuntimeComponents {
    readonly session: BrowserSessionCoreComposition;
    readonly rooms: BrowserRoomsComposition;
    readonly messaging: BrowserMessagingComposition;
    readonly realtime: BrowserRealtimeCoreComposition;
    readonly crdt: BrowserCrdtComposition;
    readonly director: BrowserDirectorComposition;
    readonly diagnostics: BlackBoxBrowserDiagnosticsDependency;
    readonly pageReload: BlackBoxBrowserRallarRuntimeDependency['pageReload'];
    readonly deliveries: BlackBoxBrowserDeliveriesDependency;
    readonly peers: BlackBoxBrowserPeersDependency;
    readonly productSocket: BlackBoxBrowserProductSocketDependency;
}

function toBlackBoxBrowserRuntimeDependency(
    components: BlackBoxBrowserRuntimeComponents
): BlackBoxBrowserRallarRuntimeDependency {
    const {
        session,
        rooms,
        messaging,
        realtime,
        crdt,
        director,
        diagnostics,
        pageReload,
        deliveries,
        peers,
        productSocket
    } = components;
    return {
        ...session.connection,
        connect: async (options) => {
            const connected = await session.session.connectWithRtcCapture(options);
            return Object.freeze({
                rtcCapture: connected.rtcCapture,
                diagnosticsPorts: connected.diagnosticsPorts,
                captureOwnershipFailure: () =>
                    browserDeliveryComposition.sessionDeliveries.captureOwnershipFailure(connected.middleware)
            });
        },
        readRtcMessageNacks: async (messageId) =>
            await readBlackBoxRtcMessageNacks(
                session.connection.session()?.sessionId,
                messageId
            ),
        refreshRoomState: async (roomRef, options) =>
            await refreshBlackBoxBrowserRoomState({
                roomRef,
                options,
                rooms: rooms.rooms,
                session: session.session
            }),
        hasRoomSnapshot: (roomRef) => rooms.rooms.session(roomRef).snapshot() !== undefined,
        auth: session.auth,
        rooms: {
            join: async (room, options) => {
                await rooms.rooms.join(room, options);
            },
            leave: async (options) => await rooms.rooms.leave(options),
            formation: (room) => rooms.rooms.formation(room)
        },
        messages: messaging.messages,
        realtime: realtime.realtime,
        ws: realtime.wsController.facade,
        rtc: realtime.rtc,
        crdt: crdt.crdt,
        director: director.director,
        diagnostics,
        pageReload,
        deliveries,
        peers,
        productSocket
    };
}
