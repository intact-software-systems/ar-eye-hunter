import { afterAll, afterEach, beforeAll, beforeEach, describe, spyOn, test, type Mock } from 'bun:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';

import { generateVAPIDKeys } from 'web-push';

import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { AUTH_SESSIONS_BY_TOKEN_NAMESPACE } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { PGliteSql } from '../../src/db/pglite-sql-adapter.ts';
import {
    issueTracedTestSession,
    preparePGliteTracedRallarServer,
    type PGliteTracedRallarServer
} from '../db/pglite-traced-rallar-test-runtime.ts';
import {
    ROOM_REF,
    ROUTE_REQUEST_BODIES,
    ROUTES_OF_A_ROOM_GUEST,
    ROUTES_OF_THE_SESSION_ALONE,
    ROUTES_WITHOUT_DATABASE,
    TEST_SCOPE,
    toRouteRequestPath
} from './database-dependent-route-requests.ts';

const UNREACHABLE = Object.assign(new Error('Connection refused'), { code: 'ECONNREFUSED' });
const REFUSED_VALUE = Object.assign(new Error('Invalid byte sequence'), { code: '22021' });
const STATEMENT_FAULT = Object.assign(new Error('Relation does not exist'), { code: '42P01' });

const SCOPE = `apps/${TEST_SCOPE.applicationId}/workspaces/${TEST_SCOPE.workspaceId}`;
const REQUEST = 'requests/00000000-0000-4000-8000-000000000001';

/** Refusals of a healthy server, at least one of each file that maps errors to a status. */
const REFUSALS = [
    ['GET', `/api/state/${SCOPE}/groups/room`, 401, 'nobody'],
    ['GET', `/api/state/${SCOPE}/groups/room`, 404, 'an account'],
    ['POST', `/api/state/${SCOPE}/groups/${REQUEST}`, 401, 'nobody'],
    ['POST', `/api/state/${SCOPE}/groups/${REQUEST}`, 400, 'an account'],
    ['GET', `/api/state/${SCOPE}/clients/reader`, 401, 'nobody'],
    ['GET', `/api/state/${SCOPE}/clients/reader`, 403, 'an account'],
    ['GET', `/api/state/${SCOPE}/groups/room/topology`, 404, 'an account'],
    ['GET', `/api/state/${SCOPE}/stats/summary`, 401, 'nobody'],
    ['GET', `/api/state/${SCOPE}/groups/room/stats`, 404, 'an account'],
    ['GET', '/api/webrtc/ice', 401, 'nobody'],
    ['POST', `/api/auth/ws-ticket/${REQUEST}`, 401, 'nobody'],
    ['POST', `/api/auth/login/${REQUEST}`, 401, 'nobody'],
    ['GET', '/api/ws/session?ticket=unknown', 401, 'nobody'],
    ['GET', `/api/admin/operations/rooms/${SCOPE}`, 401, 'nobody'],
    ['GET', `/api/admin/operations/rooms/${SCOPE}`, 403, 'an account'],
    ['GET', `/api/admin/operations/rooms/${SCOPE}?limit=0`, 400, 'an administrator'],
    ['GET', '/api/admin/operations/overview', 401, 'nobody'],
    ['GET', '/api/admin/operations/overview', 403, 'an account'],
    ['POST', '/api/admin/operations/crdt/integrity', 400, 'an administrator'],
    ['POST', '/api/admin/support/explain/group', 403, 'an account'],
    ['POST', '/api/admin/support/explain/group', 400, 'an administrator'],
    ['POST', '/api/crdt/admin/documents/list', 401, 'nobody'],
    ['POST', '/api/crdt/admin/documents/list', 400, 'an account'],
    ['POST', '/api/crdt/admin/documents/integrity', 400, 'an administrator']
] as const;

interface OpenApiStatuses {
    readonly paths: Readonly<Record<string, Readonly<Record<string, { readonly responses: Readonly<Record<string, object>>; }>>>>;
}

interface DatabaseFailure {
    readonly error: Error;
    readonly from: 'the first statement' | 'the statement after the session read';
}

/** Their upgrade needs a listening server, which this test does not start. */
const SOCKET_ROUTES = [
    'GET /api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/session/guest/watch',
    'GET /api/room-viewings/:viewingId/watch'
];

/** Fails the statements of the one request that runs inside `failing`; the server's own work goes on. */
class RequestFailingDatabase {
    private readonly failing = new AsyncLocalStorage<DatabaseFailure>();

    async run<T>(failure: DatabaseFailure, request: () => Promise<T>): Promise<T> {
        return await this.failing.run(failure, request);
    }

