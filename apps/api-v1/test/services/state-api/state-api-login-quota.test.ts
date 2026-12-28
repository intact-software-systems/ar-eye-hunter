import { authenticationRequired, requireApiAuthSession } from '@shared-server/http/request-auth-service.ts';
import { ROOM_GUEST_TOKEN_PREFIX, toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { toBase64Url } from '@shared/encoding/base64url.ts';
import { test } from 'bun:test';
import { Hono, type MiddlewareHandler } from 'hono';
import assert from 'node:assert/strict';

import { FakeRuntimeStateRepository } from '../../../../../packages/tests/shared-server/runtime-state/test-support/fake-runtime-state-repository.ts';
import defaultsSource from '../../../resources/configuration/defaults-config.json' with { type: 'json' };
import type { ApiV1StateApiRateLimits } from '../../../src/configuration/api-v1-configuration.ts';
import { computeApiReplicaLimitShare } from '../../../src/configuration/compute-api-replica-limit-share.ts';
import { toAuthErrorResponse } from '../../../src/services/request-auth-service.ts';
import { createStateApiResilienceMiddleware } from '../../../src/services/state-api/state-api-resilience-middleware.ts';
import {
    createGroupStateRouteSnapshotWithMember,
    createGroupStateRouteTestRuntime,
    TEST_GROUP_SCOPE
} from '../../group-state/group-state-route-test-runtime.ts';

const SCOPE = '/api/state/apps/app/workspaces/workspace';
const SHARED_ADDRESS = '203.0.113.10';

interface Caller {
    readonly token?: string;
    readonly clientId?: string;
    readonly address?: string;
}

class CountingAuthSessionRepository extends AuthSessionRepository {
    reads = 0;
    private readonly sessions = new Map<string, IssuedAuthSession>();

    constructor() {
        super(new FakeRuntimeStateRepository());
    }

    signIn(clientId: string, token = `token-of-${clientId}`): Caller {
        this.sessions.set(token, {
            clientId,
            username: clientId,
            sessionId: `session-of-${token}`,
            accessToken: token,
            issuedAtEpochMs: 0,
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        });
        return { token, clientId, address: SHARED_ADDRESS };
    }

    endLogin(caller: Caller): void {
        this.sessions.delete(caller.token!);
    }

    override findByAccessToken(token: string): Promise<IssuedAuthSession | undefined> {
        this.reads += 1;
        return Promise.resolve(this.sessions.get(token));
    }
}

function createQuota(limits: Partial<ApiV1StateApiRateLimits>): MiddlewareHandler {
    return createStateApiResilienceMiddleware({
        namespace: crypto.randomUUID(),
        configuration: {
            strictReadAuthorization: true,
            rateLimits: { windowMs: 60_000, request: 300, eventList: 60, refusedLogin: 600, ...limits },
            circuitBreaker: {
                failureThreshold: 10,
                openDurationMs: 10_000,
                resetDurationMs: 10_000,
                samplingDurationMs: 10_000
            }
        }
    });
}

function createStateApi(limits: Partial<ApiV1StateApiRateLimits>) {
    const sessions = new CountingAuthSessionRepository();
    const app = new Hono();
    app.use('/api/state/*', createQuota(limits));
    app.get(`${SCOPE}/unchecked`, (context) => context.json({ error: 'missing' }, 404));
    app.all('/api/state/*', async (context) => {
        try {
            return context.json({ clientId: (await requireApiAuthSession(context.req, sessions)).clientId });
        }
        catch (error) {
            return toAuthErrorResponse(context, error);
        }
    });
    const call = async (caller: Caller, path = '/groups', method = 'GET'): Promise<number> => {
        const headers = new Headers({ 'x-real-ip': caller.address ?? SHARED_ADDRESS });
        if (caller.token !== undefined) {
            headers.set('authorization', `Bearer ${caller.token}`);
        }
        if (caller.clientId !== undefined) {
            headers.set('x-client-id', caller.clientId);
        }
        return (await app.request(SCOPE + path, { method, headers })).status;
    };
    return { sessions, call };
}

async function createSeatedGuestApi(limits: Partial<ApiV1StateApiRateLimits>) {
    const roomRef = { ...TEST_GROUP_SCOPE, groupId: 'room-1' };
    const seated = await toRoomGuestCredential(roomRef, 'ab'.repeat(32));
    const snapshot = createGroupStateRouteSnapshotWithMember(roomRef.groupId, seated.clientId, 'active');
    const members = snapshot.members.map((member) => ({
        ...member,
        guestLease: { admittedAtEpochMs: 100, expiresAtEpochMs: 150 }
    }));
    const { app: routes } = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        strictReadAuthorization: true,
        requireApiAuthSession: () => Promise.reject(authenticationRequired('A guest has no account session')),
        nowEpochMs: () => 120,
        readGroupSnapshot: () => Promise.resolve({ source: 'durable', status: 'found', snapshot: { ...snapshot, members } })
    });
    const app = new Hono();
    app.use('/api/state/*', createQuota(limits));
    app.route('/', routes);
    const read = async (
        guest: Readonly<{ accessToken: string; clientId: string; }>,
        path = '/groups/room-1'
    ): Promise<number> => {
        const headers = { authorization: `Bearer ${guest.accessToken}`, 'x-client-id': guest.clientId };
        return (await app.request(`/api/state/apps/app-1/workspaces/workspace-1${path}`, { headers })).status;
    };
    return { roomRef, seated, read };
}

