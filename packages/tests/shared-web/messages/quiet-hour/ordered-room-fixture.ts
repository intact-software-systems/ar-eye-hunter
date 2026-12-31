import { Temporal } from '@js-temporal/polyfill';
import { onTestFinished, vi } from 'vitest';

import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { createGroupRoomWsAuthorizer } from '@shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts';
import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { BROWSER_DELIVERY_RETENTION } from '@shared-web/browser/composition/browser-delivery-composition.ts';
import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { newALBroadcastMessage, newALMulticastMessage, type ALAckMode, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { advanceSettlingWebCrypto } from '../../../shared/advance-until.ts';
import { createSharedHeadCarrierStores } from '../../../shared/alm/outbound-runtime-test-fixture.ts';
import { createLayoutMesh, exchangeUntilQuiet, type LayoutMesh } from '../../../shared/multicast/rtc-layout-mesh-fixture.ts';
import { createOriginSnapshot, ORIGIN_ROOM } from '../../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { openConnectingWebSocket, SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../../api-middleware-test-double.ts';

export type OrderedRoomStrategy = 'rtc' | 'ws' | 'rtc-with-ws-fallback';

type ReceiverId = 'b' | 'c';
type SessionId = 'a' | ReceiverId;

const RECEIVER_IDS: readonly ReceiverId[] = ['b', 'c'];
const SESSION_IDS: readonly SessionId[] = ['a', ...RECEIVER_IDS];
/** The room outlives every quiet spell a test lets pass: what expires is the track, not the stay. */
const ROOM_STAY_MS = 12 * 60 * 60_000;
const EXCHANGE_STEP_MS = 250;

/** A stay of three players in one room: `a` sends, `b` and `c` play, each on production carriers with default lifetimes. */
export interface OrderedRoom {
    /** Sends on the room's one ordered track; the page numbers the send. */
    send(name: string, ack: ALAckMode): RallarMessageHandle;
    /** Lets `milliseconds` pass while both transports carry what each side sends. */
    play(milliseconds: number): Promise<void>;
    /** The names each receiver's app was handed, in order. */
    readonly heard: Readonly<Record<ReceiverId, readonly string[]>>;
}

interface RoomSocket {
    readonly client: WsQueueBoxClientService;
    readonly clientNative: SimulatedWebSocket;
}

interface RoomSockets {
    readonly clients: ReadonlyMap<SessionId, RoomSocket>;
    readonly serverNatives: ReadonlyMap<SessionId, SimulatedWebSocket>;
}

interface WsClientInput {
    readonly sessionId: SessionId;
    readonly inboundStores: ALInboundRuntimeStores | undefined;
    readonly outboundStores: ALOutboundRuntimeStores<ALOutboundTransportMessage> | undefined;
    readonly onSettlement: (settlement: ALDeliverySettlement) => void;
}

/** Needs fake timers. The RTC layout is `a` with both players as children, every edge open. */
export async function createOrderedRoom(strategy: OrderedRoomStrategy): Promise<OrderedRoom> {
    vi.stubGlobal('WebSocket', SimulatedWebSocket);
    vi.spyOn(Temporal.Now, 'instant').mockImplementation(() => Temporal.Instant.fromEpochMilliseconds(Date.now()));
    onTestFinished(() => {
        vi.unstubAllGlobals();
    });
    const snapshot = createLongStaySnapshot();
    const registry = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        ...BROWSER_DELIVERY_RETENTION,
        cancel: () => {}
    });
    onTestFinished(() => registry.releaseAll());
    const settle = (settlement: ALDeliverySettlement): void => registry.record(settlement);
    // Each session keeps one inbound pair, and the sender one ordering head, for both of its carriers.
    const inboundStores: Readonly<Record<ReceiverId, ALInboundRuntimeStores>> = {
        b: createDefaultInMemoryALInboundRuntimeStores({ namespace: 'browser:b' }),
        c: createDefaultInMemoryALInboundRuntimeStores({ namespace: 'browser:c' })
    };
    const senderStores = createSharedHeadCarrierStores(
        'a',
        new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now)
    );
    const mesh = createLayoutMesh({
        snapshot,
        initialTree: { a: RECEIVER_IDS, b: ['a'], c: ['a'] },
        sessionIds: SESSION_IDS,
        openEdgePeerIds: (sessionId) => sessionId === 'a' ? RECEIVER_IDS : ['a'],
        copyBudget: 1_000,
        inboundStoresBySessionId: inboundStores,
        originStores: senderStores.rtc,
        onOriginSettlement: settle
    });
    const wsHeard: Record<ReceiverId, string[]> = { b: [], c: [] };
    const sockets = await openRoomSockets(snapshot, (sessionId) => ({
        sessionId,
        inboundStores: sessionId === 'a' ? undefined : inboundStores[sessionId],
        outboundStores: sessionId === 'a' ? senderStores.ws : undefined,
        onSettlement: sessionId === 'a' ? settle : () => {}
    }));
    for (const peerId of RECEIVER_IDS) {
        sockets.clients.get(peerId)!.client.onAnyInboxMessageDo('application', {
            onMessage: async (message) => {
                wsHeard[peerId].push(toMessageName(message));
            }
        });
    }
    const dispatchSend = createSenderDispatch(snapshot, registry, sockets.clients.get('a')!.client, mesh);
    const carryWs = createWsExchange(sockets);
    return {
        send: (name, ack) => {
            const message = createOrderedCommand(name, ack, strategy);
            const carrier = strategy === 'ws' ? 'ws' : 'rtc';
            const handle = registry.open({ message, carrier, readDeadlineEpochMs: Date.now });
            dispatchSend(message, carrier, strategy === 'rtc-with-ws-fallback');
            return handle;
        },
        play: async (milliseconds) => {
            for (let elapsedMs = 0; elapsedMs < milliseconds; elapsedMs += EXCHANGE_STEP_MS) {
                await advanceSettlingWebCrypto(EXCHANGE_STEP_MS);
                await exchangeUntilQuiet(mesh);
                await carryWs();
            }
        },
        get heard() {
            return {
                b: [...mesh.peers.get('b')!.delivered.map(toMessageName), ...wsHeard.b],
                c: [...mesh.peers.get('c')!.delivered.map(toMessageName), ...wsHeard.c]
            };
        }
    };
}

