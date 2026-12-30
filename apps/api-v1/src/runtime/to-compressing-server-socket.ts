import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

/** Below this a frame is a clock reply or a bare signal, never an AL message, and gains little from compression. */
export const MIN_COMPRESSED_FRAME_CHARACTERS = 256;

/** Bun's `ServerWebSocket` compresses a frame only when the send asks for it, whatever the connection negotiated. */
export interface BunServerSocket extends ConnectionContext.Socket {
    send(text: string, compress?: boolean): number;
    /** Bun's own count; a stand-in without one holds nothing. */
    getBufferedAmount?(): number;
}

/**
 * The one way the server writes to a connection, so that every frame that has to wait is counted. On a connection that
 * negotiated no compression, Bun ignores the request and sends the frame as it is. A write that also drains the socket
 * hides its own frame from the count, which then says that the socket drained less than it did, never more.
 */
export function toCompressingServerSocket(socket: BunServerSocket): ConnectionContext.Socket {
    const getUnsentBytes = () => socket.getBufferedAmount?.() ?? 0;
    let queuedBytes = 0;
    return {
        get readyState() {
            return socket.readyState;
        },
        getUnsentBytes,
        getQueuedBytes: () => queuedBytes,
        close: (code, reason) => socket.close(code, reason),
        send: (text) => {
            const unsentBytes = getUnsentBytes();
            const status = socket.send(text, text.length >= MIN_COMPRESSED_FRAME_CHARACTERS);
            queuedBytes += Math.max(0, getUnsentBytes() - unsentBytes);
            return status;
        }
    };
}