async function countStatuses(
    calls: number,
    call: (index: number) => Promise<number>
): Promise<Readonly<Record<number, number>>> {
    const counts: Record<number, number> = {};
    for (let index = 0; index < calls; index += 1) {
        const status = await call(index);
        counts[status] = (counts[status] ?? 0) + 1;
    }
    return counts;
}

test('a user\'s quota is spent only by calls whose login was accepted for that user', async () => {
    const { sessions, call } = createStateApi({ request: 5, refusedLogin: 5 });
    const alice = sessions.signIn('alice');
    const stranger = { ...sessions.signIn('stranger'), address: '198.51.100.7' };

    await countStatuses(20, () => call({ clientId: 'alice', address: '198.51.100.7' }));
    await countStatuses(20, () => call({ ...stranger, clientId: 'alice' }));
    await countStatuses(20, () => call({ token: 'invented', clientId: 'alice', address: '198.51.100.7' }));

    assert.deepEqual(await countStatuses(6, () => call(alice)), { 200: 5, 429: 1 });
});

test('calls without a login are counted by address', async () => {
    const { call } = createStateApi({ request: 5 });

    assert.deepEqual(await countStatuses(20, (index) => call({ clientId: `id-${index}` })), { 401: 5, 429: 15 });
    assert.equal(await call({ clientId: 'id-0', address: '198.51.100.7' }), 401);
});

test('unknown tokens share one address allowance and are refused past it without a session read', async () => {
    const { sessions, call } = createStateApi({ refusedLogin: 10 });

    assert.deepEqual(
        await countStatuses(50, (index) => call({ token: `invented-${index}`, clientId: `id-${index}` })),
        { 401: 10, 429: 40 }
    );
    assert.equal(sessions.reads, 10);
});

test('unknown tokens sent at once get no more than the address allowance', async () => {
    const { sessions, call } = createStateApi({ refusedLogin: 10 });

    const statuses = await Promise.all(
        Array.from({ length: 50 }, (_, index) => call({ token: `invented-${index}`, clientId: 'alice' }))
    );

    assert.equal(statuses.filter((status) => status === 429).length, 40);
    assert.equal(sessions.reads, 10);
});

