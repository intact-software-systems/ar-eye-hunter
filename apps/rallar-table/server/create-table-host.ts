import type { ScreenPairing } from '../../../packages/shared-server/game/screen-pairing/screen-pairing.ts';
import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { createDefaultBackgroundTimers } from '../../../packages/shared/resilience/timers.ts';
import { startRepeating } from '../../../packages/shared/resilience/timing/start-repeating.ts';

import { createTableScreenPairing } from './create-table-screen-pairing.ts';
import { DestinationRounds } from './destination-rounds.ts';
import { EventCourts } from './event-courts.ts';
import { GameNight } from './game-night.ts';
import { Offers } from './offers.ts';
import type { TableSnapshotStore } from './persistence/table-snapshot-store.ts';
import { Room } from './room.ts';
import { socketOpen, type TableSocket } from './table-socket.ts';
import { verifyPlayer } from './verify-player.ts';

interface RoomConnection {
    readonly target: string;
    readonly ws: TableSocket;
    readonly rooms: Map<string, Room>;
    readonly credentials: ApiJsonValue;
}

interface TableServices {
    readonly target: string;
    readonly rooms: Map<string, Room>;
    readonly offers: Offers;
    readonly courts: EventCourts;
    readonly destinations: DestinationRounds;
    readonly screens: ScreenPairing;
}

interface TableRequest {
    readonly ws: TableSocket;
    readonly path: string;
    readonly services: TableServices;
    readonly timeout: NodeJS.Timeout;
    readonly frame: string;
}

interface TableHost {
    connect(ws: TableSocket, path: string): void;
    close(): void;
}

export function createTableHost(target: string, snapshots?: () => Promise<TableSnapshotStore>): TableHost {
    const rooms = new Map<string, Room>();
    const offers = new Offers();
    const timers = createDefaultBackgroundTimers();
    const roundDependencies = {
        target,
        timers,
        random: Math.random,
        newMatchId: () => crypto.randomUUID()
    };
    const courts = new EventCourts({ ...roundDependencies, snapshots });
    const destinations = new DestinationRounds(roundDependencies);
    const screens = createTableScreenPairing(target, timers, courts);
    const stopExpiry = startRepeating({
        timers,
        firstRun: 'after-interval',
        intervalMs: 15000,
        run: () => screens.expire()
    });
    const services = { target, rooms, offers, courts, destinations, screens };

    function close() {
        stopExpiry();
        for (const room of rooms.values()) {
            room.end();
        }
        courts.end();
        destinations.end();
    }

    function connect(ws: TableSocket, path: string) {
        openTableSocket(ws, path, services);
    }

    return { connect, close };
}

function openTableSocket(ws: TableSocket, path: string, services: TableServices) {
    ws.on('error', () => ws.terminate());
    const timeout = setTimeout(() => ws.terminate(), 10000);
    ws.once('close', () => clearTimeout(timeout));
    ws.once('message', (frame) => receiveTableRequest({ ws, path, services, timeout, frame: frame.toString() }));
}

async function receiveTableRequest({ ws, path, services, timeout, frame }: TableRequest) {
    const { target, rooms, offers, courts, destinations, screens } = services;
    try {
        if (path === '/table-play' || path === '/table-round') {
            const credentials: ApiJsonValue = JSON.parse(frame);
            if (path === '/table-round') {
                const rounds = isApiJsonObject(credentials) && credentials.kind === 'destination'
                    ? destinations
                    : courts;
                await rounds.connect(ws, credentials);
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
        if (ws.readyState === socketOpen) {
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
    if (ws.readyState !== socketOpen) {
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
    room.connect({ socket: ws, player, credentials });
}
