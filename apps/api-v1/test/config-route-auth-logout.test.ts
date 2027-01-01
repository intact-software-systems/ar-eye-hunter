import { Either } from '@shared/resilience/Either.ts';
import { test } from 'bun:test';
import type { Hono } from 'hono';
import assert from 'node:assert/strict';
import * as configRoutes from '../src/routes/config-route.ts';
import { authenticationRequired, authorizationDenied } from '../src/services/request-auth-service.ts';
import { createConfigRouteTestDependencies } from './routes/config-route-test-runtime.ts';
import { createTracedApiTestApp } from './services/create-traced-api-test-app.ts';

const SESSION = {
    clientId: 'client-a',
    username: 'alice',
    accessToken: 'access-a',
    sessionId: 'session-a',
    issuedAtEpochMs: 1_000,
    expiresAtEpochMs: 61_000
} as const;
const REQUEST_ID = 'LogoutMutationRequest_012345';

type LogoutSessionInput = Parameters<configRoutes.ConfigRouteDependencies['appAuthInbox']['logoutSession']>[0];

test('logout routes the session mutation through AppAuthInbox, then closes that session\'s socket once', async () => {
    const calls: LogoutSessionInput[] = [];
    const closedSessionIds: string[] = [];
    const app = createTracedApiTestApp();
    configRoutes.registerConfigRoutes(
        app,
        createConfigRouteTestDependencies({
            requireApiAuthSession: () => Promise.resolve(SESSION),
            now: () => 2_000,
            createTokenId: () => 'logout-request-1',
            appAuthInbox: ({
                logoutSession: (input: LogoutSessionInput) => {
                    calls.push(input);
                    assert.deepEqual(closedSessionIds, []);
                    return Promise.resolve(Either.ofRight({ loggedOut: true }));
                }
            }) as never,
            authUserRepository: {} as never,
            closeLoggedOutSessionSocket: (sessionId) => closedSessionIds.push(sessionId)
        })
    );

    const response = await app.request(`/api/auth/logout/requests/${REQUEST_ID}`, {
        method: 'POST',
        headers: { 'x-request-id': 'trace-logout' },
        body: JSON.stringify({})
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { loggedOut: true });
    assert.deepEqual(calls, [{
        requestId: REQUEST_ID,
        traceId: 'trace-logout',
        session: SESSION
    }]);
    assert.deepEqual(closedSessionIds, [SESSION.sessionId]);
});

test('logout returns the durable AppInbox failure status and closes no socket', async () => {
    const closedSessionIds: string[] = [];
    const app = createTracedApiTestApp();
    configRoutes.registerConfigRoutes(
        app,
        createConfigRouteTestDependencies({
            requireApiAuthSession: () => Promise.resolve(SESSION),
            now: () => 2_000,
            createTokenId: () => 'unused',
            appAuthInbox: ({
                logoutSession: () =>
                    Promise.resolve(Either.ofLeft({
                        type: 'app-inbox-failure',
                        version: 'canonical.v2',
                        code: 'auth-logout-authority-differs',
                        message: 'Auth logout authority differs',
                        status: 403,
                        issues: null,
                        denial: {
                            code: 'auth-logout-authority-differs',
                            message: 'Auth logout authority differs',
                            details: null
                        },
                        retry: null
                    }))
            }) as never,
            authUserRepository: {} as never,
            closeLoggedOutSessionSocket: (sessionId) => closedSessionIds.push(sessionId)
        })
    );

    const response = await app.request(`/api/auth/logout/requests/${REQUEST_ID}`, {
        method: 'POST',
        body: JSON.stringify({})
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), {
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'auth-logout-authority-differs',
        status: 403,
        message: 'Auth logout authority differs',
        issues: null,
        denial: {
            code: 'auth-logout-authority-differs',
            message: 'Auth logout authority differs',
            details: null
        },
        retry: null
    });
    assert.deepEqual(closedSessionIds, []);
});

test('a logout replayed by credential proof names no session, so it closes no socket', async () => {
    const closedSessionIds: string[] = [];
    const app = createTracedApiTestApp();
    configRoutes.registerConfigRoutes(
        app,
        createConfigRouteTestDependencies({
            requireApiAuthSession: () => Promise.reject(authenticationRequired('Session cannot be used any longer')),
            appAuthInbox: ({
                replayLogoutSessionWithCredentialProof: () => Promise.resolve(Either.ofRight({ loggedOut: true }))
            }) as never,
            closeLoggedOutSessionSocket: (sessionId) => closedSessionIds.push(sessionId)
        })
    );

    const response = await app.request(`/api/auth/logout/requests/${REQUEST_ID}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${SESSION.accessToken}`, 'x-client-id': SESSION.clientId },
        body: JSON.stringify({ sessionId: SESSION.sessionId })
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { loggedOut: true });
    assert.deepEqual(closedSessionIds, []);
});

test('a logout retried without the session id discloses no recorded logout and stays the plain auth failure', async () => {
    let replays = 0;
    const app = createTracedApiTestApp();
    configRoutes.registerConfigRoutes(
        app,
        createConfigRouteTestDependencies({
            requireApiAuthSession: () => Promise.reject(authenticationRequired('Session cannot be used any longer')),
            appAuthInbox: ({
                replayLogoutSessionWithCredentialProof: () => {
                    replays += 1;
                    return Promise.resolve(Either.ofRight({ loggedOut: true }));
                }
            }) as never
        })
    );

    const response = await app.request(`/api/auth/logout/requests/${REQUEST_ID}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${SESSION.accessToken}`, 'x-client-id': SESSION.clientId },
        body: JSON.stringify({})
    });
    assert.deepEqual({ status: response.status, replays }, { status: 401, replays: 0 });
});

test('a logout whose session is denied, not unauthenticated, is never answered from a recorded logout', async () => {
    let replays = 0;
    const app = createTracedApiTestApp();
    configRoutes.registerConfigRoutes(
        app,
        createConfigRouteTestDependencies({
            requireApiAuthSession: () => Promise.reject(authorizationDenied('Session may not log out here')),
            appAuthInbox: ({
                replayLogoutSessionWithCredentialProof: () => {
                    replays += 1;
                    return Promise.resolve(Either.ofRight({ loggedOut: true }));
                }
            }) as never
        })
    );

    const response = await app.request(`/api/auth/logout/requests/${REQUEST_ID}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${SESSION.accessToken}`, 'x-client-id': SESSION.clientId },
        body: JSON.stringify({})
    });
    assert.deepEqual({ status: response.status, replays }, { status: 403, replays: 0 });
});
