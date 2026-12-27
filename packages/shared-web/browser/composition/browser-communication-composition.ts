import type { BrowserTransportRuntimePort } from '@shared-web/browser/connection/browser-transport-runtime.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { BrowserLocalMediaSourceRuntime } from '@shared-web/browser/media/browser-local-media-source-runtime.ts';
import { BrowserRemoteMediaStreamRuntime } from '@shared-web/browser/media/browser-remote-media-stream-runtime.ts';
import type { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessagesController } from '@shared-web/browser/messages/browser-rallar-messages-controller.ts';
import { BrowserResyncRecovery } from '@shared-web/browser/messages/browser-resync-recovery.ts';
import type { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import type { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import { BrowserChannelRecoveryOwners } from '@shared-web/browser/messages/tab-inbound/browser-channel-recovery-owners.ts';
import { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import { createBrowserTopicSubscriptionHttpApi } from '@shared-web/browser/messages/topic-subscription/browser-topic-subscription-http-api.ts';
import { BrowserTopicSubscriptions } from '@shared-web/browser/messages/topic-subscription/browser-topic-subscriptions.ts';
import type { RallarMediaFacade } from '@shared-web/browser/rallar-media-facade.ts';
import type { RallarRealtimeFacade } from '@shared-web/browser/rallar-realtime-facade.ts';
import type { RallarRtcFacade } from '@shared-web/browser/rallar-rtc-facade.ts';
import { BrowserRealtimeHealthRuntime } from '@shared-web/browser/realtime/browser-realtime-health-runtime.ts';
import { BrowserRealtimeReceiveRuntime } from '@shared-web/browser/realtime/browser-realtime-receive-runtime.ts';
import { BrowserRealtimeSendRuntime } from '@shared-web/browser/realtime/browser-realtime-send-runtime.ts';
import { BrowserRealtimeWaitingSends } from '@shared-web/browser/realtime/browser-realtime-waiting-sends.ts';
import { BrowserRoomRealtimeRuntime } from '@shared-web/browser/realtime/browser-room-realtime-runtime.ts';
import { BrowserTargetedRealtimeRuntime } from '@shared-web/browser/realtime/browser-targeted-realtime-runtime.ts';
import { BrowserRallarRtcController } from '@shared-web/browser/rtc/browser-rallar-rtc-controller.ts';
import type { RallarSessionController } from '@shared-web/browser/session/rallar-session-controller.ts';
import { toApiMutationWorkflowRequestId } from '@shared-web/browser/state-read/state-workflow-support.ts';
import {
    BrowserRallarWsController,
    type RallarWsController
} from '@shared-web/browser/websocket/browser-rallar-ws-controller.ts';
import type { BrowserWebSocketInbox } from '@shared-web/browser/websocket/browser-websocket-inbox.ts';
import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALPrincipalBroadcastMessage,
    newALUnicastMessage
} from '@shared/al-contracts/al-contract.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import { resolveGroupPublicationPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES } from '@shared/api/rallar-validation.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { RtcPublicationProofVerifier } from '@shared/multicast/publication/rtc-publication-proof-verifier.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { toPublicationVerificationCrypto } from '@shared/signature/publication-crypto.ts';
import type {
    RallarBrowserFacadeRuntimeContext
} from './browser-facade-runtime-state.ts';

import type { BrowserRuntimeFoundation, BrowserStateComposition } from './browser-runtime-composition.ts';

const DEFAULT_RALLAR_REALTIME_LANE_ID = 'realtime';
const DEFAULT_RALLAR_REALTIME_OPEN_TIMEOUT_MS = 5_000;

export interface BrowserMessagingComposition {
    readonly topicSubscriptions: BrowserTopicSubscriptions;
    readonly messagesController: BrowserRallarMessagesController;
    readonly messages: RallarMessagesOperations;
    /** The page's own message payload limit, which every send is validated against. */
    readonly readMessageMaxPayloadBytes: () => number;
}

/**
 * Built before the session and kept across its connects: each connect's inbound runtimes hand `resyncRecovery` their
 * resynchronizations and `orderingTrackBreaks` their skips, and read `handOvers` for what the app was handed.
 */
export interface BrowserTabInboundComposition {
    readonly recoveryOwners: BrowserChannelRecoveryOwners;
    readonly resyncRecovery: BrowserResyncRecovery;
    readonly handOvers: BrowserMessageHandOvers;
    readonly orderingTrackBreaks: SynchronousNotifications<ALInboundOrderingSkip>;
}

export interface BrowserRealtimeCoreComposition {
    readonly wsController: RallarWsController;
    readonly rtcController: BrowserRallarRtcController;
    readonly rtc: RallarRtcFacade;
    readonly realtimeReceive: BrowserRealtimeReceiveRuntime;
    readonly realtimeTargeted: BrowserTargetedRealtimeRuntime;
    readonly realtime: RallarRealtimeFacade;
}

export interface BrowserMediaComposition {
    readonly localMediaSources: BrowserLocalMediaSourceRuntime;
    readonly remoteMediaStreams: BrowserRemoteMediaStreamRuntime;
    readonly media: RallarMediaFacade;
}

export interface CreateBrowserTabInboundCompositionInput {
    readonly nowMs: () => number;
}

export interface CreateBrowserMessagingCompositionInput {
    readonly deliveries: BrowserRallarDeliveryRegistry;
    readonly sessionDeliveries: BrowserSessionDeliveries;
    readonly publicationStages: BrowserPublicationStages;
    readonly wsInbox: BrowserWebSocketInbox;
    readonly tabInbound: BrowserTabInboundComposition;
    readonly state: BrowserStateComposition;
    readonly session: RallarSessionController;
    readonly topicSubscriptions: BrowserTopicSubscriptions;
    readInboundDiagnostics(): ALInboundRuntimeDiagnosticsSink;
}

export interface CreateBrowserRealtimeCoreCompositionInput {
    readonly transportRuntime: BrowserTransportRuntimePort;
    readonly runtime: RallarBrowserFacadeRuntimeContext;
    readonly state: BrowserStateComposition;
    readonly session: RallarSessionController;
}

export interface CreateBrowserMediaCompositionInput {
    readonly session: RallarSessionController;
}

export function createBrowserTabInboundComposition(
    input: CreateBrowserTabInboundCompositionInput
): BrowserTabInboundComposition {
    const recoveryOwners = new BrowserChannelRecoveryOwners();
    const resyncRecovery = new BrowserResyncRecovery({
        owners: recoveryOwners,
        nowMs: input.nowMs
    });
    const orderingTrackBreaks = new SynchronousNotifications<ALInboundOrderingSkip>((error) => {
        console.error('Error notifying Rallar ordering track break listener', error);
    });
    return { recoveryOwners, resyncRecovery, handOvers: new BrowserMessageHandOvers(), orderingTrackBreaks };
}

/** Built before the session: each connect's RTC overlay reads the held tokens, and the room channels hold them. */
export function createDefaultBrowserTopicSubscriptions(): BrowserTopicSubscriptions {
    return new BrowserTopicSubscriptions({
        http: createBrowserTopicSubscriptionHttpApi(),
        timers: createDefaultTimers(),
        newRequestId: toApiMutationWorkflowRequestId
    });
}

/**
 * Built once per page over its WebCrypto, so its verdicts outlive a reconnect and a session change; each connect's RTC
 * overlay verifies granted frames with it against the room snapshot the page currently holds.
 */
export function createDefaultRtcPublicationProofVerifier(
    foundation: Pick<BrowserRuntimeFoundation, 'subtle'>,
    state: BrowserStateComposition
): RtcPublicationProofVerifier {
    return new RtcPublicationProofVerifier({
        crypto: toPublicationVerificationCrypto(foundation.subtle),
        findGroupSnapshot: (groupRef) => state.roomStateStore.findGroupSnapshot(groupRef)
    });
}

export function createBrowserMessagingComposition(
    input: CreateBrowserMessagingCompositionInput
): BrowserMessagingComposition {
    const readMessageMaxPayloadBytes = () =>
        input.state.readDefaults()?.messages?.maxPayloadBytes ?? RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES;
    const messagesController = new BrowserRallarMessagesController({
        creation: {
            createUnicast: newALUnicastMessage,
            createMulticast: newALMulticastMessage,
            createBroadcast: newALBroadcastMessage,
            createPrincipalBroadcast: newALPrincipalBroadcastMessage,
            newResourceId: crypto.randomUUID.bind(crypto)
        },
        wsInbox: input.wsInbox,
        deliveries: input.deliveries,
        sessionDeliveries: input.sessionDeliveries,
        publicationStages: input.publicationStages,
        timers: createDefaultTimers(),
        nowMonotonicMs: () => globalThis.performance.now(),
        newEdgeOrderStreamId: crypto.randomUUID.bind(crypto),
        recoveryOwners: input.tabInbound.recoveryOwners,
        handOvers: input.tabInbound.handOvers,
        orderingTrackBreaks: input.tabInbound.orderingTrackBreaks,
        topicSubscriptions: input.topicSubscriptions,
        connect: input.session.acquireConnection,
        readMiddleware: input.session.readMiddleware,
        requireMiddleware: input.session.requireMiddleware,
        requireSession: input.session.requireSession,
        resolveDefaultRoom: input.state.resolveDefaultRoom,
        resolveCurrentRoomRef: () => input.state.roomStateStore.resolveCurrentRoomRef(),
        toRoomId: (room) => input.state.roomStateStore.toRoomId(room),
        resolveRoomRef: (room) => input.state.roomStateStore.resolveRoomRef(room),
        resolveRoomSendFence: (room, explicit) => input.state.roomStateStore.resolveRoomSendFence(room, explicit),
        readMessageMaxPayloadBytes,
        readInboundDiagnostics: input.readInboundDiagnostics,
        readRoomSessions: (roomRef) => input.state.roomStateStore.findGroupSnapshot(roomRef)?.activeSessions ?? [],
        readPublicationPermissions: (roomRef, topicId) => {
            const snapshot = input.state.roomStateStore.findGroupSnapshot(roomRef);
            return snapshot === undefined
                ? undefined
                : resolveGroupPublicationPermissions(snapshot, input.session.requireSession().clientId, topicId);
        }
    });
    return {
        topicSubscriptions: input.topicSubscriptions,
        messagesController,
        messages: messagesController.operations,
        readMessageMaxPayloadBytes
    };
}

/** The connected session's port; before a connect, the one the defaults name. */
export function readBrowserSessionInboundDiagnostics(
    foundation: Pick<BrowserRuntimeFoundation, 'transportRuntime' | 'connectionRuntime'>
): ALInboundRuntimeDiagnosticsSink {
    return foundation.transportRuntime.readConnection()?.diagnosticsPorts.inboundDiagnostics ??
        toRallarDiagnosticsPorts(foundation.connectionRuntime.readDefaults()?.diagnosticsPorts).inboundDiagnostics;
}

export function createBrowserRealtimeCoreComposition(
    input: CreateBrowserRealtimeCoreCompositionInput
): BrowserRealtimeCoreComposition {
    const rtcComposition = createBrowserRtcComposition(input);
    const realtimeComposition = createBrowserRealtimeChannelComposition({
        ...input,
        rtc: rtcComposition.rtc
    });
    return {
        ...rtcComposition,
        ...realtimeComposition
    };
}

export function createBrowserMediaComposition(
    input: CreateBrowserMediaCompositionInput
): BrowserMediaComposition {
    const localMediaSources = new BrowserLocalMediaSourceRuntime({
        connect: async () => await input.session.acquireConnection()
    });
    const remoteMediaStreams = new BrowserRemoteMediaStreamRuntime({
        readMiddleware: input.session.readMiddleware
    });
    const media: RallarMediaFacade = {
        microphone: localMediaSources.createController('microphone'),
        camera: localMediaSources.createController('camera'),
        screen: localMediaSources.createController('screen'),
        setLocalStream: async (stream) => await localMediaSources.setLocalStream(stream),
        setAudioEnabled: async (enabled) => await localMediaSources.setAudioEnabled(enabled),
        setVideoEnabled: async (enabled) => await localMediaSources.setVideoEnabled(enabled),
        stopLocal: async (kind) => await localMediaSources.stopLocal(kind),
        setPolicy: async (policy) => {
            const context = await input.session.acquireConnection();
            context.middleware.rtcRxStreamer.setMediaPolicy(policy);
        },
        onRemoteStream: (listener) => remoteMediaStreams.onRemoteStream(listener)
    };
    return {
        localMediaSources,
        remoteMediaStreams,
        media
    };
}

interface BrowserRtcComposition {
    readonly wsController: RallarWsController;
    readonly rtcController: BrowserRallarRtcController;
    readonly rtc: RallarRtcFacade;
}

function createBrowserRtcComposition(
    input: CreateBrowserRealtimeCoreCompositionInput
): BrowserRtcComposition {
    const wsController = new BrowserRallarWsController({
        readMiddleware: input.session.readMiddleware,
        readSession: input.session.readSession,
        readConnectState: () => input.runtime.readConnectState()
    });
    const rtcController = new BrowserRallarRtcController({
        refreshIceConfig: (options) => input.transportRuntime.refreshIceConfig(options),
        readMiddleware: input.session.readMiddleware,
        readSession: input.session.readSession,
        readWsStatus: () => wsController.facade.status(),
        resolveRoomTransportTarget: input.state.resolveRoomTransportTarget,
        subscribeRoomTransportTarget: input.state.subscribeRoomTransportTarget,
        isInRoom: (room) => input.state.roomStateStore.isInRoom(room),
        resolveRoomRef: (room) => input.state.roomStateStore.resolveRoomRef(room),
        toRoomId: (room) => input.state.roomStateStore.toRoomId(room),
        resolveRtcWaitTimeoutMs: (timeoutMs) => timeoutMs ?? input.state.readDefaults()?.rtc?.waitTimeoutMs,
        resolveRtcConnectOnWait: (connect) => connect ?? input.state.readDefaults()?.rtc?.connectOnWait ?? false
    });
    return { wsController, rtcController, rtc: rtcController.operations };
}

interface BrowserRealtimeChannelComposition {
    readonly realtimeReceive: BrowserRealtimeReceiveRuntime;
    readonly realtimeTargeted: BrowserTargetedRealtimeRuntime;
    readonly realtime: RallarRealtimeFacade;
}

interface CreateBrowserRealtimeChannelCompositionInput extends CreateBrowserRealtimeCoreCompositionInput {
    readonly rtc: RallarRtcFacade;
}

function createBrowserRealtimeChannelComposition(
    input: CreateBrowserRealtimeChannelCompositionInput
): BrowserRealtimeChannelComposition {
    const ownerInput = {
        connect: async () => await input.session.acquireConnection(),
        readMiddleware: input.session.readMiddleware,
        readSession: input.session.readSession,
        readDefaultRoom: input.state.resolveDefaultRoom,
        readCurrentRoomRef: () => input.state.roomStateStore.resolveCurrentRoomRef(),
        resolveRoomRef: (room: string | GroupRef) => input.state.roomStateStore.resolveRoomRef(room),
        resolveRoomTransportTarget: input.state.resolveRoomTransportTarget,
        resolveLaneId: (laneId?: string) =>
            laneId ??
                input.state.readDefaults()?.realtime?.laneId ??
                DEFAULT_RALLAR_REALTIME_LANE_ID,
        resolveOpenTimeoutMs: (openTimeoutMs?: number) =>
            openTimeoutMs ??
                input.state.readDefaults()?.realtime?.openTimeoutMs ??
                DEFAULT_RALLAR_REALTIME_OPEN_TIMEOUT_MS,
        rtc: input.rtc,
        waitingSends: new BrowserRealtimeWaitingSends()
    };
    const realtimeReceive = new BrowserRealtimeReceiveRuntime(ownerInput);
    const realtimeHealth = new BrowserRealtimeHealthRuntime({
        readMiddleware: input.session.readMiddleware
    });
    const realtimeSend = new BrowserRealtimeSendRuntime({
        ...ownerInput,
        onJson: (laneId, listener) => realtimeReceive.onJson(laneId, listener)
    });
    const realtimeRoom = new BrowserRoomRealtimeRuntime({
        ...ownerInput,
        isRevokedRoomPeer: (roomRef, peerId) =>
            input.session.readMiddleware()?.middleware.webRtcGroupManager.isRevokedPeer(roomRef, peerId) ?? false,
        sendRequestedJson: async (request, sendInput) => await realtimeSend.sendRequestedJson(request, sendInput),
        onJson: (laneId, listener) => realtimeReceive.onJson(laneId, listener)
    });
    const realtimeTargeted = new BrowserTargetedRealtimeRuntime({
        ...ownerInput,
        sendJson: async (sendInput) => await realtimeSend.sendJson(sendInput),
        onJson: (laneId, listener) => realtimeReceive.onJson(laneId, listener)
    });
    const realtime: RallarRealtimeFacade = {
        sendJson: async (sendInput) => await realtimeSend.sendJson(sendInput),
        sendBinary: async (sendInput) => await realtimeSend.sendBinary(sendInput),
        onJson: (laneId, listener) => realtimeReceive.onJson(laneId, listener),
        onBinary: (laneId, listener) => realtimeReceive.onBinary(laneId, listener),
        json: (defaults = {}) => realtimeSend.createJsonLane(defaults),
        room: (defaults = {}) => realtimeRoom.create(defaults),
        health: (options = {}) => realtimeHealth.read(options)
    };
    return {
        realtimeReceive,
        realtimeTargeted,
        realtime
    };
}
