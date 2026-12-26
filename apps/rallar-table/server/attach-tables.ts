import { randomInt } from 'node:crypto';
import type { HttpServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';

import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { createDefaultBackgroundTimers } from '../../../packages/shared/resilience/timers.ts';
import { startRepeating } from '../../../packages/shared/resilience/timing/start-repeating.ts';

import { DisplayPairing } from './display-pairing.ts';
import { EventCourts } from './event-courts.ts';
import { GameNight } from './game-night.ts';
import { Offers } from './offers.ts';
import { Room } from './room.ts';
import { verifyPlayer } from './verify-player.ts';

interface RoomConnection {
    readonly target: string;
    readonly ws: WebSocket;
    readonly rooms: Map<string, Room>;
    readonly credentials: ApiJsonValue;
}

interface TableServices {
    readonly target: string;
    readonly rooms: Map<string, Room>;
    readonly offers: Offers;
    readonly courts: EventCourts;
    readonly displays: DisplayPairing;
}

export function attachTables(server: HttpServer | null, target: string) {
    if (!server) {
        return;
    }
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 16384 });
    const rooms = new Map<string, Room>();
    const offers = new Offers();
    const timers = createDefaultBackgroundTimers();
    const courts = new EventCourts({
        target,
        timers,
        random: Math.random,
        newMatchId: () => crypto.randomUUID()
    });
    const displays = new DisplayPairing({ target, timers, courts, code: () => String(randomInt(100000, 1000000)) });
    const stopExpiry = startRepeating({
        timers,
        firstRun: 'after-interval',
        intervalMs: 15000,
        run: () => displays.expire()
    });
    const services = { target, rooms, offers, courts, displays };
    server.on('close', () => {
        stopExpiry();
        for (const room of rooms.values()) {
            room.end();
        }
        courts.end();
        sockets.close();
    });
    server.on('upgrade', (request, socket, head) => {
        const path = request.url;
        if (
            path !== '/table-play' && path !== '/table-offers' && path !== '/table-round' &&
            path !== '/table-display' &&
            path !== '/table-tournament'
        ) {
            return;
        }
        const origin = URL.parse(request.headers.origin ?? '');
        if (!origin || origin.host !== request.headers.host || !['https:', 'http:'].includes(origin.protocol)) {
            return socket.destroy();
        }
        sockets.handleUpgrade(request, socket, head, (ws) => {
            openTableSocket(ws, path, services);
        });
    });
}

function openTableSocket(ws: WebSocket, path: string, { target, rooms, offers, courts, displays }: TableServices) {
    ws.on('error', () => ws.terminate());
    const timeout = setTimeout(() => ws.terminate(), 10000);
    ws.once('close', () => clearTimeout(timeout));
    ws.once('message', async (frame) => {
        try {
            if (path !== '/table-play' && path !== '/table-round') {
                const response = path === '/table-offers'
                    ? await offers.respond(target, frame.toString())
                    : path === '/table-display'
                    ? await displays.respond(JSON.parse(frame.toString()))
                    : await courts.tournament(JSON.parse(frame.toString()));
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify(response));
                    ws.close();
                }
                return;
            }
            const credentials: ApiJsonValue = JSON.parse(frame.toString());
            if (path === '/table-round') {
                startHeartbeat(ws);
                await courts.connect(ws, credentials);
            }
            else {
                await connectRoom({ target, ws, rooms, credentials });
            }
            clearTimeout(timeout);
        }
        catch (error) {
            ws.close(error instanceof RangeError ? 4003 : 4002);
        }
    });
}

async function connectRoom({ target, ws, rooms, credentials }: RoomConnection) {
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
