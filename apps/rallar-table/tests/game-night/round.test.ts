import { once } from 'node:events';
import { createServer } from 'node:http';
import type { Socket } from 'node:net';
import {
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';
import { WebSocket } from 'ws';

import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { attachTables } from '../../server/attach-tables.ts';

interface RoundClient {
    readonly socket: WebSocket;
    send(command: ApiJsonObject): void;
    read(): Promise<ApiJsonObject>;
}

interface RoundTable {
    readonly event: GuestEvent;
    connect(principalId: string, watch: boolean, changes?: ApiJsonObject): Promise<RoundClient>;
}

interface StartedMatch {
    readonly red: RoundClient;
    readonly ivory: RoundClient;
    readonly match: ApiJsonObject;
    readonly opening: ApiJsonObject;
}

const groups = 'https://rallar.test/api/state/apps/rallar-table/workspaces/default/groups/';
const lobby = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'night' };

it('refuses an unverified watcher before disclosing any board', async () => {
    const table = await startTable();
    const visitor = await table.connect('outsider', true);
    expect(await visitor.read()).toEqual({ closed: 4001 });
});

it('rejects a private event view issued for another principal or workspace', async () => {
    const table = await startTable();
    table.event.workspaceId = 'unrelated';
    const crossScope = await table.connect('visitor', true);
    expect(await crossScope.read()).toEqual({ closed: 4001 });

    table.event.workspaceId = 'default';
    table.event.returnedPrincipal = 'player-a';
    const wrongPrincipal = await table.connect('visitor', true);
    expect(await wrongPrincipal.read()).toEqual({ closed: 4001 });
});

it.each(['organizer', 'visitor', 'player-a'])(
    'keeps a watcher connection for %s read-only even when sending legal moves and interrupts',
    async (principalId) => {
        const table = await startTable();
        const { red, match, opening } = await startMatch(table);
        const watcher = await table.connect(principalId, true);
        const view = await watcher.read();
        expect(view).toEqual({ seat: null, ready: 2, paused: false, interrupted: false, match });
        expect(JSON.stringify(view)).not.toMatch(/session-|fixture-|party-|recovery-|organizer|player-/);

        watcher.send(opening);
        expect(await watcher.read()).toEqual(view);
        watcher.send({ kind: 'interrupt', id: match.id, revision: 0 });
        expect(await watcher.read()).toEqual(view);

        red.send(opening);
        const update = await watcher.read();
        expect(JSON.stringify(update)).not.toMatch(/session-|fixture-|party-|recovery-|organizer|player-/);
        expect(update).toMatchObject({
            seat: null,
            interrupted: false,
            match: { revision: 1, position: { side: 1, board: { b4: 'red' } } }
        });
    }
);

it('requires both a confirmed offer and its active court session', async () => {
    const table = await startTable();
    const host = await table.connect('organizer', false);
    expect(await host.read()).toEqual({ closed: 4001 });

    table.event.deadline = Date.now() + 10000;
    const waiting = await table.connect('player-a', false);
    expect(await waiting.read()).toEqual({ closed: 4001 });
    table.event.deadline = Date.now() - 10000;
    const expired = await table.connect('player-a', false);
    expect(await expired.read()).toEqual({ closed: 4001 });

    table.event.deadline = null;
    const wrongSession = await table.connect('player-a', false, { sessionId: 'session-player-b' });
    expect(await wrongSession.read()).toEqual({ closed: 4001 });
    table.event.source = 'cache';
    const cached = await table.connect('player-a', false);
    expect(await cached.read()).toEqual({ closed: 4001 });
});

