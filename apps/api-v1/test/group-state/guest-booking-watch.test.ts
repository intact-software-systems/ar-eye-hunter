import { SessionViewObservers } from '@shared/services/ws-queue-box-server/session-view-observers.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';
import { test } from 'bun:test';
import { Hono } from 'hono';
import { WSContext, type WSEvents } from 'hono/ws';
import assert from 'node:assert/strict';
import { registerGuestBookingWatch } from '../../src/group-state/guests/register-guest-booking-watch.ts';

test('booking observation rejects a disabled app before upgrade and an invalid proof before any directory read', async () => {
    const app = new Hono();
    let directoryReads = 0;
    let closeCode: number | undefined;
    const socket = new WSContext<ConnectionContext.Socket>({
        readyState: 1,
        send: () => assert.fail('Unexpected frame'),
        close: (code) => {
            closeCode = code;
        }
    });
    const watches: WSEvents<ConnectionContext.Socket>[] = [];
    registerGuestBookingWatch(app, {
        applications: { club: true },
        observers: new SessionViewObservers(),
        directory: {
            read: async () => {
                directoryReads++;
                return null;
            }
        },
        upgrade: async (_, events) => {
            watches.push(events);
            events.onOpen?.(new Event('open'), socket);
            return new Response();
        }
    });
    const headers = { upgrade: 'websocket' };
    const path = '/api/state/apps/club/workspaces/north/groups/morning/session/guest/watch';
    assert.equal((await app.request(path.replace('/club/', '/disabled/'), { headers })).status, 403);
    assert.equal(watches.length, 0);
    await app.request(path, { headers });
    await watches[0].onMessage?.(new MessageEvent('message', { data: 'invalid' }), socket);
    assert.equal(closeCode, 1008);
    assert.equal(directoryReads, 0);
});

test('a booking watch releases its capacity on close and bounds unauthenticated upgrades', async () => {
    const app = new Hono();
    const watches: WSEvents<ConnectionContext.Socket>[] = [];
    registerGuestBookingWatch(app, {
        applications: { club: true },
        observers: new SessionViewObservers(),
        directory: { read: async () => assert.fail('No proof was submitted') },
        upgrade: async (_, events) => {
            watches.push(events);
            return new Response();
        }
    });
    const path = '/api/state/apps/club/workspaces/north/groups/morning/session/guest/watch';
    const open = () => app.request(path, { headers: { upgrade: 'websocket' } });
    const socket = new WSContext<ConnectionContext.Socket>({ readyState: 3, send() {}, close() {} });
    try {
        for (let i = 0; i < 1024; i++) {
            assert.equal((await open()).status, 200);
        }
        assert.equal((await open()).status, 503);
        watches.shift()?.onClose?.(new CloseEvent('close'), socket);
        assert.equal((await open()).status, 200);
    }
    finally {
        for (const watch of watches) {
            watch.onClose?.(new CloseEvent('close'), socket);
        }
    }
});

test('a submitted booking proof whose directory read times out tells the watcher to reconnect', async () => {
    const app = new Hono();
    const watches: WSEvents<ConnectionContext.Socket>[] = [];
    const delayed = Promise.withResolvers<null>();
    const closed = Promise.withResolvers<number | undefined>();
    const socket = new WSContext<ConnectionContext.Socket>({
        readyState: 1,
        send: () => assert.fail('Timed out attempt emitted a frame'),
        close: (code) => closed.resolve(code)
    });
    registerGuestBookingWatch(app, {
        applications: { club: true },
        observers: new SessionViewObservers(),
        directory: { read: async () => delayed.promise },
        upgrade: async (_, events) => {
            watches.push(events);
            events.onOpen?.(new Event('open'), socket);
            return new Response();
        }
    });
    await app.request('/api/state/apps/club/workspaces/north/groups/morning/session/guest/watch', { headers: { upgrade: 'websocket' } });
    const authorizing = watches[0].onMessage?.(new MessageEvent('message', { data: 'b'.repeat(64) }), socket);
    try {
        assert.equal(await closed.promise, 1013);
    }
    finally {
        delayed.resolve(null);
        await authorizing;
    }
}, 10_000);