test('a token that no login check accepted is counted by address, whatever the route answered', async () => {
    const { call } = createStateApi({ refusedLogin: 10 });

    assert.deepEqual(
        await countStatuses(50, (index) => call({ token: `invented-${index}`, clientId: 'alice' }, '/unchecked')),
        { 404: 10, 429: 40 }
    );
});

test('200 signed-in users behind one address are all served, each with a whole quota', async () => {
    const { sessions, call } = createStateApi({ request: 3, refusedLogin: 20 });
    const users = Array.from({ length: 200 }, (_, index) => sessions.signIn(`user-${index}`));

    for (const user of users) {
        assert.deepEqual(await countStatuses(4, () => call(user)), { 200: 3, 429: 1 });
    }
});

test('after a restart 200 signed-in users behind one address are served with ten calls each in flight at once', async () => {
    const { stateApi } = defaultsSource;
    const { sessions, call } = createStateApi({
        request: computeApiReplicaLimitShare(stateApi.rateLimits.request, 3),
        refusedLogin: computeApiReplicaLimitShare(stateApi.rateLimits.refusedLogin, 3)
    });
    const users = Array.from({ length: 200 }, (_, index) => sessions.signIn(`user-${index}`));

    const statuses = await Promise.all(users.flatMap((user) => Array.from({ length: 10 }, () => call(user))));

    assert.equal(statuses.filter((status) => status !== 200).length, 0);
});

test('an accepted login gives the address its allowance back when its call fails or its caller leaves', async () => {
    const sessions = new CountingAuthSessionRepository();
    const app = new Hono();
    app.onError((error) => {
        throw error;
    });
    app.use('/api/state/*', createQuota({ refusedLogin: 1 }));
    app.get('/api/state/:outcome', async (context) => {
        await requireApiAuthSession(context.req, sessions);
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (context.req.param('outcome') === 'throws') {
            throw new Error('Route failed');
        }
        return context.json({}, context.req.param('outcome') === 'fails' ? 500 : 200);
    });
    const send = (name: string, outcome: string, signal?: AbortSignal) => {
        const { token, clientId } = sessions.signIn(name);
        const headers = { authorization: `Bearer ${token}`, 'x-client-id': clientId!, 'x-real-ip': SHARED_ADDRESS };
        return app.request(`/api/state/${outcome}`, { headers, signal });
    };
    const leaving = new AbortController();
    const left = send('alice', 'slow', leaving.signal);
    leaving.abort();
    await left;

    assert.equal((await send('bob', 'fails')).status, 500);
    assert.equal((await send('carol', 'throws')).status, 503);
    assert.equal((await send('dave', 'slow')).status, 200);
});

test('a login already accepted is served behind an address over its allowance, and a new one is not', async () => {
    const { sessions, call } = createStateApi({ refusedLogin: 5 });
    const alice = sessions.signIn('alice');
    assert.equal(await call(alice), 200);
    await countStatuses(10, (index) => call({ token: `invented-${index}`, clientId: 'alice' }));

    assert.equal(await call(alice), 200);
    assert.equal(await call(alice, '/groups/room/events'), 200);
    assert.equal(await call(sessions.signIn('bob')), 429);
    assert.equal(await call({ ...sessions.signIn('carol'), address: '198.51.100.7' }), 200);
});

test('two logins of one user share one quota, for requests and for event lists', async () => {
    const { sessions, call } = createStateApi({ request: 5, eventList: 2 });
    const phone = sessions.signIn('alice', 'phone');
    const laptop = sessions.signIn('alice', 'laptop');
    assert.deepEqual([await call(phone), await call(laptop)], [200, 200]);

    assert.deepEqual(await countStatuses(6, (index) => call(index % 2 === 0 ? phone : laptop)), { 200: 3, 429: 3 });
    assert.deepEqual(
        await countStatuses(4, (index) => call(index % 2 === 0 ? phone : laptop, '/groups/room/events')),
        { 200: 2, 429: 2 }
    );
});