it('never starts a replacement match when asked to recover a lost position', async () => {
    const table = await startTable();
    const returning = await table.connect('player-a', false, { reconnect: true });

    const interrupted = { interrupted: true, paused: false };
    expect(await returning.read()).toMatchObject(interrupted);
    const opposite = await table.connect('player-b', false);
    expect(await opposite.read()).toMatchObject(interrupted);
    const replacement = await table.connect('player-a', false, { reconnect: false });
    const view = await replacement.read();
    expect(view).toMatchObject(interrupted);
    expect(view).not.toHaveProperty('match');
    const watcher = await table.connect('organizer', true);
    expect(await watcher.read()).toMatchObject(interrupted);

    table.event.occurrence++;
    await startMatch(table);
});

it('cannot interrupt a fresh round by reconnecting as a watcher', async () => {
    const table = await startTable();
    const watcher = await table.connect('visitor', true, { reconnect: true });
    expect(await watcher.read()).toMatchObject({ ready: 0, interrupted: false });
    await startMatch(table);
});

it.each(['event', 'court', 'timeout'])('keeps a seat recoverable on a temporary %s failure', async (failure) => {
    const table = await startTable();
    const { red, ivory, match, opening } = await startMatch(table);
    const available = fetch;
    vi.stubGlobal('fetch', async (url: string, request: RequestInit) => {
        if (new Headers(request.headers).get('x-client-id') === 'player-a') {
            if (failure === 'timeout') {
                throw new DOMException('Timeout', 'TimeoutError');
            }
            if (url.endsWith('/' + failure)) {
                return new Response(null, { status: 503 });
            }
        }
        return available(url, request);
    });
    red.send(opening);
    expect(await red.read()).toEqual({ closed: 1013 });
    expect(await ivory.read()).toMatchObject({ match, paused: true });

    vi.stubGlobal('fetch', available);
    const restored = await table.connect('player-a', false, { reconnect: true });
    expect(await restored.read()).toMatchObject({ match, paused: false });
    restored.send(opening);
    expect(await restored.read()).toMatchObject({ match: { revision: 1 } });
});

it('counts a claimed seat only once and binds colors to the offers even when the second player arrives first', async () => {
    const table = await startTable();
    const previous = await table.connect('player-b', false);
    expect(await previous.read()).toMatchObject({ ready: 1 });
    const ivory = await table.connect('player-b', false);
    expect(await previous.read()).toEqual({ closed: 4003 });
    const waiting = await ivory.read();
    expect(waiting).toMatchObject({ ready: 1 });
    expect(waiting).not.toHaveProperty('match');

    const red = await table.connect('player-a', false);
    expect(await red.read()).toMatchObject({ seat: 0, ready: 2, match: { revision: 0 } });
    expect(await ivory.read()).toMatchObject({ seat: 1, ready: 2, match: { revision: 0 } });
});

it('refuses a revoked player command and prevents substitution in the live match', async () => {
    const table = await startTable();
    const { red, ivory, match, opening } = await startMatch(table);
    table.event.players = ['visitor', 'player-b'];
    red.send(opening);
    expect(await red.read()).toEqual({ closed: 4001 });
    expect(await ivory.read()).toMatchObject({ paused: true, ready: 1, interrupted: false, match });
    const substitute = await table.connect('visitor', false);
    expect(await substitute.read()).toEqual({ closed: 4001 });
});

it('discards a move still being verified when another socket recovers the same seat', async () => {
    const table = await startTable();
    const { red, match, opening } = await startMatch(table);
    const checking = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const available = fetch;
    vi.stubGlobal(
        'fetch',
        vi.fn(available).mockImplementationOnce(async (url, request) => {
            checking.resolve();
            await resume.promise;
            return available(url, request);
        })
    );

    red.send(opening);
    await checking.promise;
    const replacement = await table.connect('player-a', false, { reconnect: true });
    expect(await red.read()).toEqual({ closed: 4003 });
    resume.resolve();
    expect(await replacement.read()).toMatchObject({ seat: 0, paused: false, match });
    replacement.send(opening);
    expect(await replacement.read()).toMatchObject({ match: { revision: 1, position: { side: 1 } } });
});

