import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { WSContext, type WSEvents } from 'hono/ws';

import type { RoomViewer } from '@shared-server/rallar-system/room-viewing/watched-room-viewing.ts';
import { ROOM_VIEW_MAX_BYTES, toRoomViewingWatchPath } from '@shared/api/room-viewing/room-view.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { registerRoomViewingWatch } from '../../src/room-viewing/register-room-viewing-watch.ts';
import { stopApiHttpServer } from '../../src/runtime/stop-api-http-server.ts';
import { recordPGliteStatements } from '../db/record-p-glite-statements.ts';
import { waitUntil } from '../wait-for.ts';
import { startViewedRoomServer, type ViewedRoomServer } from './viewed-room-server.ts';

const VIEW = { score: '1-0', board: [[1, 2], [null, 'x']] };
const UPGRADE = { headers: { upgrade: 'websocket' } };

let server: ViewedRoomServer;
beforeEach(async () => {
    server = await startViewedRoomServer();
});
afterEach(async () => await server.stop());

async function openViewing(): Promise<string> {
    await server.agree(server.players.ada);
    await server.agree(server.players.ben);
    return (await server.readViewing(server.players.ada)).viewingId!;
}

test('a viewer without an account gets the view and nothing of the room, until a player withdraws', async () => {
    const viewingId = await openViewing();
    const viewer = await server.watch(viewingId);
    await waitUntil('a view to arrive', async () => {
        await server.sendView(server.players.ada, VIEW);
        return viewer.frames.length > 0;
    });
    // The whole frame, byte for byte: a key more would tell a stranger more than the app's view does.
    expect(viewer.frames[0]).toBe(JSON.stringify({ kind: 'view', view: VIEW }));

    await server.change(server.players.ben, { action: 'withdraw' });
    expect(await viewer.closed).toEqual({ code: 4410, reason: 'viewing-ended' });
    const later = await server.watch(viewingId);
    const stranger = await server.watch('nobody-knows-this-id');
    expect(await later.closed).toEqual({ code: 4410, reason: 'viewing-ended' });
    expect(await stranger.closed).toEqual({ code: 4410, reason: 'viewing-ended' });
    expect([later.frames, stranger.frames]).toEqual([[], []]);
});

test('the other player sees the view as an ordinary value of the room, and no statement stores or names it', async () => {
    const viewer = await server.watch(await openViewing());
    await waitUntil('the viewing to be known', async () => {
        await server.sendView(server.players.ada, VIEW);
        return viewer.frames.length > 0;
    });
    const recorded = recordPGliteStatements(server.api.sql.raw);
    try {
        const before = viewer.frames.length;
        await server.sendView(server.players.ada, { secretOfThisTest: 'stored-nowhere' });
        await waitUntil('the view to arrive', () => viewer.frames.length > before);
        expect(server.players.ben.socket.sent.some((frame) => frame.includes('stored-nowhere'))).toBe(true);
        expect(recorded.statements().filter(({ params }) => JSON.stringify(params).includes('stored-nowhere'))).toEqual([]);
    }
    finally {
        recorded.restore();
    }
});

test('a view that is too large is refused, and the next one passes', async () => {
    const viewer = await server.watch(await openViewing());
    await waitUntil('a view to arrive', async () => {
        await server.sendView(server.players.ada, { big: 'x'.repeat(ROOM_VIEW_MAX_BYTES) });
        await server.sendView(server.players.ada, VIEW);
        return viewer.frames.length > 0;
    });
    expect(viewer.frames.filter((frame) => frame.includes('big'))).toEqual([]);
});

test('a viewer that sends anything is sent away', async () => {
    const viewer = await server.watch(await openViewing());
    viewer.socket.send('{}');
    expect(await viewer.closed).toEqual({ code: 1008, reason: 'viewers-only-watch' });
});

test('a server that stops sends its viewers away at once and waits for none of them', async () => {
    const viewer = await server.watch(await openViewing());
    const outcome = await stopApiHttpServer(server.listener, {
        graceMs: 4_000,
        timers: createDefaultTimers(),
        closeWebSockets: () => server.api.rallar.runtime.roomViewAudience.stop(),
        log: console
    });
    expect(outcome).toBe('drained');
    expect((await viewer.closed).code).toBe(1013);
});

test('the address is for a socket only, and answers that it is full before it opens one', async () => {
    const app = new Hono();
    registerRoomViewingWatch(app, { audience: { take: () => null }, upgrade: () => Promise.reject(new Error('Opened a socket')) });
    expect((await app.request(toRoomViewingWatchPath('viewing'))).status).toBe(426);
    expect((await app.request(toRoomViewingWatchPath('viewing'), UPGRADE)).status).toBe(503);
});

test('a slow viewer misses views and keeps what tells it that the viewing paused', async () => {
    const sent: string[] = [];
    let unsentBytes = 0;
    let viewer: RoomViewer | undefined;
    const raw: ConnectionContext.Socket = { readyState: 1, send: () => 0, close: () => {}, getBufferedAmount: () => unsentBytes };
    const socket = new WSContext<ConnectionContext.Socket>({ raw, readyState: 1, send: (frame) => sent.push(String(frame)), close: () => {} });
    const app = new Hono();
    registerRoomViewingWatch(app, {
        audience: { take: () => ({ join: (joined) => void (viewer = joined), leave: () => {} }) },
        upgrade: async (_, events: WSEvents<ConnectionContext.Socket>) => {
            events.onOpen?.(new Event('open'), socket);
            return new Response();
        }
    });
    await app.request(toRoomViewingWatchPath('viewing'), UPGRADE);
    viewer!.offer('view 1');
    unsentBytes = 1;
    viewer!.offer('view 2');
    viewer!.write('paused');
    unsentBytes = 0;
    viewer!.offer('view 3');
    expect(sent).toEqual(['view 1', 'paused', 'view 3']);
});

test('a place is free again when the connection could not be opened', async () => {
    let left = 0;
    const app = new Hono();
    app.onError((_, context) => context.text('refused', 500));
    registerRoomViewingWatch(app, {
        audience: { take: () => ({ join: () => {}, leave: () => left++ }) },
        upgrade: () => Promise.reject(new Error('Refused'))
    });
    expect((await app.request(toRoomViewingWatchPath('viewing'), UPGRADE)).status).toBe(500);
    expect(left).toBe(1);
});