test('a new login of a user over its quota is served only on the address allowance', async () => {
    const { sessions, call } = createStateApi({ request: 2, refusedLogin: 3 });

    assert.deepEqual(
        await countStatuses(20, (index) => call(sessions.signIn('alice', `login-${index}`))),
        { 200: 5, 429: 15 }
    );
});

test('a login that has ended reads 401 once more and then counts by address, not on its user\'s quota', async () => {
    const { sessions, call } = createStateApi({ request: 5, refusedLogin: 4 });
    const ended = sessions.signIn('alice', 'ended');
    const current = sessions.signIn('alice', 'current');
    assert.deepEqual([await call(ended), await call(current)], [200, 200]);
    sessions.endLogin(ended);

    assert.deepEqual(await countStatuses(20, () => call(ended)), { 401: 4, 429: 16 });
    assert.deepEqual(await countStatuses(4, () => call(current)), { 200: 2, 429: 2 });
});

test('a login stays on its user\'s quota after a refused call', async () => {
    const { sessions, call } = createStateApi({ request: 4 });
    const alice = sessions.signIn('alice');
    assert.equal(await call(alice), 200);

    assert.deepEqual(
        await countStatuses(20, (index) => call(index % 2 === 0 ? { ...alice, clientId: 'bob' } : alice)),
        { 200: 1, 401: 2, 429: 17 }
    );
});

test('users whose ids differ only in letter case never share a quota', async () => {
    const { sessions, call } = createStateApi({ request: 2 });
    const lower = sessions.signIn('alice', 'secret');
    const upper = sessions.signIn('Alice', 'SECRET');

    assert.deepEqual(await countStatuses(3, () => call(lower)), { 200: 2, 429: 1 });
    assert.deepEqual(await countStatuses(3, () => call(upper)), { 200: 2, 429: 1 });
});

test('one user keeps its request quota and its separate event-list quota', async () => {
    const { sessions, call } = createStateApi({ request: 5, eventList: 2 });
    const alice = sessions.signIn('alice');

    assert.deepEqual(await countStatuses(4, () => call(alice, '/groups/room/events')), { 200: 2, 429: 2 });
    assert.deepEqual(await countStatuses(7, () => call(alice)), { 200: 5, 429: 2 });
});

test('a seated guest is served from its own quota, and a guest without a seat is counted by address', async () => {
    const { roomRef, seated, read } = await createSeatedGuestApi({ request: 4, refusedLogin: 2 });

    assert.deepEqual(await countStatuses(3, () => read(seated)), { 200: 3 });
    assert.deepEqual(
        await countStatuses(5, async (index) => await read(await toRoomGuestCredential(roomRef, index.toString(16).padStart(64, '0')))),
        { 403: 2, 429: 3 }
    );
    assert.deepEqual(await countStatuses(2, () => read(seated)), { 200: 1, 429: 1 });
});

test('a guest is served only for its credential as issued', async () => {
    const { roomRef, seated, read } = await createSeatedGuestApi({ request: 4, refusedLogin: 2 });
    const spell = (index: number): string =>
        `${ROOM_GUEST_TOKEN_PREFIX}${toBase64Url(new TextEncoder().encode(JSON.stringify([roomRef, 'ab'.repeat(32)]) + ' '.repeat(index)))}`;

    assert.deepEqual(
        await countStatuses(50, (index) => read({ accessToken: spell(index), clientId: seated.clientId })),
        { 200: 1, 401: 2, 429: 47 }
    );
});

test('a seated guest stays known after a route for accounts refuses it', async () => {
    const { roomRef, seated, read } = await createSeatedGuestApi({ refusedLogin: 2 });
    assert.equal(await read(seated), 200);
    await countStatuses(5, async (index) => await read(await toRoomGuestCredential(roomRef, index.toString(16).padStart(64, '0'))));

    assert.equal(await read(seated, '/groups'), 401);
    assert.equal(await read(seated), 200);
});
