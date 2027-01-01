import { onTestFinished, vi } from 'vitest';

import { materializeRtcTopologyHydrationMessages } from '@shared-server/rallar-system/topology/replay/hydration/rtc-topology-hydration-message.ts';
import { BrowserALDurableWorkClaim } from '@shared-web/browser/al-runtime/browser-al-durable-work-claim.ts';
import { BrowserALSessionChannel } from '@shared-web/browser/al-runtime/browser-al-session-channel.ts';
import { createDefaultBrowserSessionQosInputs } from '@shared-web/browser/composition/browser-session-composition.ts';
import { closeBrowserTransportResources } from '@shared-web/browser/connection/close-browser-transport-resources.ts';
import * as connectionHttp from '@shared-web/browser/connection/connection-http-api.ts';
import {
    initialiseMiddleware,
    type BrowserConnectedMiddleware,
    type BrowserConnectOptions
} from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import * as heartbeat from '@shared-web/browser/session/browser-session-heartbeat.ts';
import * as stateSnapshots from '@shared-web/browser/state-read/refresh-state-snapshots.ts';
import * as websocketFactory from '@shared-web/browser/websocket/create-browser-web-socket-queue-box.ts';
import { newALBroadcastMessage, newALEventRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { decodeEdgeConfirmationBundle, isEdgeConfirmationBundle } from '@shared/alm/edge-delivery/edge-confirmation-bundle.ts';
import type { EdgeDeliveryPolicy } from '@shared/alm/edge-delivery/edge-delivery-policy.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { AppTopics, type AuthSession } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { resetAuthSessionStorage, writeSession } from '@shared/api/auth.ts';
import type { GroupTopologyManagementView } from '@shared/api/graph-topology-management-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { RtcPublicationProofVerifier } from '@shared/multicast/publication/rtc-publication-proof-verifier.ts';
import { isRtcRouteNeed, type RtcRouteNeed } from '@shared/multicast/route-need/rtc-route-need.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { findGroupStateSnapshotByRef } from '@shared/repository/group-state-snapshots-repository.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { toPublicationVerificationCrypto } from '@shared/signature/publication-crypto.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import '../../setup-browser-indexeddb.ts';
import { drainUntil } from '../../shared/advance-until.ts';
import { NO_DECLARATIONS } from '../../shared/api/ws-topic-policy/ws-topic-policy-messages.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from '../../shared/multicast/rtc-topic-subscription-reader-fixtures.ts';
import {
    installNativeRtcRuntime,
    type NativeRtcRuntime,
    type SimulatedNativeRtcDataChannel
} from '../../shared/native-rtc-connection-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { groupSnapshotResponse, toSnapshotPageMessages } from '../state-cache/browser-state-cache-lifecycle-fixtures.ts';

/** What the server holds for the page's room, which every HTTP read of the page answers from. */
export interface RoomServerState {
    readonly snapshot: GroupSnapshot;
    readonly planned: RallarOverlayTopologySnapshot | null;
    readonly accepted: RallarOverlayTopologySnapshot | null;
    /** Whether an HTTP read of the layout succeeds; false, it reaches the page over the WebSocket alone. */
    readonly isLayoutReadable: boolean;
    /** Settles when the server answers a read of the room begun in this state; a rejection answers 503. */
    readonly roomReadAnswered: Promise<void>;
}

export interface ConnectedRtcPageInput {
    readonly sessionId: string;
    /** The room and its layout when the page connects, which the page reads by HTTP. */
    readonly room: RoomServerState;
    /** The peers whose data channel to the page is open. Each sorts below the page's session id, so the page creates the channel. */
    readonly openPeerIds: readonly string[];
    /** How long the page still admits copies over a layout it replaced, as the server serves it. */
    readonly replacedLayoutOverlapMs: number;
    /** The type of the messages the page's app takes. */
    readonly typeId: string;
    /** How the page's own receipted sends travel when their two ends own them; absent, as without the setting. */
    readonly edgeDelivery?: EdgeDeliveryPolicy;
}

/**
 * One page connected by the real `initialiseMiddleware`: its receive pipeline, its room refresh, its state caches and its
 * group manager are the browser's own. The network alone is simulated: HTTP answers from `RoomServerState`, the WebSocket
 * hands over what the test sends, and each peer connection is a native double.
 */
export interface ConnectedRtcPage {
    /** What the server holds now; a test replaces it as the room moves on. */
    readonly server: { state: RoomServerState; };
    /** The messages the page's app was handed, in order. */
    readonly delivered: readonly ALMessage[];
    /** Raises `message` as `fromPeerId`'s native data-channel event and does not wait for the page to finish with it. */
    startReceive(message: ALMessage, fromPeerId: string): void;
    /** Opens the data channel to a peer the page's layout names since it connected. */
    openPeer(peerId: string): Promise<void>;
    /** Ends the page's connection to a peer; `openPeer` opens another in its place. */
    removePeer(peerId: string): void;
    /** The room's snapshot over the page's WebSocket. */
    receiveRoom(snapshot: GroupSnapshot): Promise<void>;
    /** The server's layout hydration of this session over its WebSocket. */
    receiveLayout(topology: RallarOverlayTopologySnapshot): Promise<void>;
    /** Every message written to the native data channel to `peerId`. */
    readSent(peerId: string): readonly ALMessage[];
    /** What the page asked `peerId` for while a room's newer route does not work here. */
    readSentRouteNeeds(peerId: string): readonly RtcRouteNeed[];
    receiveRouteNeed(need: RtcRouteNeed, fromPeerId: string): Promise<void>;
    /** Every message the page had written to its data channels when its app was handed `message`. */
    readSentBeforeDelivery(message: ALMessage): readonly ALMessage[];
    /** The reason of every admission outcome of `message`, in order. */
    readAdmissionReasons(message: ALMessage): readonly string[];
    /** Runs `onAdmitted` the moment the page has taken `message` in, before the page goes on with it. */
    onAdmittedDo(message: ALMessage, onAdmitted: () => void): void;
    /** Has the page's WebCrypto end the checks of `message` last, after those it began later, until the returned call. */
    holdBackProof(message: ALMessage): () => void;
    /** How often the page read the room by HTTP since it connected. */
    readRoomReadCount(): number;
    /** Ends the connection as the product does, whatever ends it: the server clock first, then every transport. */
    end(): Promise<void>;
    isLinkOpen(peerId: string): boolean;
    /** Leaves the channel to `peerId` no room for another frame. */
    fillLink(peerId: string): void;
}

const API_ORIGIN = 'http://api.test';
/** The id the server's layout hydrations carry as their sender. */
const SERVER_PEER_ID = 'rallar-server';

export async function openConnectedRtcPage(input: ConnectedRtcPageInput): Promise<ConnectedRtcPage> {
    const nativeRuntime = installNativeRtcRuntime();
    onTestFinished(() => nativeRuntime.dispose());
    const session = createPageSession(input.sessionId);
    writeSession(session, 'memory');
    onTestFinished(() => resetAuthSessionStorage());

    const server = { state: input.room };
    const roomReads: RoomServerState[] = [];
    stubServerHttp(server, input.replacedLayoutOverlapMs, (state) => roomReads.push(state));
    stubServerWebSocket();
    vi.spyOn(heartbeat, 'initHeartbeat').mockResolvedValue({ sessionId: input.sessionId, generationId: 'generation', stop: () => {} });
    vi.spyOn(stateSnapshots, 'refreshStateSnapshots').mockImplementation(async () => ({ clients: [], groups: [server.state.snapshot] }));

    const diagnostics: ALInboundRuntimeDiagnosticsEvent[] = [];
    const admittedCallbacks = new Map<string, () => void>();
    const observeInbound = (event: ALInboundRuntimeDiagnosticsEvent): void => {
        diagnostics.push(event);
        if (event.kind === 'admission-outcome' && event.reason === 'admitted') {
            admittedCallbacks.get(event.msgId)?.();
        }
    };
    const heldBackProofs: HeldBackProofs = new Map();
    const connected = await initialiseMiddleware(
        session,
        'rtc',
        createConnectOptions(input, createPageSubtle(ROOM_PUBLICATION_CRYPTO.subtle, heldBackProofs), observeInbound)
    );
    const end = async (): Promise<void> => {
        void connected.serverClock.close();
        await closeBrowserTransportResources({ ...connected.middleware, serverClock: connected.serverClock });
    };
    onTestFinished(end);

    const channels = new Map<string, SimulatedNativeRtcDataChannel>();
    const delivered: ALMessage[] = [];
    const sentBeforeDelivery = new Map<string, SimulatedNativeRtcDataChannel['sent']>();
    connected.middleware.rtcRxStreamer.onInboxMessageDo(input.typeId, {
        onMessage: async (message) => {
            delivered.push(message);
            sentBeforeDelivery.set(message.id.msgId, [...channels.values()].flatMap(({ sent }) => sent));
        }
    });
    const openPeer = async (peerId: string): Promise<void> => {
        channels.set(peerId, await openPeerChannel(connected, nativeRuntime, peerId));
    };
    for (const peerId of input.openPeerIds) {
        await openPeer(peerId);
    }
    const connectReadCount = roomReads.length;
    const receiveFromServer = async (messages: readonly ALMessage[]): Promise<void> => {
        for (const message of messages) {
            await connected.middleware.webSocketQueueBox.acceptIncomingMessage(message);
        }
    };
    return {
        server,
        delivered,
        openPeer,
        removePeer: (peerId) => connected.middleware.webRtcConnectionService.disconnectPeer(peerId),
        startReceive: (message, fromPeerId) => void channels.get(fromPeerId)!.receive(JSON.stringify(message)),
        receiveRoom: async (snapshot) => await receiveFromServer(toRoomSnapshotMessages(snapshot)),
        receiveLayout: async (topology) => await receiveFromServer(toLayoutHydration(topology, input.sessionId)),
        readSent: (peerId) => channels.get(peerId)!.sent.flatMap(toSentMessage),
        readSentRouteNeeds: (peerId) => channels.get(peerId)!.sent.map((frame) => JSON.parse(String(frame))).filter(isRtcRouteNeed),
        receiveRouteNeed: async (need, fromPeerId) => await channels.get(fromPeerId)!.receive(JSON.stringify(need)),
        readSentBeforeDelivery: (message) => sentBeforeDelivery.get(message.id.msgId)!.flatMap(toSentMessage),
        onAdmittedDo: (message, onAdmitted) => void admittedCallbacks.set(message.id.msgId, onAdmitted),
        readAdmissionReasons: (message) =>
            diagnostics.flatMap((event) => event.kind === 'admission-outcome' && event.msgId === message.id.msgId ? [event.reason] : []),
        holdBackProof: (message) => {
            const { promise, resolve } = Promise.withResolvers<void>();
            heldBackProofs.set(message.id.msgId, promise);
            return resolve;
        },
        readRoomReadCount: () => roomReads.length - connectReadCount,
        end,
        isLinkOpen: (peerId) => channels.get(peerId)!.readyState === 'open',
        fillLink: (peerId) => {
            channels.get(peerId)!.bufferedAmount = 1_000_000;
        }
    };
}

function createPageSession(sessionId: string): AuthSession {
    return {
        clientId: sessionId,
        sessionId,
        username: sessionId,
        accessToken: 'test',
        expiresAtEpochMs: Date.now() + 3_600_000
    };
}

function createConnectOptions(
    input: ConnectedRtcPageInput,
    subtle: SubtleCrypto,
    inboundDiagnostics: (event: ALInboundRuntimeDiagnosticsEvent) => void
): BrowserConnectOptions {
    const scope = {
        applicationId: input.room.snapshot.group.applicationId,
        workspaceId: input.room.snapshot.group.workspaceId
    };
    return {
        scope,
        readIceCandidates: async () => ({ iceServers: [], expiresAtEpochMs: Date.now() + 600_000 }),
        rtcCaptureConfiguration: { mode: 'off', origin: 'product-default' },
        ...createDefaultBrowserSessionQosInputs(),
        deliverySettlements: { ws: () => {}, rtc: () => {} },
        diagnosticsPorts: toRallarDiagnosticsPorts({ inboundDiagnostics }),
        onResyncRequired: () => {},
        onOrderingSkip: () => {},
        appHandOvers: new BrowserMessageHandOvers(),
        publicationCrypto: Promise.resolve({ ...ROOM_PUBLICATION_CRYPTO, subtle }),
        publicationVerifier: new RtcPublicationProofVerifier({
            crypto: toPublicationVerificationCrypto(subtle),
            findGroupSnapshot: findGroupStateSnapshotByRef
        }),
        topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
        edgeDelivery: input.edgeDelivery,
        serverBuildSink: () => {},
        durableWorkOwnership: new BrowserALDurableWorkClaim({
            scope,
            sessionId: input.sessionId,
            locks: undefined,
            sessionChannel: new BrowserALSessionChannel({
                scope,
                sessionId: input.sessionId,
                instanceId: 'session-channel',
                openPort: () => undefined,
                applySettlement: () => {}
            })
        })
    };
}

/** By message id, what the end of that message's proof digest waits for. */
type HeldBackProofs = Map<string, Promise<void>>;

/**
 * WebCrypto whose calls end in the order they were made, as in Chromium, but for the digests `heldBack` names. Node runs
 * them on several threads, which end in any order and would let one of a sender's messages pass another.
 */
function createPageSubtle(subtle: SubtleCrypto, heldBack: HeldBackProofs): SubtleCrypto {
    let last: Promise<void> = Promise.resolve();
    return new Proxy(subtle, {
        // Each property is an operation that returns a promise; `digest` stands for the type of them all.
        get: (target, name): SubtleCrypto['digest'] => async (...input) => {
            const operation: SubtleCrypto['digest'] = Reflect.get(target, name, target);
            const inOrder = last.then(async () => await operation.apply(target, input));
            last = inOrder.then(() => {}, () => {});
            const result = await inOrder;
            if (name === 'digest') {
                const digested = new TextDecoder().decode(input[1]);
                await [...heldBack].find(([msgId]) => digested.includes(msgId))?.[1];
            }
            return result;
        }
    });
}

/** Answers the page's clock, room and layout reads from what the server holds when the read arrives. */
function stubServerHttp(
    server: { readonly state: RoomServerState; },
    replacedLayoutOverlapMs: number,
    onRoomRead: (state: RoomServerState) => void
): void {
    vi.spyOn(connectionHttp, 'readApiConfig').mockResolvedValue({
        serverPeerId: SERVER_PEER_ID,
        apiBaseUrl: API_ORIGIN,
        wsBaseUrl: 'ws://api.test',
        endpoints: { createWs: '/ws' },
        rtcReplacedLayoutOverlapMs: replacedLayoutOverlapMs,
        wsTopicPolicy: NO_DECLARATIONS
    });
    vi.stubGlobal('fetch', async (url: RequestInfo | URL) => {
        const path = new URL(String(url), API_ORIGIN).pathname;
        if (path.endsWith('/api/time')) {
            return Response.json({ serverPeerId: SERVER_PEER_ID, serverNowEpochMs: Date.now(), build: null });
        }
        const { snapshot, roomReadAnswered } = server.state;
        if (path.endsWith(`/groups/${snapshot.group.groupId}`)) {
            onRoomRead(server.state);
            return await roomReadAnswered.then(
                () => groupSnapshotResponse(server.state.snapshot),
                () => Response.json({ message: 'Unavailable' }, { status: 503 })
            );
        }
        if (path.endsWith(`/groups/${snapshot.group.groupId}/topology`)) {
            return server.state.isLayoutReadable
                ? Response.json(toTopologyView(server.state))
                : Response.json({ message: 'Unavailable' }, { status: 503 });
        }
        throw new Error(`Unexpected HTTP request: ${path}`);
    });
}

/** The page's WebSocket opens and carries nothing by itself; its inbox is the real one. */
function stubServerWebSocket(): void {
    vi.spyOn(JsonWebSocketClient.prototype, 'connect').mockResolvedValue();
    vi.spyOn(websocketFactory, 'createBrowserWebSocketQueueBox').mockImplementation(async (input) => {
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
        input.qboxEngine.start();
        return queueBox;
    });
}

async function openPeerChannel(
    connected: BrowserConnectedMiddleware,
    nativeRuntime: NativeRtcRuntime,
    peerId: string
): Promise<SimulatedNativeRtcDataChannel> {
    const service = connected.middleware.webRtcConnectionService;
    const ensured = service.ensurePeerConnectionStarted(peerId, true);
    if (ensured.left) {
        throw new Error(`The page did not start its connection to ${peerId}: ${ensured.left.kind}`);
    }
    const native = nativeRuntime.createdConnections.find((candidate) => candidate === service.readPeer(peerId)?.connection.status.pc)!;
    native.setConnected();
    for (const channel of native.channels) {
        await channel.open();
    }
    await drainUntil(() => service.readyPeerIdsForLane('reliable').includes(peerId));
    return native.channels[0]!;
}

function toSentMessage(frame: string | Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>): readonly ALMessage[] {
    const text = String(frame);
    const value = JSON.parse(text);
    if (isEdgeConfirmationBundle(value)) {
        return decodeEdgeConfirmationBundle(value).right!;
    }
    return value.type === 'ping' || isRtcRouteNeed(value) ? [] : [decodePersistedALMessage(text)];
}

function toTopologyView({ snapshot, planned, accepted }: RoomServerState): GroupTopologyManagementView {
    const { applicationId, workspaceId, groupId } = snapshot.group;
    const config = { topologyKind: 'auto', degreeLimit: 5, treeMinSize: 3, meshMinSize: 8, meshParamK: 2 } as const;
    return {
        groupRef: { applicationId, workspaceId, groupId },
        overlayId: toScopedOverlayId(snapshot.group),
        snapshot: planned,
        acceptedSnapshot: accepted,
        config: { serverDefaults: config, durable: null, temporary: null, requestOptions: null, effective: config },
        kindFallback: null,
        pending: null
    };
}

function toRoomSnapshotMessages(snapshot: GroupSnapshot): readonly ALMessage[] {
    return toSnapshotPageMessages(newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SERVER_PEER_ID,
        route: newALEventRoute(AppTopics.groupStateSnapshot, snapshot.group.groupId, `snapshot-${snapshot.group.snapshotVersion}`),
        scope: 'room',
        typeId: AppTopics.groupStateSnapshot,
        resource: snapshot,
        options: { groupRef: snapshot.group }
    }));
}

function toLayoutHydration(topology: RallarOverlayTopologySnapshot, sessionId: string): readonly ALMessage[] {
    return materializeRtcTopologyHydrationMessages({
        connection: new ConnectionContext({
            id: sessionId,
            socket: { readyState: 1, send: () => 1, close: () => {} },
            generationId: 'reopened',
            generationStartedAtEpochMs: Date.now()
        }),
        topology,
        nowEpochMs: Date.now(),
        traceId: 'trace-layout-hydration'
    });
}
