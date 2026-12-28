import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import type { NearbyApplication } from '@shared-server/rallar-system/nearby/nearby-application.ts';
import { Either } from '@shared/resilience/Either.ts';

import { registerNearbyAdmissions } from '../../src/nearby/register-nearby-admissions.ts';
import { createGroupStateRouteTestDependencies } from '../group-state/group-state-route-test-runtime.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';

const scope = { applicationId: 'nearby-limits', workspaceId: 'default' };
const peer = { requestIP: () => ({ address: '192.0.2.38', family: 'IPv4', port: 4200 }) };
const application = 'a'.repeat(64);
const decline = { action: 'decline', application };
const cancel = { action: 'cancel', application, guestSecret: 'b'.repeat(64) };
const request = { action: 'request', handle: 'c'.repeat(64), displayName: 'Guest', guestSecret: 'b'.repeat(64) };

async function createAdmissionApp() {
    const app = createTracedApiTestApp();
    const roomRef = { ...scope, groupId: crypto.randomUUID() };
    const url = '/api/state/apps/nearby-limits/workspaces/default/groups/' + roomRef.groupId + '/nearby/admissions/requests/';
    const host = await toRoomGuestCredential(roomRef, 'd'.repeat(64));
    const queued: string[] = [];
    registerNearbyAdmissions(app, {
        configuration: { scopes: [scope], policy: { mode: 'direct', secret: crypto.randomUUID() } },
        nowEpochMs: () => 10_000,
        access: createGroupStateRouteTestDependencies(),
        service: {
            list: async () => [],
            resolve: async () => ({ roomRef: null, kind: null }),
            prepare: async () => null
        },
        admissions: {
            applicants: async () => [],
            status: async () => 'unavailable',
            prepare: async (input: NearbyApplication) => ({
                enqueue: async () => {
                    queued.push(input.request.action);
                    return Either.ofRight({ wait: async () => Either.ofRight({ status: 'declined' }) });
                }
            })
        }
    });
    function submit(body: object, authenticated = false) {
        const headers = new Headers({ 'content-type': 'application/json' });
        if (authenticated) {
            headers.set('authorization', 'Bearer ' + host.accessToken);
            headers.set('x-client-id', host.clientId);
        }
        return app.request(url + crypto.randomUUID(), { method: 'POST', headers, body: JSON.stringify(body) }, peer);
    }
    return { submit, queued };
}

test('malformed anonymous requests cannot block host decisions or visitor cancellation on the same exit', async () => {
    const { submit, queued } = await createAdmissionApp();
    assert.equal((await submit(decline, true)).status, 200);
    for (let index = 0; index < 119; index++) {
        assert.equal((await submit({})).status, 400);
    }
    const decisions = [await submit(decline, true), await submit(cancel)];
    assert.deepEqual(decisions.map((response) => response.status), [200, 200]);
    assert.equal((await submit({})).status, 400);
    assert.equal((await submit({})).status, 429);
    assert.equal((await submit(request)).status, 200);
    assert.deepEqual(queued, ['decline', 'decline', 'cancel', 'request']);
});

test('request writes remain bounded separately from decisions and cancellations', async () => {
    const { submit, queued } = await createAdmissionApp();
    for (let index = 0; index < 120; index++) {
        assert.equal((await submit(request)).status, 200);
    }
    assert.equal((await submit(request)).status, 429);
    for (let index = 0; index < 120; index++) {
        assert.equal((await submit(decline, true)).status, 200);
    }
    assert.equal((await submit({ ...decline, action: 'approve' }, true)).status, 429);
    for (let index = 0; index < 120; index++) {
        assert.equal((await submit(cancel)).status, 200);
    }
    assert.equal((await submit(cancel)).status, 429);
    assert.equal(queued.length, 360);
});
