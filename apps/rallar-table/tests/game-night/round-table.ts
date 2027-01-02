import { once } from 'node:events';
import { createServer } from 'node:http';
import type { Socket } from 'node:net';
import {
    expect,
    onTestFinished,
    vi
} from 'vitest';
import { WebSocket } from 'ws';

import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import type { NightGame } from '../../public-description.ts';
import { attachTables } from '../../server/attach-tables.ts';
import type { TableSnapshotStore } from '../../server/persistence/table-snapshot-store.ts';
import { nightTitle } from '../../src/game-night/round.ts';

export interface RoundClient {
    readonly socket: WebSocket;
    send(command: ApiJsonObject): void;
    read(): Promise<ApiJsonObject>;
}

export interface RoundTable {
    readonly event: GuestEvent;
    tournament(principalId: string, revision: number, command: ApiJsonObject): Promise<ApiJsonObject>;
    display(request: ApiJsonObject, principalId?: string): Promise<ApiJsonObject>;
    station(request: ApiJsonObject, principalId?: string): Promise<ApiJsonObject>;
    lobby(principalId: string, changes?: ApiJsonObject): Promise<RoundClient>;
    connect(principalId: string, watch: boolean, changes?: ApiJsonObject): Promise<RoundClient>;
}

const groups = 'https://rallar.test/api/state/apps/rallar-table/workspaces/default/groups/';
const lobby = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'night' };

class GuestEvent {
    readonly admitted = new Set(['organizer', 'visitor', 'player-a', 'player-b']);
    organizerId = 'organizer';
    closesAt = Date.now() + 60000;
    occurrence = 1;
    availableSeats = 2;
    mixed = false;
    matchedActivity?: string;
    courtActivity?: string;
    courtCapacity = 2;
    title: string;
    inactive: string | undefined;
    players = ['player-a', 'player-b'];
    deadline: number | null = null;
    source = 'durable';
    workspaceId = 'default';
    returnedPrincipal?: string;

    constructor(title: string) {
        this.title = title;
    }

    read(url: string, request: RequestInit) {
        const headers = new Headers(request.headers);
        const principalId = headers.get('x-client-id');
        if (
            !principalId || !this.admitted.has(principalId) ||
            headers.get('authorization') !== 'Bearer fixture-' + principalId
        ) {
            return new Response(null, { status: 403 });
        }
        if (url === groups + 'night/event') {
            return Response.json(this.view(this.returnedPrincipal ?? principalId));
        }
        if (url === groups + 'night') {
            return this.group('night', [...this.admitted]);
        }
        if (url === groups + 'court' && this.players.includes(principalId)) {
            return this.group('court', this.players);
        }
        return new Response(null, { status: 403 });
    }

    view(principalId: string): RoomEvent.View {
        const index = this.players.indexOf(principalId);
        const { occurrence, deadline, closesAt } = this;
        return {
            principalId,
            ...(this.matchedActivity && { matchedActivity: this.matchedActivity }),
            isOrganizer: principalId === this.organizerId,
            lobby: { ...lobby, workspaceId: this.workspaceId },
            revision: 10 * occurrence,
            closesAt,
            closed: false,
            courts: this.courtActivity
                ? [
                    { groupId: 'first', capacity: 2, occurrence: 1, availableSeats: 2, activity: 'checkers' },
                    {
                        groupId: 'court',
                        capacity: this.courtCapacity,
                        occurrence,
                        availableSeats: this.availableSeats,
                        activity: this.courtActivity
                    }
                ]
                : this.mixed
                ? [
                    { groupId: 'human', capacity: 2, occurrence: 1, availableSeats: 0 },
                    { groupId: 'court', capacity: 1, occurrence, availableSeats: this.availableSeats }
                ]
                : [{ groupId: 'court', capacity: 2, occurrence, availableSeats: this.availableSeats }],
            queue: null,
            proposals: [],
            handover: null,
            lastExpiredOffer: null,
            offer: index < 0 ? null : {
                groupId: 'court',
                occurrence,
                deadline,
                partyId: 'party-' + principalId,
                offerRevision: 10 * occurrence - 2 + index
            }
        };
    }