    readonly toServerDatabase = (database: PGliteSql): PGliteSql =>
        new Proxy(database, {
            apply: (target, self, parameters) => {
                const failure = this.failing.getStore();
                // Without a template the call only builds a list of values and reaches no database.
                return failure === undefined || !('raw' in Object(parameters[0])) ||
                        this.isAllowed(failure, parameters.includes(AUTH_SESSIONS_BY_TOKEN_NAMESPACE))
                    ? Reflect.apply(target, self, parameters)
                    : Promise.reject(failure.error);
            },
            get: (target, name, receiver) => {
                const failure = this.failing.getStore();
                return name === 'begin' && failure !== undefined
                    ? () => Promise.reject(failure.error)
                    : Reflect.get(target, name, receiver);
            }
        });

    private isAllowed(failure: DatabaseFailure, readsSession: boolean): boolean {
        return failure.from === 'the statement after the session read' && readsSession;
    }
}

interface ExpectedAnswer {
    readonly status: number;
    readonly body: RegExp;
}

const UNAVAILABLE: ExpectedAnswer = { status: 503, body: /The service is temporarily unavailable/ };
const VALUE_REFUSED: ExpectedAnswer = { status: 400, body: /holds a value that cannot be stored/ };
const FAILED: ExpectedAnswer = { status: 500, body: /failed unexpectedly/ };

type Caller = Pick<AuthSession, 'clientId' | 'accessToken'>;

/** The nearby routes ask the server for the address of the caller. */
const CONNECTION = { requestIP: () => ({ address: '192.0.2.1', family: 'IPv4', port: 4200 }) };

const NEARBY = JSON.stringify({ scopes: [TEST_SCOPE], policy: { mode: 'direct', secret: 'nearby-secret-of-the-test-server-1' } });
const EVENT_FORMAT = { activity: 'match', capacity: 4, courtCapacities: [2, 2] };

interface TestRoute {
    readonly name: string;
    readonly method: string;
    readonly path: string;
}

