import { RALLAR_CRDT_ROOM_TOPIC_ID } from '@shared/crdt/crdt-types.ts';
import type { WsTopicDelivery } from '@shared/services/ws-queue-box-server/scope/ws-topic-delivery.ts';
import type { RoomGuestSocket } from './room-guest-socket.ts';
import { ConnectionContext, type JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { replyToSocketClockRequest } from '@shared/websocket/socket-clock.ts';
import type { WSContext, WSEvents } from 'hono/ws';

export interface JsonWebSocketConnectionIdentity {
    readonly id: string;
    readonly generationId: string;
    readonly generationStartedAtEpochMs: number;
}

/**
 * The Bun WebSocket bridge: one upgraded socket's `hono/bun` events dispatched into the shared JSON server. The
 * events belong to one upgrade, so a replaced socket's close dispatches its own context and never evicts the
 * replacement (the server deletes a connection only while its map still points at that context).
 */
export function createJsonWebSocketEvents(
    socketServer: JsonWebSocketServer,
    identity: JsonWebSocketConnectionIdentity,
    clock: { readonly serverPeerId: string; readonly nowEpochMs: () => number; readonly guestSocket?: RoomGuestSocket; readonly topicDelivery?: WsTopicDelivery; }
): WSEvents<ConnectionContext.Socket> {
    const guest = clock.guestSocket;
    let connection: ConnectionContext | undefined;
    const toConnection = (ws: WSContext<ConnectionContext.Socket>): ConnectionContext =>
        new ConnectionContext({ ...identity, socket: guest?.wrap(toServerSocket(ws)) ?? toServerSocket(ws) });
    return {
        onOpen: (_event, ws) => {
            connection = toConnection(ws);
            if (socketServer.registerConnection(connection)) {
                if (guest) {
                    clock.topicDelivery?.restrict(RALLAR_CRDT_ROOM_TOPIC_ID, connection,
                        text => guest.authorizeDocumentDelivery(text, identity.generationId));
                }
                socketServer.dispatchConnectionOpen(connection);
            }
        },
        onMessage: async (event, ws) => {
            if (!connection || socketServer.connections.get(connection.id) !== connection) {
                return;
            }
            const reply = typeof event.data === 'string'
                ? replyToSocketClockRequest(event.data, clock.serverPeerId, clock.nowEpochMs)
                : undefined;
            if (reply !== undefined) {
                toServerSocket(ws).send(reply);
                return;
            }
            if (guest && (typeof event.data !== 'string' || !await guest.allowsInbound(event.data))) return;
            if (socketServer.connections.get(connection.id) === connection) {
                await socketServer.dispatchConnectionMessage(connection, event.data);
            }
        },
        onClose: (event, ws) => {
            guest?.close();
            socketServer.dispatchConnectionClose(connection ?? new ConnectionContext({ ...identity, socket: toServerSocket(ws) }), event.code, event.reason);
        }
    };
}

/** `WSContext.send` discards Bun's send status, so the server writes through the raw `ServerWebSocket`. */
function toServerSocket(ws: WSContext<ConnectionContext.Socket>): ConnectionContext.Socket {
    if (ws.raw === undefined) {
        throw new Error('hono/bun hands every WebSocket event its ServerWebSocket');
    }
    return ws.raw;
}
