import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

/** Below this a frame is a clock reply or a bare signal, never an AL message, and gains little from compression. */
export const MIN_COMPRESSED_FRAME_CHARACTERS = 256;

/** Bun's `ServerWebSocket` compresses a frame only when the send asks for it, whatever the connection negotiated. */
export interface BunServerSocket extends ConnectionContext.Socket {
    send(text: string, compress?: boolean): number;
    /** Bun's own count; a stand-in without one holds nothing. */
    getBufferedAmount?(): number;
}

/** On a connection that negotiated no compression, Bun ignores the request and sends the frame as it is. */
export function toCompressingServerSocket(socket: BunServerSocket): ConnectionContext.Socket {
    return {
        get readyState() {
            return socket.readyState;
        },
        getUnsentBytes: () => socket.getBufferedAmount?.() ?? 0,
        close: (code, reason) => socket.close(code, reason),
        send: (text) => socket.send(text, text.length >= MIN_COMPRESSED_FRAME_CHARACTERS)
    };
}
