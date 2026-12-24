import type { ServerWebSocket, WebSocketHandler } from 'bun';

import { SOCKET_COMPRESSION_MODES, type SocketCompressionMode } from './socket-compression-modes.ts';

/**
 * Loaded into an unchanged API-v1 with `BUN_OPTIONS=--preload`: compresses every socket the API serves, and answers
 * the API process's CPU and memory on `WIRE_TRIAL_STATS_PORT`.
 */
const mode = process.env.WIRE_TRIAL_MODE as SocketCompressionMode;
const perMessageDeflate = SOCKET_COMPRESSION_MODES[mode];
const serve = Bun.serve;

serve({
    hostname: '127.0.0.1',
    port: Number(process.env.WIRE_TRIAL_STATS_PORT),
    fetch: () => {
        const { user, system } = process.cpuUsage();
        return Response.json({ cpuMs: (user + system) / 1000, rssBytes: process.memoryUsage.rss() });
    }
});

Bun.serve = ((options: { readonly websocket: WebSocketHandler<object>; }) =>
    serve({
        ...options,
        websocket: {
            ...options.websocket,
            perMessageDeflate,
            open: (socket: ServerWebSocket<object>) => {
                // Bun compresses only a send that asks for it, and API-v1's sends do not ask.
                const send = socket.send.bind(socket);
                socket.send = (frame) => send(frame, perMessageDeflate !== false);
                return options.websocket.open?.(socket);
            }
        }
    } as never)) as typeof Bun.serve;
