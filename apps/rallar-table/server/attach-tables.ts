import type { HttpServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';

import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { createDefaultBackgroundTimers } from '../../../packages/shared/resilience/timers.ts';
import { startRepeating } from '../../../packages/shared/resilience/timing/start-repeating.ts';

import { GameNight } from './game-night.ts';
import { Offers } from './offers.ts';
import { Room } from './room.ts';
import { verifyPlayer } from './verify-player.ts';

export function attachTables(server: HttpServer | null, target: string) {
    if (!server) {
        return;
    }
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 16384 });
    const rooms = new Map<string, Room>();
    const offers = new Offers();
    server.on('close', () => {
        for (const room of rooms.values()) {
            room.end();
        }
        sockets.close();
    });
    server.on('upgrade', (request, socket, head) => {
        if (request.url !== '/table-play' && request.url !== '/table-offers') {
            return;
        }
        const origin = URL.parse(request.headers.origin ?? '');
        if (!origin || origin.host !== request.headers.host || !['https:', 'http:'].includes(origin.protocol)) {
            return socket.destroy();
        }
        sockets.handleUpgrade(request, socket, head, (ws) => {
            ws.on('error', () => ws.terminate());
            const timeout = setTimeout(() => ws.terminate(), 10000);
            ws.once('close', () => clearTimeout(timeout));
            ws.once('message', async (frame) => {
                try {
                    if (request.url === '/table-offers') {
                        const response = await offers.respond(target, frame.toString());
                        if (ws.readyState === WebSocket.OPEN) {
                            ws.send(JSON.stringify(response));
                            ws.close();
                        }
                        return;
                    }
                    const credentials: ApiJsonValue = JSON.parse(frame.toString());
                    const player = await verifyPlayer(target, credentials);
                    if (ws.readyState !== WebSocket.OPEN) {
                        return;
                    }
                    if (!player) {
                        return ws.close(4001);
                    }
                    let room = rooms.get(player.groupId);
                    if (!room) {
                        if (isApiJsonObject(credentials) && credentials.reconnect === true) {
                            return ws.close(4004);
                        }
                        const night = new GameNight(player);
                        room = new Room({ night, target, player, remove: () => rooms.delete(player.groupId) });
                        rooms.set(player.groupId, room);
                    }
                    startHeartbeat(ws);
                    room.connect({ socket: ws, player, credentials });
                    clearTimeout(timeout);
                }
                catch (error) {
                    ws.close(error instanceof RangeError ? 4003 : 4002);
                }
            });
        });
    });
}

function startHeartbeat(socket: WebSocket) {
    let waiting = false;
    socket.on('pong', () => {
        waiting = false;
    });
    const stop = startRepeating({
        timers: createDefaultBackgroundTimers(),
        firstRun: 'after-interval',
        intervalMs: 15000,
        run() {
            if (waiting) {
                return socket.terminate();
            }
            waiting = true;
            socket.ping();
        }
    });
    socket.once('close', stop);
}