    group(groupId: string, players: readonly string[]) {
        const snapshot = createGroupSnapshotFixture({ ...lobby, groupId, sessionIds: ['admin', ...players] });
        const activeSessions = snapshot.activeSessions.slice(1).filter((session) =>
            session.principalId !== this.inactive
        ).map((session) => ({
            ...session,
            sessionId: 'session-' + session.principalId,
            expiresAtEpochMs: this.closesAt
        }));
        return Response.json({
            ...snapshot,
            group: { ...snapshot.group, displayName: this.title },
            activeSessions,
            onlineMemberCount: activeSessions.length
        }, {
            headers: {
                'Rallar-State-Source': this.source,
                'Rallar-Group-Revision': '1',
                'Rallar-Presence-Revision': String(snapshot.causalRevision.presenceRevision)
            }
        });
    }
}

interface RefereeConfig {
    readonly closesAt: number;
    snapshots(): Promise<TableSnapshotStore>;
}

export async function startTable(game: NightGame = 'checkers', config?: RefereeConfig): Promise<RoundTable> {
    const table = await openTable(game, config);
    const guest = await table.lobby('organizer');
    expect(await guest.read()).toEqual({ game });
    expect(await guest.read()).toEqual({ closed: 1000 });
    table.event.availableSeats = 0;
    return table;
}

export async function openTable(game: NightGame, config?: RefereeConfig): Promise<RoundTable> {
    const event = new GuestEvent(nightTitle(game, 'Alex'));
    vi.stubGlobal('fetch', event.read.bind(event));
    if (config) {
        event.closesAt = config.closesAt;
    }
    const host = await startReferee(config);
    function connect(principalId: string | undefined, ticket: ApiJsonObject, path = '/table-round') {
        const socket = new WebSocket('ws://' + host + path, {
            origin: 'http://' + host,
            handshakeTimeout: 1000
        });
        return openRound(
            socket,
            !principalId ? ticket : {
                principalId,
                sessionId: 'session-' + principalId,
                authorization: 'Bearer fixture-' + principalId,
                lobbyId: 'night',
                ...ticket
            }
        );
    }
    return {
        event,
        async tournament(principalId, revision, command) {
            const client = await connect(principalId, { command, revision }, '/table-tournament');
            return client.read();
        },
        async station(request, principalId) {
            const client = await connect(principalId, request, '/table-station');
            return client.read();
        },
        async display(request, principalId) {
            const client = await connect(principalId, request, '/table-display');
            return client.read();
        },
        lobby(principalId, changes) {
            return connect(principalId, { kind: 'lobby', ...changes });
        },
        connect(principalId, watch, changes) {
            return connect(principalId, {
                game,
                groupId: 'court',
                occurrence: event.occurrence,
                watch,
                ...changes
            });
        }
    };
}

export async function startReferee(config?: RefereeConfig) {
    const server = createServer();
    const connections = new Set<Socket>();
    server.on('connection', (connection) => connections.add(connection));
    attachTables(server, 'https://rallar.test', config?.snapshots);
    onTestFinished(async () => {
        for (const connection of connections) {
            connection.destroy();
        }
        server.close();
        await once(server, 'close');
        vi.unstubAllGlobals();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Missing test server');
    }
    return '127.0.0.1:' + address.port;
}

export async function openRound(socket: WebSocket, credentials: ApiJsonObject): Promise<RoundClient> {
    await once(socket, 'open');
    const reader = new ReadableStream<string | number>({
        start(controller) {
            socket.on('message', (frame) => controller.enqueue(frame.toString()));
            socket.once('close', (closed) => {
                controller.enqueue(closed);
                controller.close();
            });
        }
    }).getReader();
    socket.send(JSON.stringify(credentials));
    return {
        socket,
        send(command: ApiJsonObject) {
            socket.send(JSON.stringify(command));
        },
        async read() {
            const { value } = await reader.read();
            if (value === undefined) {
                throw new Error('Round already closed');
            }
            if (typeof value === 'number') {
                return { closed: value };
            }
            const view = JSON.parse(value);
            if (!isApiJsonObject(view)) {
                throw new Error('Expected a round view');
            }
            return view;
        }
    };
}