function createLongStaySnapshot(): GroupSnapshot {
    const snapshot = createOriginSnapshot(SESSION_IDS, 4);
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: Date.now() + ROOM_STAY_MS }))
    };
}

/** A command as the browser sender builds it: its lane's own lifetime, an ordering key and no sequence. */
function createOrderedCommand(name: string, ack: ALAckMode, strategy: OrderedRoomStrategy): ALMessage {
    const options = { ack, reliability: 'at-least-once', ttlMs: BrowserRallarMessageSender.DEFAULT_MESSAGE_TTL_MS } as const;
    const base = {
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'room.commands', resourceId: name, contextId: ORIGIN_ROOM.groupId },
        typeId: 'room.command.v1',
        resource: { name }
    };
    return strategy === 'ws'
        ? newALBroadcastMessage({ ...base, scope: 'room', options: { ...options, groupRef: ORIGIN_ROOM, ordering: { orderingKey: 'commands' } } })
        : newALMulticastMessage({ ...base, groupRef: ORIGIN_ROOM, options: { ...options, orderingKey: 'commands' } });
}

function toMessageName(message: ALMessage): string {
    return JSON.parse(message.payload.resource).name;
}

function createSenderDispatch(
    snapshot: GroupSnapshot,
    registry: BrowserRallarDeliveryRegistry,
    ws: WsQueueBoxClientService,
    mesh: LayoutMesh
): (message: ALMessage, carrier: 'rtc' | 'ws', canFallback: boolean) => void {
    const middleware = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: 'a' },
        middleware: {
            wsTopicPolicy: { defaultFanout: 'live-only' },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: (message) => ws.enqueueOutboxIfAbsent(message),
                enqueueHandedOverIfAbsent: (message) => ws.enqueueHandedOverIfAbsent(message)
            },
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: (message, gap) => mesh.origin.manager.enqueueLegIfAbsent(message, gap ?? 'hold'),
                handOverOutbox: (msgId) => mesh.origin.manager.handOver(msgId)
            }
        }
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(registry, {
        deliverySettlements: feed,
        readMiddleware: () => middleware,
        readRtcCaptureReceipt: () => undefined
    }, () => middleware.session);
    sessionDeliveries.beginSession(middleware.session);
    feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries: registry,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readRoomSessions: () => snapshot.activeSessions,
        readPublicationPermissions: () => undefined
    });
    return (message, carrier, canFallback) => {
        dispatch.send({
            requestedConfiguration: undefined,
            rtcCapture: { status: 'unavailable', reason: 'absent' },
            context: middleware,
            carrier,
            message,
            canFallback,
            admittedCopy: false,
            payloadIssues: [],
            access: 'members',
            onStorageUnavailable: 'refuse',
            publication: undefined
        });
    };
}

