import { authenticationRequired } from '@shared-server/http/request-auth-service.ts';
import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { AuthenticatedGroupMutationEnqueue } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-contracts.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { registerGroupStateRoutes } from '../../src/group-state/register-group-state-routes.ts';
import { createGroupAdmissionQuota } from '../../src/services/group-admission-rate-limit.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';
import { createGroupStateRouteSnapshot, createGroupStateRouteTestDependencies, toGroupStateWritten } from './group-state-route-test-runtime.ts';

const BASE = '/api/state/apps/app-1/workspaces/workspace-1';
const PATH = `${BASE}/groups/room-1/session`;
const REQUEST_ID = 'session-request-123456789';

test('session previews authenticate and use only the current account', async () => {
    const calls: { readonly ref: GroupRef; readonly principalId: string; }[] = [];
    const app = createTracedApiTestApp();
    registerGroupStateRoutes(app, {
        ...createGroupStateRouteTestDependencies(),
        sessionDirectory: {
            read: async (ref, principalId) => {
                calls.push({ ref, principalId });
                return null;
            },
            listForPrincipal: async (_scope, principalId, afterKey) => {
                assert.equal(principalId, 'alice');
                assert.equal(afterKey, null);
                return { sessions: [], nextKey: null };
            }
        }
    });
    assert.equal((await app.request(PATH)).status, 404);
    assert.deepEqual(calls, [{ ref: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' }, principalId: 'alice' }]);
    const list = await app.request(`${BASE}/group-sessions`);
    assert.equal(list.status, 200);
    assert.deepEqual(await list.json(), { sessions: [], nextKey: null });
});

test('session writes bind path identity and authority and return no member roster', async () => {
    const app = createTracedApiTestApp();
    const calls: AuthenticatedGroupMutationEnqueue[] = [];
    registerGroupStateRoutes(app, {
        ...createGroupStateRouteTestDependencies(),
        writeGroupAppInbox: async (_authority, enqueue) => {
            calls.push(enqueue);
            return toGroupStateWritten(createGroupStateRouteSnapshot('room-1'));
        }
    });
    const response = await app.request(`${PATH}/requests/${REQUEST_ID}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reserve', expectedScheduleRevision: 1, startsAtEpochMs: null })
    });
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual(await response.json(), { accepted: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].type, AppInboxType.GROUP_SESSION_CHANGE);
    assert.deepEqual(calls[0].data, {
        scope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
        groupId: 'room-1',
        request: {
            requestId: REQUEST_ID,
            action: 'reserve',
            expectedScheduleRevision: 1,
            startsAtEpochMs: null,
            actorPrincipalId: 'alice',
            actorSessionId: 'alice-session'
        }
    });
});

test('session routes reject unauthenticated reads and writes', async () => {
    const app = createTracedApiTestApp();
    registerGroupStateRoutes(app, {
        ...createGroupStateRouteTestDependencies(),
        requireApiAuthSession: () => Promise.reject(authenticationRequired('Sign in'))
    });
    assert.equal((await app.request(PATH)).status, 401);
    assert.equal((await app.request(`${BASE}/group-sessions`)).status, 401);
    assert.equal((await app.request(`${PATH}/requests/${REQUEST_ID}`, { method: 'POST' })).status, 401);
});

test('an application can allow ordinary session creation while declining the organizer’s guest opt-in', async () => {
    const app = createTracedApiTestApp();
    let creates = 0;
    registerGroupStateRoutes(app, {
        ...createGroupStateRouteTestDependencies(),
        guestBookingByApplication: {},
        writeGroupAppInbox: async () => {
            creates++;
            return toGroupStateWritten(createGroupStateRouteSnapshot('room-1'));
        }
    });
    const create = (guestBooking: boolean) =>
        app.request(BASE + '/groups/requests/' + REQUEST_ID, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                groupId: 'room-1',
                displayName: 'Scheduled',
                maxMembers: 2,
                scheduledStartAtEpochMs: 2_000_000,
                kind: 'room',
                joinMode: 'open',
                createdByPrincipalId: 'alice',
                retention: { mode: 'temporary' },
                guestBooking
            })
        });
    assert.equal((await create(true)).status, 403);
    const ordinary = await create(false);
    assert.equal(ordinary.status, 201);
    assert.equal(creates, 1);
});

test('guest booking requires app opt-in and shares one principal across rooms only within its app and workspace', async () => {
    const app = createTracedApiTestApp();
    const ids: string[] = [];
    registerGroupStateRoutes(app, {
        ...createGroupStateRouteTestDependencies(),
        guestBookingByApplication: { 'app-1': true, 'app-2': true },
        writeGuestBooking: async (input) => {
            ids.push(input.principalId);
            return Either.ofRight(toGroupStateWritten(createGroupStateRouteSnapshot('room-1')));
        }
    });
    const request = (path: string, guestSecret: string) =>
        app.request(path + '/guest/requests/' + REQUEST_ID, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ guestSecret, action: 'reserve', expectedScheduleRevision: 1 })
        });
    const secret = 'a'.repeat(64);
    assert.equal((await request(PATH.replace('app-1', 'disabled'), secret)).status, 403);
    const principalFor = async (path: string, proof: string) => {
        const response = await request(path, proof);
        assert.equal(response.status, 200, await response.text());
        const principal = ids.at(-1);
        assert.ok(principal);
        return principal;
    };
    const booking = await principalFor(PATH, secret);
    assert.equal(await principalFor(PATH, secret), booking);
    assert.equal(await principalFor(PATH.replace('room-1', 'room-2'), secret), booking);
    const otherGuest = await principalFor(PATH, 'b'.repeat(64));
    const otherWorkspace = await principalFor(PATH.replace('workspace-1', 'workspace-2'), secret);
    const otherApp = await principalFor(PATH.replace('app-1', 'app-2'), secret);
    assert.equal(new Set([booking, otherGuest, otherWorkspace, otherApp]).size, 4);
});

test('transfer requests redact codes before queuing and limit guesses across new browser proofs', async () => {
    const app = createTracedApiTestApp();
    const transferCode = '123456789ABC';
    const queued: { readonly windowMs?: number; readonly action: string; }[] = [];
    const applicationId = 'transfer-' + crypto.randomUUID();
    registerGroupStateRoutes(app, {
        ...createGroupStateRouteTestDependencies(),
        guestBookingByApplication: { [applicationId]: true },
        guestTransferWindowMsByApplication: { [applicationId]: 2500 },
        groupAdmissionQuota: createGroupAdmissionQuota({ windowMs: 60_000, joinPrincipal: 1, joinGroup: 2, presencePrincipal: 1, presenceGroup: 2 }),
        writeGuestBooking: async (booking) => {
            queued.push(booking);
            return Either.ofRight(toGroupStateWritten(createGroupStateRouteSnapshot('room-1')));
        }
    });
    const request = (action: string, proof: string) =>
        app.request(PATH.replace('app-1', applicationId) + '/guest/requests/' + REQUEST_ID, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, guestSecret: proof.repeat(64), expectedScheduleRevision: 1, transferCode })
        });
    assert.equal((await request('issue-transfer', 'a')).status, 200);
    assert.equal((await request('redeem-transfer', 'b')).status, 200);
    assert.equal((await request('redeem-transfer', 'c')).status, 429);
    assert.equal(queued.length, 2);
    assert.ok(!JSON.stringify(queued).includes(transferCode));
    assert.equal(queued[0].windowMs, 2500);
});

test('guest acceptance carries the exact offered revision and rejects missing or extraneous revisions', async () => {
    const app = createTracedApiTestApp();
    const queued: object[] = [];
    registerGroupStateRoutes(app, {
        ...createGroupStateRouteTestDependencies(),
        guestBookingByApplication: { 'app-1': true },
        writeGuestBooking: async (booking) => {
            queued.push(booking);
            return Either.ofRight(toGroupStateWritten(createGroupStateRouteSnapshot('room-1')));
        }
    });
    const submit = (action: string, offerRevision?: number) =>
        app.request(PATH + '/guest/requests/' + REQUEST_ID, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ guestSecret: 'd'.repeat(64), action, expectedScheduleRevision: 2, offerRevision })
        });
    assert.equal((await submit('accept-offer')).status, 400);
    assert.equal((await submit('wait', 3)).status, 400);
    assert.equal((await submit('accept-offer', 3)).status, 200);
    assert.equal((await submit('wait')).status, 200);
    assert.equal((await submit('reconfirm')).status, 200);
    assert.equal(Reflect.get(queued[0], 'offerRevision'), 3);
    assert.equal((await submit('confirm-standby')).status, 200);
    assert.equal((await submit('confirm-standby', 4)).status, 400);
    assert.equal((await submit('accept-standby')).status, 400);
    assert.equal((await submit('accept-standby', 4)).status, 200);
    assert.equal(Reflect.get(queued.at(-1)!, 'offerRevision'), 4);
});

test('the guest can disable scheduled seat alerts and malformed subscriptions never reach the inbox', async () => {
    const app = createTracedApiTestApp();
    const actions: string[] = [];
    registerGroupStateRoutes(app, {
        ...createGroupStateRouteTestDependencies(),
        guestBookingByApplication: { 'app-1': true },
        writeGuestBooking: async (booking) => {
            actions.push(booking.action);
            return Either.ofRight(toGroupStateWritten(createGroupStateRouteSnapshot('room-1')));
        }
    });
    const submit = (fields: object) =>
        app.request(PATH + '/guest/requests/' + REQUEST_ID, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...fields, guestSecret: 'd'.repeat(64), expectedScheduleRevision: 3 })
        });
    assert.equal((await submit({ action: 'enable-seat-alerts', subscription: {} })).status, 400);
    assert.equal((await submit({ action: 'disable-seat-alerts' })).status, 200);
    assert.deepEqual(actions, ['disable-seat-alerts']);
});