it('accepts a turn once and rejects out-of-turn, illegal, stale and foreign commands', async () => {
    const table = await startTable();
    const { red, ivory, match, opening } = await startMatch(table);

    ivory.send(opening);
    expect(await ivory.read()).toMatchObject({ match });
    red.send({ ...opening, action: ['a3', 'e5'] });
    expect(await red.read()).toMatchObject({ match });
    red.send({ ...opening, id: 'different-match' });
    expect(await red.read()).toMatchObject({ match });

    red.send(opening);
    const moved = await red.read();
    expect(moved).toMatchObject({ match: { revision: 1, history: ['a3–b4'], position: { side: 1 } } });
    expect(await ivory.read()).toMatchObject({ match: moved.match });
    red.send(opening);
    expect(await red.read()).toEqual(moved);

    const reply = { ...opening, action: ['b6', 'a5'] };
    ivory.send(reply);
    expect(await ivory.read()).toMatchObject({ match: moved.match });
    ivory.send({ ...reply, revision: 1 });
    expect(await ivory.read()).toMatchObject({ match: { revision: 2, position: { board: { a5: 'ivory' } } } });
});

it('pauses after losing a player and resumes the same position until confirmed interruption', async () => {
    const table = await startTable();
    const { red, ivory, match, opening } = await startMatch(table);
    red.send(opening);
    const moved = await ivory.read();
    expect(moved).toMatchObject({ match: { revision: 1 } });
    red.socket.terminate();
    expect(await ivory.read()).toMatchObject({ paused: true, interrupted: false, match: moved.match });

    ivory.send({ ...opening, revision: 1, action: ['b6', 'a5'] });
    expect(await ivory.read()).toMatchObject({ paused: true, match: moved.match });
    const restored = await table.connect('player-a', false, { reconnect: true });
    expect(await restored.read()).toMatchObject({ seat: 0, paused: false, match: moved.match });
    expect(await ivory.read()).toEqual(moved);

    const interrupt = { kind: 'interrupt', id: match.id, revision: 1 };
    restored.send({ ...interrupt, revision: 0 });
    expect(await restored.read()).toMatchObject({ interrupted: false, match: moved.match });
    restored.send(interrupt);
    const interrupted = await ivory.read();
    expect(interrupted.interrupted).toBe(true);
    expect(interrupted.match).toEqual(moved.match);
    expect(interrupted.match).not.toHaveProperty('result');
    ivory.send({ ...opening, revision: 1, action: ['b6', 'a5'] });
    expect(await ivory.read()).toEqual(interrupted);
});

it('rechecks watcher admission before sending another position', async () => {
    const table = await startTable();
    const { red, opening } = await startMatch(table);
    const visitor = await table.connect('visitor', true);
    expect(await visitor.read()).toMatchObject({ seat: null, match: { revision: 0 } });
    table.event.admitted.delete('visitor');
    red.send(opening);
    expect(await visitor.read()).toEqual({ closed: 4001 });
    expect(await red.read()).toMatchObject({ match: { revision: 1 } });
});

it('discards a released occurrence and refuses old sockets and stale match ids after rotation', async () => {
    const table = await startTable();
    const { red, opening } = await startMatch(table);
    table.event.occurrence++;
    red.send(opening);
    expect(await red.read()).toEqual({ closed: 4004 });
    const stale = await table.connect('visitor', true, { occurrence: 1 });
    expect(await stale.read()).toEqual({ closed: 4004 });

    table.event.players = ['organizer', 'visitor'];
    const next = await startMatch(table);
    expect(next.match.id).not.toEqual(opening.id);
    next.red.send(opening);
    expect(await next.red.read()).toMatchObject({ match: next.match });
    next.red.send(next.opening);
    expect(await next.ivory.read()).toMatchObject({ match: { revision: 1, position: { side: 1 } } });
});

