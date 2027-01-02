import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import {
    ConnectionContext,
    DROPPED_FRAME,
    type JsonWebSocketServer
} from '@shared/websocket/json-web-socket-server.ts';
import { replyToSocketClockRequest, SOCKET_CLOCK_REPLY_PREFIX } from '@shared/websocket/socket-clock.ts';
import type { WSContext, WSEvents } from 'hono/ws';
import { OversizedSocketMessages } from './oversized-socket-messages.ts';
import type { RoomGuestSocket } from './room-guest-socket.ts';
import { toCompressingServerSocket } from './to-compressing-server-socket.ts';

/** RFC 6455's "message too big", the code Bun itself closes with past 1 MiB. */
const OVERSIZED_MESSAGES_CLOSE = { code: 1009, reason: 'Too many oversized messages' };

export interface JsonWebSocketConnectionIdentity {
    readonly id: string;
    readonly generationId: string;
    readonly generationStartedAtEpochMs: number;
    /** Greater for a newer connection of the id: the server keeps the newest one. */
    readonly generationVersion: number;
}

/**
 * The Bun WebSocket bridge: one upgraded socket's `hono/bun` events dispatched into the shared JSON server. The
 * events belong to one upgrade, so a replaced socket's close dispatches its own context and never evicts the
 * replacement (the server deletes a connection only while its map still points at that context).
 */
export function createJsonWebSocketEvents(
    socketServer: JsonWebSocketServer,
    identity: JsonWebSocketConnectionIdentity,
    clock: {
        readonly serverPeerId: string;
        readonly build: PlatformBuild | null;
        readonly nowEpochMs: () => number;
        readonly guestSocket?: RoomGuestSocket;
    }
): WSEvents<ConnectionContext.Socket> {
    const guest = clock.guestSocket;
    const oversizedMessages = new OversizedSocketMessages();
    let connection: ConnectionContext | undefined;
    const sendToGuest = (message: ALMessage): boolean =>
        connection !== undefined && socketServer.trySendEncodedToContext(connection, socketServer.encode(message));
    const toConnection = (ws: WSContext<ConnectionContext.Socket>): ConnectionContext => {
        const socket = toCompressingServerSocket(toServerSocket(ws));
        return new ConnectionContext({ ...identity, socket: guest?.wrap(socket, sendToGuest) ?? socket });
    };
    return {
        onOpen: (_event, ws) => {
            connection = toConnection(ws);
            if (socketServer.registerConnection(connection, identity.generationVersion)) {
                socketServer.dispatchConnectionOpen(connection);
            }
        },
        onMessage: async (event, ws) => {
            if (!connection || socketServer.connections.get(connection.id) !== connection) {
                return;
            }
            const reply = typeof event.data === 'string'
                ? replyToSocketClockRequest(event.data, clock, clock.nowEpochMs)
                : undefined;
            if (reply !== undefined) {
                if (toServerSocket(ws).send(reply) !== DROPPED_FRAME) {
                    socketServer.reportFrameSent({
                        topicId: SOCKET_CLOCK_REPLY_PREFIX.trimEnd(),
                        byteLength: computeUtf8ByteLength(reply)
                    });
                }
                return;
            }
            const receivedAtEpochMs = clock.nowEpochMs();
            const rejection = await socketServer.dispatchConnectionMessage(connection, event.data);
            if (oversizedMessages.recordAt(rejection, receivedAtEpochMs)) {
                console.warn(`WebSocket ${connection.id} closed: too many oversized messages`);
                connection.socket.close(OVERSIZED_MESSAGES_CLOSE.code, OVERSIZED_MESSAGES_CLOSE.reason);
            }
        },
        onClose: (event, ws) => {
            guest?.close();
            socketServer.dispatchConnectionClose(
                connection ?? new ConnectionContext({ ...identity, socket: toServerSocket(ws) }),
                event.code,
                event.reason
            );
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
