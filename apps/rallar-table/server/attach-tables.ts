import { randomInt } from 'node:crypto';
import type { HttpServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';

import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { createDefaultBackgroundTimers } from '../../../packages/shared/resilience/timers.ts';
import { startRepeating } from '../../../packages/shared/resilience/timing/start-repeating.ts';

import { EventCourts } from './event-courts.ts';
import { GameNight } from './game-night.ts';
import { Offers } from './offers.ts';
import type { TableSnapshotStore } from './persistence/table-snapshot-store.ts';
import { Room } from './room.ts';
import { ScreenPairing } from './screen-pairing.ts';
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
    readonly screens: ScreenPairing;
}

interface TableRequest {
    readonly ws: WebSocket;
    readonly path: string;
    readonly services: TableServices;
    readonly timeout: NodeJS.Timeout;
    readonly frame: string;
}

export function attachTables(server: HttpServer | null, target: string, snapshots?: () => Promise<TableSnapshotStore>) {
    if (!server) {
        return;
    }
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 16384 });
    const rooms = new Map<string, Room>();
    const offers = new Offers();
    const timers = createDefaultBackgroundTimers();
    const courts = new EventCourts({
        snapshots,
        target,
        timers,
        random: Math.random,
        newMatchId: () => crypto.randomUUID()
    });
    const screens = new ScreenPairing({ target, timers, courts, code: () => String(randomInt(100000, 1000000)) });
    const stopExpiry = startRepeating({
        timers,
        firstRun: 'after-interval',
        intervalMs: 15000,
        run: () => screens.expire()
    });
    const services = { target, rooms, offers, courts, screens };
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
            path !== '/table-display' && path !== '/table-station' &&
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

function openTableSocket(ws: WebSocket, path: string, services: TableServices) {
    ws.on('error', () => ws.terminate());
    const timeout = setTimeout(() => ws.terminate(), 10000);
    ws.once('close', () => clearTimeout(timeout));
    ws.once('message', (frame) => receiveTableRequest({ ws, path, services, timeout, frame: frame.toString() }));
}

async function receiveTableRequest({ ws, path, services, timeout, frame }: TableRequest) {
    const { target, rooms, offers, courts, screens } = services;
    try {
        if (path === '/table-play' || path === '/table-round') {
            const credentials: ApiJsonValue = JSON.parse(frame);
            if (path === '/table-round') {
                startHeartbeat(ws);
                await courts.connect(ws, credentials);
            }
            else {
                await connectRoom({ target, ws, rooms, credentials });
            }
            clearTimeout(timeout);
            return;
        }

        const response = path === '/table-offers'
            ? await offers.respond(target, frame)
            : path === '/table-tournament'
            ? await courts.tournament(JSON.parse(frame))
            : await screens.respond(path === '/table-display' ? 'display' : 'station', JSON.parse(frame));
        if (ws.readyState === WebSocket.OPEN) {
            if (response === undefined) {
                return ws.close(1013);
            }
            ws.send(JSON.stringify(response));
            ws.close();
        }
    }
    catch (error) {
        ws.close(error instanceof RangeError ? 4003 : 4002);
    }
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