async function startMatch(table: RoundTable): Promise<StartedMatch> {
    const [first, second] = table.event.players;
    const red = await table.connect(first, false);
    const waiting = await red.read();
    expect(waiting).toMatchObject({ ready: 1 });
    expect(waiting).not.toHaveProperty('match');
    const ivory = await table.connect(second, false);
    const redView = await red.read();
    const { match } = redView;
    expect(redView).toMatchObject({ seat: 0, ready: 2, paused: false });
    if (!isApiJsonObject(match) || typeof match.id !== 'string') {
        throw new Error('Expected a Checkers match after both players joined');
    }
    expect(match).toMatchObject({ revision: 0, history: [], position: { side: 0, board: { a3: 'red' } } });
    const ivoryView = await ivory.read();
    expect(ivoryView).toMatchObject({ seat: 1, match, paused: false });
    const opening = { kind: 'turn', id: match.id, revision: 0, action: ['a3', 'b4'] };
    return { red, ivory, match, opening };
}

class GuestEvent {
    readonly admitted = new Set(['organizer', 'visitor', 'player-a', 'player-b']);
    readonly closesAt = Date.now() + 60000;
    occurrence = 1;
    players = ['player-a', 'player-b'];
    deadline: number | null = null;
    source = 'durable';
    workspaceId = 'default';
    returnedPrincipal?: string;

    read(url: string, request: RequestInit) {
        const headers = new Headers(request.headers);
        const principalId = headers.get('x-client-id');
        if (!principalId || !this.admitted.has(principalId) || headers.get('authorization') !== 'Bearer fixture-' + principalId) {
            return new Response(null, { status: 403 });
        }
        if (url === groups + 'night/event') {
            return Response.json(this.view(this.returnedPrincipal ?? principalId));
        }
        if (url === groups + 'court' && this.players.includes(principalId)) {
            return this.court();
        }
        return new Response(null, { status: 403 });
    }

    view(principalId: string): RoomEvent.View {
        const index = this.players.indexOf(principalId);
        const { occurrence, deadline, closesAt } = this;
        return {
            principalId,
            isOrganizer: principalId === 'organizer',
            lobby: { ...lobby, workspaceId: this.workspaceId },
            revision: 10 * occurrence,
            closesAt,
            closed: false,
            courts: [{ groupId: 'court', capacity: 2, occurrence, availableSeats: 0 }],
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

    court() {
        const snapshot = createGroupSnapshotFixture({ ...lobby, groupId: 'court', sessionIds: ['admin', ...this.players] });
        const activeSessions = snapshot.activeSessions.slice(1).map((session) => ({
            ...session,
            sessionId: 'session-' + session.principalId,
            expiresAtEpochMs: this.closesAt
        }));
        return Response.json({ ...snapshot, activeSessions, onlineMemberCount: activeSessions.length }, {
            headers: {
                'Rallar-State-Source': this.source,
                'Rallar-Group-Revision': '1',
                'Rallar-Presence-Revision': String(snapshot.causalRevision.presenceRevision)
            }
        });
    }
}

async function startTable(): Promise<RoundTable> {
    const event = new GuestEvent();
    vi.stubGlobal('fetch', event.read.bind(event));
    const server = createServer();
    const connections = new Set<Socket>();
    server.on('connection', (connection) => connections.add(connection));
    attachTables(server, 'https://rallar.test');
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
    const host = '127.0.0.1:' + address.port;
    return {
        event,
        connect(principalId, watch, changes) {
            const socket = new WebSocket('ws://' + host + '/table-round', { origin: 'http://' + host, handshakeTimeout: 1000 });
            return openRound(socket, {
                principalId,
                sessionId: 'session-' + principalId,
                authorization: 'Bearer fixture-' + principalId,
                lobbyId: 'night',
                groupId: 'court',
                occurrence: event.occurrence,
                watch,
                ...changes
            });
        }
    };
}

async function openRound(socket: WebSocket, credentials: ApiJsonObject): Promise<RoundClient> {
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