async function openRoomSockets(
    snapshot: GroupSnapshot,
    toClientInput: (sessionId: SessionId) => WsClientInput
): Promise<RoomSockets> {
    const serverSocket = new JsonWebSocketServer();
    const serverNatives = new Map<SessionId, SimulatedWebSocket>();
    for (const sessionId of SESSION_IDS) {
        const native = new SimulatedWebSocket(`ws://server/${sessionId}`);
        await native.open();
        attachTestWebSocket(serverSocket, new ConnectionContext({ id: sessionId, socket: native }));
        serverNatives.set(sessionId, native);
    }
    startRoomServer(serverSocket, snapshot);
    const clients = new Map<SessionId, RoomSocket>();
    for (const sessionId of SESSION_IDS) {
        clients.set(sessionId, await openRoomClient(toClientInput(sessionId)));
    }
    return { clients, serverNatives };
}

function startRoomServer(socket: JsonWebSocketServer, snapshot: GroupSnapshot): void {
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(),
        socket,
        name: 'server',
        queueEngine: engine,
        forwardsRoomScopedMessages: false,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerIdForConnection: (connectionId) => connectionId,
            resolvePeerRecipients: (peerId) => [{ peerId, connectionId: peerId }],
            resolveGroupRecipients: () => SESSION_IDS.map((peerId) => ({ peerId, connectionId: peerId }))
        },
        readAuthenticatedConnectionScope: () => ({
            scope: { applicationId: ORIGIN_ROOM.applicationId, workspaceId: ORIGIN_ROOM.workspaceId },
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        })
    });
    onTestFinished(() => service.dispose());
    new RallarServerWsRouter(service, {
        grantedTopics: new WsGrantedTopicSet(),
        fastMessages: NO_FAST_MESSAGES,
        defaultFanout: 'live-only',
        authorizeRoomMessage: createGroupRoomWsAuthorizer({
            readPublicationAuthority: () => Promise.reject(new Error('A members topic reads no publication authority.')),
            readGroupSnapshot: () => snapshot,
            readPreActivationAppData: () => 'allowed',
            nowEpochMs: Date.now
        }),
        nowEpochMs: Date.now
    }).install();
    engine.start();
}

async function openRoomClient(input: WsClientInput): Promise<RoomSocket> {
    const socket = new JsonWebSocketClient(`ws://client/${input.sessionId}`, createPassThroughTransportFaultPort());
    onTestFinished(() => socket.close());
    const clientNative = await openConnectingWebSocket(socket, socket.connect());
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const client = createDefaultWsQueueBoxClientService({
        qosProvider: {},
        outbox: new InMemoryQueueBox(),
        socket,
        sessionId: input.sessionId,
        serverPeerId: 'server',
        inboundStores: input.inboundStores,
        outboundStores: input.outboundStores,
        queueEngine: engine,
        onOrderingSkip: () => {},
        outboundSettlements: input.onSettlement
    });
    onTestFinished(() => client.close());
    client.enableDefaultCallbacks();
    engine.start();
    return { client, clientNative };
}

/** Carries each new frame of every socket to its other end, until no socket has one. */
function createWsExchange(sockets: RoomSockets): () => Promise<void> {
    const directions = SESSION_IDS.flatMap((sessionId) => {
        const client = sockets.clients.get(sessionId)!.clientNative;
        const server = sockets.serverNatives.get(sessionId)!;
        return [{ from: client, to: server, carried: 0 }, { from: server, to: client, carried: 0 }];
    });
    return async () => {
        for (let moved = true; moved;) {
            moved = false;
            for (const direction of directions) {
                for (const frame of direction.from.sent.slice(direction.carried)) {
                    direction.carried += 1;
                    moved = true;
                    await direction.to.receive(frame);
                }
            }
            await advanceSettlingWebCrypto(0);
        }
    };
}
