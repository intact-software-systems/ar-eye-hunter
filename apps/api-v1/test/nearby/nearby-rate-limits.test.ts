import { test } from 'bun:test';
import { Hono } from 'hono';
import assert from 'node:assert/strict';

import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { Either } from '@shared/resilience/Either.ts';

import { registerNearbyRoutes } from '../../src/nearby/register-nearby-routes.ts';
import { createHttpTimingMiddleware } from '../../src/services/http-timing-middleware.ts';

const scope = { applicationId: 'nearby-limits', workspaceId: 'default' };
const path = '/api/state/apps/nearby-limits/workspaces/default';
const peer = { requestIP: () => ({ address: '192.0.2.38', family: 'IPv4', port: 4200 }) };

function createNearbyApp(): Hono {
    const app = new Hono();
    let now = 10_000;
    app.use('/api/*', createHttpTimingMiddleware({ timing: undefined }));
    registerNearbyRoutes(app, {
        configuration: {
            scopes: [scope],
            policy: { mode: 'direct', secret: crypto.randomUUID() }
        },
        nowEpochMs: () => now,
        service: {
            list: async () => {
                now += 25;
                return [];
            },
            prepare: async ({ roomRef }) => {
                if (roomRef.groupId.startsWith('unissued-')) {
                    return null;
                }
                return { enqueue: async () => Either.ofRight({ wait: async () => Either.ofRight({ status: 'stopped' }) }) };
            }
        }
    });
    return app;
}

test('reports server time after listing and returns the same envelope when the scope is disabled', async () => {
    const app = createNearbyApp();
    const disabled = await app.request('/api/state/apps/another/workspaces/default/nearby', {}, peer);
    assert.deepEqual(await disabled.json(), { observedAtEpochMs: 10_000, rooms: [] });
    const visible = await app.request(path + '/nearby', {}, peer);
    assert.deepEqual(await visible.json(), { observedAtEpochMs: 10_025, rooms: [] });
});

async function withdraw(app: Hono, groupId: string) {
    const guest = await toRoomGuestCredential({ ...scope, groupId }, 'c'.repeat(64));
    return app.request(path + '/groups/' + groupId + '/nearby/requests/' + crypto.randomUUID(), {
        method: 'POST',
        headers: {
            authorization: 'Bearer ' + guest.accessToken,
            'x-client-id': guest.clientId,
            'content-type': 'application/json'
        },
        body: JSON.stringify({ action: 'stop', handle: 'a'.repeat(64) })
    }, peer);
}

test('an exhausted anonymous search budget still lets a host withdraw on the same network', async () => {
    const app = createNearbyApp();
    for (let index = 0; index < 240; index++) {
        assert.equal((await app.request(path + '/nearby', {}, peer)).status, 200);
    }
    assert.equal((await app.request(path + '/nearby', {}, peer)).status, 429);
    const response = await withdraw(app, crypto.randomUUID());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'stopped' });
});

test('anonymous posts cannot spend the network budget for withdrawing a listing', async () => {
    const app = createNearbyApp();
    const url = path + '/groups/room/nearby/requests/' + crypto.randomUUID();
    for (let index = 0; index < 240; index++) {
        assert.equal((await app.request(url, { method: 'POST' }, peer)).status, 403);
    }
    assert.equal((await withdraw(app, crypto.randomUUID())).status, 200);
});

test('a locally generated guest bearer cannot spend the network budget without host authority', async () => {
    const app = createNearbyApp();
    for (let index = 0; index < 240; index++) {
        const rejected = await withdraw(app, 'unissued-' + index);
        assert.deepEqual(await rejected.json(), { status: 'unavailable' });
    }
    assert.equal((await withdraw(app, crypto.randomUUID())).status, 200);
});

test('a single host and multiple hosts on the same network each face bounded writes', async () => {
    const app = createNearbyApp();
    const first = crypto.randomUUID();
    for (let index = 0; index < 15; index++) {
        assert.equal((await withdraw(app, first)).status, 200);
    }
    assert.equal((await withdraw(app, first)).status, 429);
    for (let index = 0; index < 225; index++) {
        assert.equal((await withdraw(app, crypto.randomUUID())).status, 200);
    }
    assert.equal((await withdraw(app, crypto.randomUUID())).status, 429);
    assert.equal((await app.request(path + '/nearby', {}, peer)).status, 200);
});
