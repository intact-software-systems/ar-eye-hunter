import { test } from 'bun:test';
import { Hono } from 'hono';
import assert from 'node:assert/strict';
import { TEST_STATE_EVENT_RETENTION_LIMITS } from '../../../../packages/tests/shared-server/rallar-system/state-events/retention/test-state-event-retention-limits.ts';

import { type AppInboxEnqueueInput } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import {
    readAuthenticatedClientMutationIngress,
    toIssuedClientMutationIngressFailure,
    validateIssuedClientMutationIngress
} from '@shared-server/rallar-system/client-state/inbox/authenticated-client-mutation-ingress.ts';
import type { StateSyncCacheHydrationInput } from '@shared-server/rallar-system/state-sync/state-sync-cache-hydration.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import * as clientStateRoutes from '../../src/routes/client-state-routes.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';

import {
    createAuthSession,
    createClientRouteApp,
    createClientRouteDeps,
    createClientSnapshot,
    TEST_SCOPE,
    toClientStateWritten
} from './client-state-route-test-runtime.ts';

const REQUEST_ID = 'ClientMutationRequest_012345';

test('client mutation routes hand the request trace to the AppInbox enqueue and refuse a body trace', async () => {
    const writeCalls: AppInboxEnqueueInput[] = [];
    const app = createClientRouteApp(createClientRouteDeps({
        session: createAuthSession('alice'),
        clientService: {},
        writeClientAppInbox: (input) => {
            writeCalls.push(input);
            return Promise.resolve(toClientStateWritten(createClientSnapshot('alice')));
        }
    }));
    const upsertPrincipal = (requestId: string, headers: Record<string, string>, body: object) =>
        app.request(`/api/state/apps/app-1/workspaces/workspace-1/clients/alice/principal/requests/${requestId}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json', ...headers },
            body: JSON.stringify({ username: 'alice', ...body })
        });

    const traced = await upsertPrincipal('client-route-traced-request', { 'x-request-id': 'trace-client-route' }, {});
    const bodyTraced = await upsertPrincipal('client-route-body-trace-request', {}, { traceId: 'trace-in-body' });

    assert.equal(traced.status, 200);
    assert.equal(traced.headers.get('x-request-id'), 'trace-client-route');
    assert.equal(bodyTraced.status, 400);
    assert.deepEqual(writeCalls.map((enqueue) => enqueue.traceId), ['trace-client-route']);
});

test('a mutation route the timing middleware never traced fails as an unexpected 500, not a client error', async () => {
    const writeCalls: AppInboxEnqueueInput[] = [];
    const deps = createClientRouteDeps({
        session: createAuthSession('alice'),
        clientService: {},
        writeClientAppInbox: (input) => {
            writeCalls.push(input);
            return Promise.resolve(toClientStateWritten(createClientSnapshot('alice')));
        }
    });
    const app = new Hono();
    clientStateRoutes.registerClientStateRoutes(app, deps);

    const response = await app.request(
        '/api/state/apps/app-1/workspaces/workspace-1/clients/alice/principal/requests/client-route-untraced-request',
        { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'alice' }) }
    );

    assert.equal(response.status, 500);
    assert.deepEqual(writeCalls, []);
});

test('malformed client REST mutations return terminal 400 before inbox enqueue', async () => {
    const writeCalls: AppInboxEnqueueInput[] = [];
    const deps = createClientRouteDeps({
        session: createAuthSession('alice'),
        clientService: {},
        writeClientAppInbox: (input) => {
            writeCalls.push(input);
            return Promise.resolve(toClientStateWritten(createClientSnapshot('alice')));
        }
    });
    const app = createClientRouteApp(deps);
    const base = '/api/state/apps/app-1/workspaces/workspace-1/clients/alice';
    const cases = [
        {
            method: 'PUT',
            path: `${base}/principal`,
            body: { username: '', status: 'unknown' }
        },
        {
            method: 'PUT',
            path: `${base}/instances/browser`,
            body: { capabilities: [42] }
        },
        {
            method: 'PUT',
            path: `${base}/instances/browser/sessions/alice-session`,
            body: { generationId: { forged: true } }
        },
        {
            method: 'PUT',
            path: `${base}/instances/browser/sessions/alice-session`,
            body: {
                generationId: 'generation-1',
                connectedAtEpochMs: 2,
                lastHeartbeatAtEpochMs: 1
            }
        },
        {
            method: 'POST',
            path: `${base}/instances/browser/sessions/alice-session/heartbeat`,
            body: { generationId: 'generation-1', lastHeartbeatAtEpochMs: -1 }
        },
        {
            method: 'POST',
            path: `${base}/instances/browser/sessions/alice-session/heartbeat`,
            body: {
                generationId: 'generation-1',
                lastHeartbeatAtEpochMs: 2,
                expiresAtEpochMs: 1
            }
        },
        {
            method: 'POST',
            path: `${base}/instances/browser/sessions/alice-session/disconnect`,
            body: {}
        },
        {
            method: 'POST',
            path: `${base}/instances/browser/sessions/alice-session/disconnect`,
            body: {
                generationId: 'generation-1',
                disconnectedAtEpochMs: 1,
                lastHeartbeatAtEpochMs: 2
            }
        }
    ] as const;

    for (const testCase of cases) {
        const response = await app.request(`${testCase.path}/requests/${REQUEST_ID}`, {
            method: testCase.method,
            headers: {
                authorization: 'Bearer token',
                'content-type': 'application/json'
            },
            body: JSON.stringify(testCase.body)
        });
        assert.equal(response.status, 400, testCase.path);
        assert.match((await response.json()).message, /Client|client/);
    }
    assert.equal(writeCalls.length, 0);
});

test('client REST lifecycle accepts equal causal timestamp boundaries', async () => {
    const writeCalls: AppInboxEnqueueInput[] = [];
    const deps = createClientRouteDeps({
        session: createAuthSession('alice'),
        clientService: {},
        writeClientAppInbox: (input) => {
            writeCalls.push(input);
            return Promise.resolve(toClientStateWritten(createClientSnapshot('alice')));
        }
    });
    const app = createClientRouteApp(deps);
    const session = '/api/state/apps/app-1/workspaces/workspace-1/clients/alice/instances/browser/sessions/alice-session';
    const cases = [
        {
            method: 'PUT',
            path: session,
            body: {
                generationId: 'generation-connect',
                authenticatedAtEpochMs: 1,
                connectedAtEpochMs: 1,
                lastHeartbeatAtEpochMs: 1,
                expiresAtEpochMs: 1
            }
        },
        {
            method: 'POST',
            path: `${session}/heartbeat`,
            body: {
                generationId: 'generation-heartbeat',
                lastHeartbeatAtEpochMs: 1,
                expiresAtEpochMs: 1
            }
        },
        {
            method: 'POST',
            path: `${session}/disconnect`,
            body: {
                generationId: 'generation-disconnect',
                disconnectedAtEpochMs: 1,
                lastHeartbeatAtEpochMs: 1,
                expiresAtEpochMs: 1
            }
        }
    ] as const;

    for (const testCase of cases) {
        const response = await app.request(`${testCase.path}/requests/${REQUEST_ID}`, {
            method: testCase.method,
            headers: {
                authorization: 'Bearer token',
                'content-type': 'application/json'
            },
            body: JSON.stringify(testCase.body)
        });
        assert.equal(response.status, 200, testCase.path);
    }
    assert.equal(writeCalls.length, 3);
});

test('client REST mutation preserves explicit terminal idempotency 409', async () => {
    const conflict = Object.assign(
        new Error('Client mutation command differs for request same-request'),
        {
            code: 'client-mutation-idempotency-conflict',
            status: 409
        }
    );
    let writeCount = 0;
    const deps = createClientRouteDeps({
        session: createAuthSession('alice'),
        clientService: {},
        writeClientAppInbox: () => {
            writeCount += 1;
            return Promise.reject(conflict);
        }
    });
    const response = await createClientRouteApp(deps).request(
        `/api/state/apps/app-1/workspaces/workspace-1/clients/alice/principal/requests/${REQUEST_ID}`,
        {
            method: 'PUT',
            headers: {
                authorization: 'Bearer token',
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                username: 'alice',
                metadata: { beta: 2, alpha: 1 }
            })
        }
    );

    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'client-mutation-idempotency-conflict',
        status: 409,
        message: 'Client mutation command differs for request same-request',
        issues: null,
        denial: null,
        retry: null
    });
    assert.equal(writeCount, 1);
});

test('a session heartbeat whose issued session expired before enqueue answers its typed 401, not 500', async () => {
    const session = createAuthSession('alice');
    const expired = { ...session, expiresAtEpochMs: session.issuedAtEpochMs + 1 };
    const deps = createClientRouteDeps({
        session: expired,
        clientService: {},
        writeClientAppInbox: (enqueue, authority) => {
            const [firstIssue, ...otherIssues] = validateIssuedClientMutationIngress(
                authority,
                readAuthenticatedClientMutationIngress(enqueue),
                Date.now()
            );
            assert.ok(firstIssue, 'the expired session yields an ingress issue');
            return Promise.resolve(Either.ofLeft(toIssuedClientMutationIngressFailure([firstIssue, ...otherIssues])));
        }
    });
    const response = await createClientRouteApp(deps).request(
        `/api/state/apps/app-1/workspaces/workspace-1/clients/alice/instances/browser/sessions/alice-session/heartbeat/requests/${REQUEST_ID}`,
        {
            method: 'POST',
            headers: {
                authorization: 'Bearer token',
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                generationId: 'generation-heartbeat',
                lastHeartbeatAtEpochMs: 1,
                expiresAtEpochMs: 2
            })
        }
    );

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'client-mutation-session-expired',
        status: 401,
        message: 'Authenticated client mutation session is expired.',
        issues: [{
            code: 'client-mutation-session-expired',
            path: ['authority', 'expiresAtEpochMs'],
            message: 'Authenticated client mutation session is expired.',
            details: null
        }],
        denial: {
            code: 'client-mutation-session-expired',
            message: 'Authenticated client mutation session is expired.',
            details: null
        },
        retry: null
    });
});

test('client mutation routes hydrate the receiving node cache from remotely processed results', async () => {
    const baseSnapshot = createClientSnapshot('alice');
    const snapshot: ClientSnapshot = {
        ...baseSnapshot,
        stateRevision: 3,
        principal: {
            ...baseSnapshot.principal,
            snapshotVersion: 3,
            presenceVersion: 2
        },
        activeSessions: [{
            ...TEST_SCOPE,
            principalId: 'alice',
            clientInstanceId: 'instance-1',
            sessionId: 'alice-session',
            generationId: 'generation-1',
            generationVersion: 1,
            status: 'active',
            presenceState: 'online',
            transport: 'ws',
            connectionId: 'connection-1',
            authenticatedAtEpochMs: 1,
            connectedAtEpochMs: 1,
            lastHeartbeatAtEpochMs: 1,
            expiresAtEpochMs: 9_999_999_999_999,
            disconnectedAtEpochMs: null,
            disconnectReason: null
        }],
        isOnline: true,
        activeSessionCount: 1,
        lastSeenAtEpochMs: 1
    };
    const hydrationInputs: StateSyncCacheHydrationInput[] = [];
    let cachedSnapshot = baseSnapshot;
    const app = createTracedApiTestApp();
    clientStateRoutes.registerClientStateRoutes(app, {
        strictReadAuthorization: false,
        nowEpochMs: Date.now,
        stateEventRetention: TEST_STATE_EVENT_RETENTION_LIMITS,
        clientStateService: {
            listSnapshots: () => Promise.resolve([]),
            readSnapshot: () => Promise.resolve(cachedSnapshot),
            readPresenceSnapshot: () => Promise.resolve(undefined),
            listEvents: () => Promise.resolve([]),
            listRecentEvents: () => Promise.resolve([]),
            listEventPage: () => Promise.resolve({ events: [], hasMore: false })
        },
        requireApiAuthSession: () => Promise.resolve(createAuthSession('alice')),
        writeClientAppInbox: (_input: AppInboxEnqueueInput) =>
            Promise.resolve(Either.ofRight({
                status: 'ok',
                result: { snapshot, event: null }
            })),
        hydrateStateSyncSnapshotCaches: (input) => {
            hydrationInputs.push(input);
            cachedSnapshot = input.clients?.[0] ?? cachedSnapshot;
            return Promise.resolve({ clientSnapshotCount: 1, groupSnapshotCount: 0 });
        },
        readClientSnapshot: () => Promise.resolve({ status: 'found', source: 'cache', snapshot: cachedSnapshot })
    });

    const response = await app.request(
        '/api/state/apps/app-1/workspaces/workspace-1/clients/alice/instances/' +
            `instance-1/sessions/alice-session/requests/${REQUEST_ID}`,
        {
            method: 'PUT',
            headers: {
                authorization: 'Bearer token',
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                generationId: 'generation-1',
                authenticatedAtEpochMs: 1,
                connectedAtEpochMs: 1,
                lastHeartbeatAtEpochMs: 1,
                expiresAtEpochMs: 9_999_999_999_999
            })
        }
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), snapshot);
    assert.deepEqual(hydrationInputs, [{ clients: [snapshot] }]);

    const readResponse = await app.request(
        '/api/state/apps/app-1/workspaces/workspace-1/clients/alice',
        { headers: { authorization: 'Bearer token' } }
    );

    assert.equal(readResponse.status, 200);
    assert.deepEqual(await readResponse.json(), snapshot);
});

test('client mutation routes preserve committed success when cache hydration fails', async () => {
    const snapshot = createClientSnapshot('alice');
    const warnings: Parameters<typeof console.warn>[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: Parameters<typeof console.warn>) => warnings.push(args);
    try {
        const deps = createClientRouteDeps({
            session: createAuthSession('alice'),
            clientService: {},
            writeClientAppInbox: () =>
                Promise.resolve({
                    status: 'ok',
                    result: { snapshot, event: null }
                }),
            hydrateStateSyncSnapshotCaches: () => Promise.reject(new Error('local cache observer failed'))
        });
        const app = createClientRouteApp(deps);

        const response = await app.request(
            `/api/state/apps/app-1/workspaces/workspace-1/clients/alice/principal/requests/${REQUEST_ID}`,
            {
                method: 'PUT',
                headers: {
                    authorization: 'Bearer token',
                    'content-type': 'application/json'
                },
                body: JSON.stringify({
                    username: 'alice'
                })
            }
        );

        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), snapshot);
        assert.equal(warnings.length, 1);
        assert.equal(warnings[0]?.[0], 'Failed to hydrate client mutation snapshot cache');
    }
    finally {
        console.warn = originalWarn;
    }
});
