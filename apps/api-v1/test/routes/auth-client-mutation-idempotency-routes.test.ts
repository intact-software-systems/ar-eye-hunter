import { test } from 'bun:test';
import type { Hono } from 'hono';
import assert from 'node:assert/strict';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { ApiMutationFailure } from '@shared/api/mutation/api-mutation-failure.ts';
import { Either } from '@shared/resilience/Either.ts';
import { authenticationRequired } from '../../src/services/request-auth-service.ts';

import * as clientStateRoutes from '../../src/routes/client-state-routes.ts';
import * as configRoutes from '../../src/routes/config-route.ts';
import { createAuthSession, createClientRouteDeps, createClientSnapshot, toClientStateWritten } from '../client-state/client-state-route-test-runtime.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';
import { createConfigRouteTestDependencies } from './config-route-test-runtime.ts';

const REQUEST_ID = 'Request_ID-012345678';
const AUTH_SESSION = {
    clientId: 'alice',
    username: 'Alice',
    accessToken: 'access-token',
    sessionId: 'alice-session',
    issuedAtEpochMs: 1_000,
    expiresAtEpochMs: 61_000
} as const;

test('auth logout accepts only the case-sensitive path request ID', async () => {
    const calls: Array<Parameters<configRoutes.ConfigRouteDependencies['appAuthInbox']['logoutSession']>[0]> = [];
    const app = createConfigRouteApp({
        appAuthInbox: ({
            logoutSession: (
                value: Parameters<configRoutes.ConfigRouteDependencies['appAuthInbox']['logoutSession']>[0]
            ) => {
                calls.push(value);
                return Promise.resolve(Either.ofRight({ loggedOut: true }));
            }
        }) as never
    });

    const response = await app.request(`/api/auth/logout/requests/${REQUEST_ID}`, {
        method: 'POST',
        headers: { authorization: 'Bearer access-token', 'x-client-id': 'alice', 'x-request-id': 'trace-logout' },
        body: JSON.stringify({})
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-request-id'), 'trace-logout');
    assert.deepEqual(await response.json(), { loggedOut: true });
    assert.deepEqual(calls, [{
        requestId: REQUEST_ID,
        traceId: 'trace-logout',
        session: AUTH_SESSION
    }]);
    assert.equal((await app.request('/api/auth/logout', { method: 'POST' })).status, 404);
});

test(
    'auth mutation ingress rejects header and body identity with canonical failures',
    async () => {
        const app = createConfigRouteApp();
        for (const identity of ['header', 'body'] as const) {
            const response = await app.request(`/api/auth/logout/requests/${REQUEST_ID}`, {
                method: 'POST',
                headers: {
                    authorization: 'Bearer access-token',
                    'x-client-id': 'alice',
                    'content-type': 'application/json',
                    ...(identity === 'header' ? { 'idempotency-key': REQUEST_ID } : {})
                },
                body: JSON.stringify(identity === 'body' ? { requestId: REQUEST_ID } : {})
            });

            assert.equal(response.status, 400);
            assert.deepEqual(
                await response.json(),
                mutationFailure({
                    code: 'api-mutation-request-invalid',
                    status: 400,
                    message: 'API mutation requestId must be supplied only by the request path',
                    issues: [{
                        code: 'api-mutation-request-invalid',
                        path: null,
                        message: 'API mutation requestId must be supplied only by the request path',
                        details: null
                    }]
                })
            );
        }
    }
);

test(
    'auth failure authenticates before replay disclosure and uses the canonical envelope',
    async () => {
        let inboxCalls = 0;
        const app = createConfigRouteApp({
            requireApiAuthSession: () => Promise.reject(authenticationRequired('Credential was rejected')),
            appAuthInbox: ({
                logoutSession: () => {
                    inboxCalls += 1;
                    return Promise.resolve(Either.ofRight({ loggedOut: true }));
                }
            }) as never
        });

        const response = await app.request(`/api/auth/logout/requests/${REQUEST_ID}`, {
            method: 'POST',
            body: JSON.stringify({})
        });

        assert.equal(response.status, 401);
        assert.deepEqual(
            await response.json(),
            mutationFailure({
                code: 'authentication-required',
                status: 401,
                message: 'Credential was rejected',
                denial: {
                    code: 'authentication-required',
                    message: 'Credential was rejected',
                    details: null
                }
            })
        );
        assert.equal(inboxCalls, 0);
    }
);

test('logout reauthenticates before credential-proof replay disclosure', async () => {
    const proofCalls: Array<
        Parameters<
            configRoutes.ConfigRouteDependencies[
                'appAuthInbox'
            ]['replayLogoutSessionWithCredentialProof']
        >[0]
    > = [];
    let liveLogoutCalls = 0;
    const app = createConfigRouteApp({
        requireApiAuthSession: () => Promise.reject(authenticationRequired('Session cannot be used any longer')),
        appAuthInbox: ({
            logoutSession: () => {
                liveLogoutCalls += 1;
                return Promise.resolve(Either.ofRight({ loggedOut: true }));
            },
            replayLogoutSessionWithCredentialProof: (
                proof: Parameters<
                    configRoutes.ConfigRouteDependencies[
                        'appAuthInbox'
                    ]['replayLogoutSessionWithCredentialProof']
                >[0]
            ) => {
                proofCalls.push(proof);
                return Promise.resolve(Either.ofRight({ loggedOut: true }));
            }
        }) as never
    });

    const response = await app.request(`/api/auth/logout/requests/${REQUEST_ID}`, {
        method: 'POST',
        headers: {
            authorization: 'Bearer invalidated-token',
            'x-client-id': 'alice',
            'x-request-id': 'trace-logout-proof-replay'
        },
        body: JSON.stringify({ sessionId: 'session-a' })
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { loggedOut: true });
    assert.equal(liveLogoutCalls, 0);
    assert.deepEqual(proofCalls, [{
        requestId: REQUEST_ID,
        traceId: 'trace-logout-proof-replay',
        sessionId: 'session-a',
        accessToken: 'invalidated-token',
        clientId: 'alice'
    }]);
});

test(
    'login, register, and websocket-ticket issue expose only strict request paths',
    async () => {
        const app = createConfigRouteApp({
            authentication: {
                ...createConfigRouteTestDependencies().authentication,
                staticClients: [{ clientId: 'alice', username: 'alice', password: 'password' }]
            },
            authUserRepository: {
                findByNormalizedUsernameEntry: () => Promise.resolve(undefined)
            } as never,
            appAuthInbox: ({
                issueSession: () =>
                    Promise.resolve(Either.ofRight({
                        clientId: 'alice',
                        username: 'alice',
                        accessToken: 'login-access-token',
                        sessionId: 'login-session',
                        expiresAtEpochMs: 61_000
                    })),
                registerUser: (
                    input: {
                        request: {
                            username: string;
                            displayName?: string;
                        };
                    }
                ) => Promise.resolve(Either.ofRight({
                    clientId: 'new-user-id',
                    username: input.request.username,
                    displayName: input.request.displayName ?? null,
                    registeredAtEpochMs: 2_000
                })),
                issueWebSocketTicket: () =>
                    Promise.resolve(Either.ofRight({
                        ticket: 'websocket-ticket',
                        sessionId: AUTH_SESSION.sessionId,
                        expiresAtEpochMs: 32_000
                    }))
            }) as never
        });

        const login = await app.request('/api/auth/login/requests/LoginMutationRequest_01234', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ username: 'alice', password: 'password' })
        });
        const registration = await app.request(
            '/api/auth/register/requests/RegisterMutationRequest_012',
            {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ username: 'new-user', password: 'password' })
            }
        );
        const websocketTicket = await app.request(
            '/api/auth/ws-ticket/requests/WebSocketMutationRequest_01',
            {
                method: 'POST',
                headers: { authorization: 'Bearer access-token', 'x-client-id': 'alice' },
                body: JSON.stringify({})
            }
        );

        assert.equal(login.status, 200, await login.clone().text());
        assert.equal(registration.status, 201, await registration.clone().text());
        assert.equal(websocketTicket.status, 200, await websocketTicket.clone().text());
        for (const oldPath of ['/api/auth/login', '/api/auth/register', '/api/auth/ws-ticket']) {
            assert.equal((await app.request(oldPath, { method: 'POST' })).status, 404);
        }
    }
);