describe('a route whose database fails', () => {
    const database = new RequestFailingDatabase();
    let server: PGliteTracedRallarServer;
    let administrator: AuthSession;
    let account: AuthSession;
    let guest: Caller;
    let logged: Mock<typeof console.error>;

    beforeAll(async () => {
        server = await preparePGliteTracedRallarServer(
            {
                authentication: { adminClientIds: ['reader'] },
                group: {
                    eventInvitationScopes: [TEST_SCOPE],
                    guestEventPoliciesByApplication: {
                        [TEST_SCOPE.applicationId]: { maximumCourts: 2, maximumCapacity: 4, defaultCapacity: 4 }
                    },
                    temporaryRoomPoliciesByApplication: { [TEST_SCOPE.applicationId]: {} }
                },
                matchmaking: {
                    policiesByApplication: {
                        [TEST_SCOPE.applicationId]: {
                            players: 2,
                            searchTimeoutMs: 120_000,
                            confirmationTimeoutMs: 30_000,
                            maxSearching: 16,
                            eventFormats: [EVENT_FORMAT]
                        }
                    }
                },
                stateApi: { strictReadAuthorization: true }
            },
            database.toServerDatabase,
            {
                nearby: NEARBY,
                webPushVapid: JSON.stringify({ subject: 'mailto:alerts@example.com', ...generateVAPIDKeys() })
            }
        );
        server.rallar.mountWebSocket(server.app).mountRest(server.app).start();
        administrator = await issueTracedTestSession(server.rallar.runtime, 'reader');
        account = await issueTracedTestSession(server.rallar.runtime, 'visitor');
        guest = await toRoomGuestCredential(ROOM_REF, 'c'.repeat(64));
    });
    afterAll(async () => {
        await server.stop();
    });
    beforeEach(() => {
        logged = spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => {
        logged.mockRestore();
    });

    /** What a route logged about the failure itself: a fault of the server is logged, an outage or a refusal is not. */
    function listLoggedErrors(): readonly string[] {
        return logged.mock.calls.filter((call) => call.some((value) => value instanceof Error)).map(([text]) => String(text));
    }

    function listRoutes(): readonly TestRoute[] {
        const routes = server.app.routes
            // `ALL` is a middleware.
            .filter(({ method }) => method !== 'ALL')
            .map(({ method, path }) => ({ name: `${method} ${path}`, method, path }));
        return [...new Map(routes.map((route) => [route.name, route])).values()];
    }

    async function readAnswer(
        { method, path, body }: Pick<TestRoute, 'method' | 'path'> & { readonly body: ApiJsonValue; },
        caller: Caller | undefined
    ): Promise<{ readonly status: number; readonly body: string; }> {
        const response = await server.app.request(path, {
            method,
            headers: {
                'content-type': 'application/json',
                upgrade: 'websocket',
                origin: 'http://localhost',
                ...(caller && { authorization: `Bearer ${caller.accessToken}`, 'x-client-id': caller.clientId })
            },
            ...(method === 'GET' ? {} : { body: JSON.stringify(body) })
        }, CONNECTION);
        return { status: response.status, body: await response.text() };
    }

    /** The routes that do not answer as expected, with what they answer. */
    async function listOtherAnswers(
        routes: readonly TestRoute[],
        failure: DatabaseFailure,
        expected: ExpectedAnswer
    ): Promise<readonly string[]> {
        const others: string[] = [];
        for (const { name, method, path } of routes) {
            const answer = await database.run(failure, async () =>
                await readAnswer({
                    method,
                    path: toRouteRequestPath(path, administrator),
                    body: ROUTE_REQUEST_BODIES.get(name) ?? {}
                }, ROUTES_OF_A_ROOM_GUEST.has(name) ? guest : administrator));
            if (answer.status !== expected.status || !expected.body.test(answer.body)) {
                others.push(`${name} answers ${answer.status}: ${answer.body.slice(0, 200)}`);
            }
        }
        return others;
    }

    function listDatabaseRoutes(): readonly TestRoute[] {
        return listRoutes().filter(({ name }) => !ROUTES_WITHOUT_DATABASE.has(name));
    }

    test('answers 503 while the database cannot be reached', async () => {
        assert.deepEqual(
            await listOtherAnswers(listDatabaseRoutes(), { error: UNREACHABLE, from: 'the first statement' }, UNAVAILABLE),
            []
        );
        assert.deepEqual(listLoggedErrors(), []);
    });

    test('answers 503 when the database is lost after the session was read', async () => {
        const routes = listDatabaseRoutes().filter(({ name }) => !ROUTES_OF_THE_SESSION_ALONE.has(name));

        assert.deepEqual(
            await listOtherAnswers(routes, { error: UNREACHABLE, from: 'the statement after the session read' }, UNAVAILABLE),
            []
        );
    });

    test('answers 400 for a value the database refuses, which only the caller can change', async () => {
        assert.deepEqual(
            await listOtherAnswers(listDatabaseRoutes(), { error: REFUSED_VALUE, from: 'the first statement' }, VALUE_REFUSED),
            []
        );
        assert.deepEqual(listLoggedErrors(), []);
    });

    test('answers 500 for a fault of a statement', async () => {
        assert.deepEqual(
            await listOtherAnswers(listDatabaseRoutes(), { error: STATEMENT_FAULT, from: 'the first statement' }, FAILED),
            []
        );
    });

    test('answers without the database only on the routes that are listed for it', async () => {
        const routes = listRoutes().filter(({ name }) => ROUTES_WITHOUT_DATABASE.has(name) && !SOCKET_ROUTES.includes(name));
        for (const { name, method, path } of routes) {
            const answer = await database.run(
                { error: UNREACHABLE, from: 'the first statement' },
                async () => await readAnswer({ method, path, body: {} }, undefined)
            );

            assert.ok(answer.status < 400, `${name} answers ${answer.status}: ${answer.body}`);
        }
    });

    test('lists only routes that are mounted', () => {
        assert.deepEqual(
            [ROUTES_WITHOUT_DATABASE, ROUTES_OF_THE_SESSION_ALONE, ROUTES_OF_A_ROOM_GUEST, ROUTE_REQUEST_BODIES]
                .flatMap((routes) => [...routes.keys()])
                .filter((listed) => !listRoutes().some(({ name }) => name === listed)),
            []
        );
    });

    test('states the 503 of every read in the OpenAPI document', async () => {
        const { body } = await readAnswer({ method: 'GET', path: '/api/openapi.json', body: {} }, undefined);
        const document: OpenApiStatuses = JSON.parse(body);
        const silent = listDatabaseRoutes()
            .filter(({ path }) => !path.includes('/requests/:requestId'))
            .filter(({ method, path }) => {
                const operation = document.paths[path.replace(/:([A-Za-z]+)/g, '{$1}')]?.[method.toLowerCase()];
                return operation?.responses['503'] === undefined;
            });

        assert.deepEqual(silent.map(({ name }) => name), []);
    });

    test.each([...REFUSALS])('keeps %s %s at %d for %s', async (method, path, status, caller) => {
        const callers = { nobody: undefined, 'an account': account, 'an administrator': administrator };

        const answer = await readAnswer({ method, path, body: {} }, callers[caller]);

        assert.equal(answer.status, status, answer.body);
    });
});