test('registration validation failure uses the canonical envelope', async () => {
    const app = createConfigRouteApp();
    const response = await app.request(
        '/api/auth/register/requests/RegisterValidationRequest_01',
        {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ password: 'password' })
        }
    );

    assert.equal(response.status, 400);
    assert.deepEqual(
        await response.json(),
        mutationFailure({
            code: 'api-mutation-request-invalid',
            status: 400,
            message: 'Username is required',
            issues: [{
                code: 'api-mutation-request-invalid',
                path: null,
                message: 'Username is required',
                details: null
            }]
        })
    );
});

test('client mutation uses operation topic and target-plus-caller context', async () => {
    const enqueues: Array<{
        contextId?: string;
        resourceId?: string;
        topicId?: string;
    }> = [];
    const deps = createClientRouteDeps({
        session: createAuthSession('alice'),
        clientService: {},
        writeClientAppInbox: (enqueue) => {
            enqueues.push(enqueue);
            return Promise.resolve(toClientStateWritten(createClientSnapshot('alice')));
        }
    });
    const app = createTracedApiTestApp();
    clientStateRoutes.registerClientStateRoutes(app, deps);
    const oldPath = '/api/state/apps/app-1/workspaces/workspace-1/clients/alice/principal';
    const response = await app.request(`${oldPath}/requests/${REQUEST_ID}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-request-id': 'trace-client-upsert' },
        body: JSON.stringify({ username: 'alice' })
    });

    assert.equal(response.status, 200);
    assert.equal(
        (await app.request(oldPath, {
            method: 'PUT',
            body: JSON.stringify({ username: 'alice' })
        })).status,
        404
    );
    assert.deepEqual(enqueues, [{
        type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
        topicId: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
        resourceId: REQUEST_ID,
        contextId: 'application=app-1:workspace=workspace-1:principal=alice:caller=alice:session=alice-session',
        senderId: 'alice',
        traceId: 'trace-client-upsert',
        data: {
            scope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
            principalId: 'alice',
            request: {
                username: 'alice',
                requestId: REQUEST_ID,
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session'
            }
        }
    }]);
});

test(
    'client mutation rejects noncanonical identity before enqueue with a canonical failure',
    async () => {
        let inboxCalls = 0;
        const deps = createClientRouteDeps({
            session: createAuthSession('alice'),
            clientService: {},
            writeClientAppInbox: () => {
                inboxCalls += 1;
                return Promise.resolve(toClientStateWritten(createClientSnapshot('alice')));
            }
        });
        const app = createTracedApiTestApp();
        clientStateRoutes.registerClientStateRoutes(app, deps);
        const response = await app.request(
            '/api/state/apps/app-1/workspaces/workspace-1/clients/alice/principal/requests/' +
                REQUEST_ID,
            {
                method: 'PUT',
                headers: { 'content-type': 'application/json', 'idempotency-key': REQUEST_ID },
                body: JSON.stringify({ username: 'alice' })
            }
        );

        assert.equal(response.status, 400);
        assert.equal(inboxCalls, 0);
        assert.deepEqual(
            await response.json(),
            mutationFailure({
                code: 'api-mutation-request-invalid',
                status: 400,
                message: 'API mutation requestId must be supplied only by the request path',
                issues: [{
                    code: 'api-mutation-request-invalid',
                    path: null,
                    message: 'API mutation requestId must be supplied only by the request path',
                    details: null
                }]
            })
        );
    }
);

test(
    'client callers reuse one request ID independently across application scope',
    async () => {
        const enqueues: { contextId?: string; resourceId?: string; topicId?: string; }[] = [];
        const app = createTracedApiTestApp();
        clientStateRoutes.registerClientStateRoutes(
            app,
            createClientRouteDeps({
                session: createAuthSession('alice'),
                clientService: {},
                writeClientAppInbox: (enqueue) => {
                    enqueues.push(enqueue);
                    return Promise.resolve(toClientStateWritten(createClientSnapshot('alice')));
                }
            })
        );

        for (const applicationId of ['application-one', 'application-two']) {
            const response = await app.request(
                `/api/state/apps/${applicationId}/workspaces/workspace/clients/alice/principal/` +
                    `requests/${REQUEST_ID}`,
                {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ username: 'alice' })
                }
            );
            assert.equal(response.status, 200);
        }

        assert.equal(enqueues.length, 2);
        assert.deepEqual(enqueues.map(({ resourceId, topicId }) => ({ resourceId, topicId })), [
            { resourceId: REQUEST_ID, topicId: AppInboxType.CLIENT_PRINCIPAL_UPSERT },
            { resourceId: REQUEST_ID, topicId: AppInboxType.CLIENT_PRINCIPAL_UPSERT }
        ]);
        assert.notEqual(enqueues[0].contextId, enqueues[1].contextId);
    }
);

test('every removed auth and client mutation URL is absent', async () => {
    const app = createConfigRouteApp();
    clientStateRoutes.registerClientStateRoutes(
        app,
        createClientRouteDeps({
            session: createAuthSession('alice'),
            clientService: {}
        })
    );
    const client = '/api/state/apps/app/workspaces/workspace/clients/alice';
    const instance = `${client}/instances/browser`;
    const session = `${instance}/sessions/alice-session`;
    const removedMutations = [
        ['POST', '/api/auth/register'],
        ['POST', '/api/auth/login'],
        ['POST', '/api/auth/logout'],
        ['POST', '/api/auth/ws-ticket'],
        ['POST', '/api/auth/agent-session-tickets'],
        ['POST', '/api/auth/agent-session-tickets/consume'],
        ['PUT', `${client}/principal`],
        ['PUT', instance],
        ['PUT', session],
        ['POST', `${session}/heartbeat`],
        ['POST', `${session}/disconnect`]
    ] as const;

    for (const [method, path] of removedMutations) {
        const response = await app.request(path, {
            method,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({})
        });
        assert.equal(response.status, 404, `${method} ${path}`);
    }
});

function createConfigRouteApp(
    dependencies: Partial<configRoutes.ConfigRouteDependencies> = {}
): Hono {
    const app = createTracedApiTestApp();
    configRoutes.registerConfigRoutes(
        app,
        createConfigRouteTestDependencies({
            requireApiAuthSession: () => Promise.resolve(AUTH_SESSION),
            now: () => 2_000,
            createTokenId: () => 'server-generated-id-must-not-be-request-identity',
            appAuthInbox: ({
                logoutSession: () => Promise.resolve(Either.ofRight({ loggedOut: true })),
                replayLogoutSessionWithCredentialProof: () => Promise.resolve(null),
                registerUser: (input: { request: { username?: string; }; }) => {
                    if (!input.request.username) {
                        throw new TypeError('Username is required');
                    }
                    throw new Error('Unexpected registration call');
                }
            }) as never,
            authUserRepository: {} as never,
            ...dependencies
        })
    );
    return app;
}

interface FailureInput {
    readonly code: string;
    readonly status: number;
    readonly message: string;
    readonly issues?: readonly Readonly<{
        code: string;
        path: readonly (string | number)[] | null;
        message: string;
        details: null;
    }>[];
    readonly denial?: Readonly<{
        code: string;
        message: string;
        details: null;
    }>;
}

function mutationFailure(input: FailureInput): ApiMutationFailure {
    return {
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: input.code,
        status: input.status,
        message: input.message,
        issues: input.issues ?? null,
        denial: input.denial ?? null,
        retry: null
    };
}
