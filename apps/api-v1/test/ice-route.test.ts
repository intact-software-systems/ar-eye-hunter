import { test } from 'bun:test';
import { Hono } from 'hono';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { createHmacAuthCredentialIssuer } from '@shared-server/rallar-system/auth/credentials/auth-credential-issuer.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import type {
    ApiV1CloudflareIceConfiguration,
    ApiV1IceConfiguration,
    ApiV1MeteredIceConfiguration
} from '../src/configuration/api-v1-configuration.ts';
import { readApiV1Configuration } from '../src/configuration/read-api-v1-configuration.ts';
import type { TurnProviderFailure } from '../src/ice/read-turn-ice-servers.ts';
import { createLocalIceConfig, registerIceRoutes } from '../src/routes/ice-route.ts';
import { requireApiAuthSession } from '../src/services/request-auth-service.ts';
import { withPGliteSql } from './db/pglite-auth-test-harness.ts';

const RATE_LIMIT = { windowMs: 60_000, requests: 10 };
const METERED_ICE_SERVERS = [{ urls: ['turn:metered.example.test'], username: 'metered-user', credential: 'metered-pass' }];
const CLOUDFLARE_ICE_SERVERS = [
    { urls: ['stun:cloudflare.example.test:3478'] },
    { urls: ['turn:cloudflare.example.test:3478?transport=udp'], username: 'cloudflare-user', credential: 'cloudflare-pass' }
];
const METERED_CONFIGURATION: ApiV1MeteredIceConfiguration = {
    mode: 'metered',
    cacheTtlMs: 60_000,
    rateLimit: RATE_LIMIT,
    appName: 'rallar-test',
    apiKey: 'metered-secret',
    region: 'eu'
};
const CLOUDFLARE_CONFIGURATION: ApiV1CloudflareIceConfiguration = {
    mode: 'cloudflare',
    cacheTtlMs: 60_000,
    rateLimit: RATE_LIMIT,
    keyId: 'turn-key-id',
    apiToken: 'cloudflare-secret',
    reserve: { appName: 'rallar-test', apiKey: 'metered-secret', region: 'eu' }
};
const NO_TURN_PROVIDER = {
    fetchTurnProvider: () => Promise.reject(new Error('Local ICE asks no provider.')),
    onTurnProviderFailure: () => undefined
};

test('local ICE configuration uses the resolved cache lifetime', () => {
    assert.deepEqual(createLocalIceConfig(1_000, 300_000), {
        iceServers: [],
        expiresAtEpochMs: 301_000
    });
});

test('ICE route applies resolved authentication and request-rate policy', async () => {
    const app = new Hono();
    const session = testSession();
    registerIceRoutes(app, {
        requireApiAuthSession: () => Promise.resolve(session),
        configuration: {
            mode: 'local',
            cacheTtlMs: 60_000,
            rateLimit: { windowMs: 60_000, requests: 1 }
        },
        nowEpochMs: () => 300_000,
        ...NO_TURN_PROVIDER
    });

    const first = await app.request('/api/webrtc/ice');
    const second = await app.request('/api/webrtc/ice');

    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), {
        iceServers: [],
        expiresAtEpochMs: 360_000
    });
    assert.equal(second.status, 429);
});

test('Metered ICE route caches one provider response for the resolved lifetime', async () => {
    const provider = createTurnProvider(() => Response.json(METERED_ICE_SERVERS));
    const app = createIceApp(METERED_CONFIGURATION, provider);

    const first = await app.request('/api/webrtc/ice');
    const second = await app.request('/api/webrtc/ice');

    assert.equal(first.status, 200);
    assert.deepEqual(provider.requestedHosts, ['rallar-test.metered.live']);
    assert.deepEqual(await second.json(), { iceServers: METERED_ICE_SERVERS, expiresAtEpochMs: 360_000 });
});

test('Cloudflare ICE route asks once for day-long credentials and never asks the reserve while Cloudflare answers', async () => {
    const requests: Request[] = [];
    const provider = createTurnProvider((request) => {
        requests.push(request);
        return Response.json({ iceServers: CLOUDFLARE_ICE_SERVERS }, { status: 201 });
    });
    const app = createIceApp(CLOUDFLARE_CONFIGURATION, provider);

    await app.request('/api/webrtc/ice');
    const second = await app.request('/api/webrtc/ice');

    assert.deepEqual(await second.json(), { iceServers: CLOUDFLARE_ICE_SERVERS, expiresAtEpochMs: 360_000 });
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.method, 'POST');
    assert.equal(
        requests[0]!.url,
        'https://rtc.live.cloudflare.com/v1/turn/keys/turn-key-id/credentials/generate-ice-servers'
    );
    assert.equal(requests[0]!.headers.get('authorization'), 'Bearer cloudflare-secret');
    assert.deepEqual(await requests[0]!.json(), { ttl: 86_400 });
    assert.deepEqual(provider.failures, []);
});

const CLOUDFLARE_FAILURES: readonly {
    readonly name: string;
    readonly respond: (request: Request) => Response | Promise<Response>;
    readonly reason: TurnProviderFailure['reason'];
}[] = [
    { name: 'a refused credential request', respond: () => new Response('provider detail', { status: 403 }), reason: 'http-403' },
    { name: 'a network error', respond: () => Promise.reject(new Error('connect provider detail')), reason: 'network-error' },
    { name: 'a hanging request', respond: rejectWhenAborted, reason: 'timeout' },
    { name: 'a body that is not JSON', respond: () => new Response('<html>'), reason: 'malformed-response' },
    { name: 'a body without servers', respond: () => Response.json({}), reason: 'malformed-response' },
    { name: 'an empty server list', respond: () => Response.json({ iceServers: [] }), reason: 'malformed-response' },
    { name: 'a server without a URL', respond: () => Response.json({ iceServers: [{ urls: [] }] }), reason: 'malformed-response' }
];

for (const { name, respond, reason } of CLOUDFLARE_FAILURES) {
    test(`Cloudflare ICE route gives out the Metered reserve after ${name}`, async () => {
        await withShortTimeouts(async () => {
            const provider = createTurnProvider((request) => isCloudflare(request) ? respond(request) : Response.json(METERED_ICE_SERVERS));
            const response = await createIceApp(CLOUDFLARE_CONFIGURATION, provider).request('/api/webrtc/ice');

            assert.equal(response.status, 200);
            assert.deepEqual(await response.json(), { iceServers: METERED_ICE_SERVERS, expiresAtEpochMs: 360_000 });
            assert.deepEqual(provider.failures, [{ provider: 'cloudflare', reason }]);
        });
    });
}

test('Cloudflare ICE route gives out the Metered reserve when Cloudflare stops in the middle of its answer', async () => {
    await withShortTimeouts(async () => {
        await using server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response(createUnfinishedBody()) });
        const provider = createTurnProvider((request) =>
            isCloudflare(request) ? fetch(server.url, { signal: request.signal }) : Response.json(METERED_ICE_SERVERS)
        );

        const response = await createIceApp(CLOUDFLARE_CONFIGURATION, provider).request('/api/webrtc/ice');

        assert.deepEqual((await response.json()).iceServers, METERED_ICE_SERVERS);
        assert.deepEqual(provider.failures, [{ provider: 'cloudflare', reason: 'timeout' }]);
    });
});

test('Cloudflare ICE route gives out the Metered reserve when the token cannot be sent', async () => {
    const provider = createTurnProvider(() => Response.json(METERED_ICE_SERVERS));
    const app = createIceApp({ ...CLOUDFLARE_CONFIGURATION, apiToken: 'cloudflare\u2013secret' }, provider);

    const response = await app.request('/api/webrtc/ice');

    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).iceServers, METERED_ICE_SERVERS);
    assert.deepEqual(provider.requestedHosts, ['rallar-test.metered.live']);
    assert.deepEqual(provider.failures, [{ provider: 'cloudflare', reason: 'unusable-request' }]);
});

test('Metered ICE route reports an app name that makes no address and answers 502', async () => {
    const provider = createTurnProvider(() => Response.json(METERED_ICE_SERVERS));
    const app = createIceApp({ ...METERED_CONFIGURATION, appName: 'rallar test' }, provider);

    const response = await app.request('/api/webrtc/ice');

    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'ICE configuration is temporarily unavailable' });
    assert.deepEqual(provider.failures, [{ provider: 'metered', reason: 'unusable-request' }]);
});

test('Cloudflare ICE route without a reserve fails with a fixed message and asks again on the next request', async () => {
    let cloudflareAnswers = false;
    const provider = createTurnProvider(() =>
        cloudflareAnswers
            ? Response.json({ iceServers: CLOUDFLARE_ICE_SERVERS }, { status: 201 })
            : new Response('provider detail', { status: 500 })
    );
    const app = createIceApp({ ...CLOUDFLARE_CONFIGURATION, reserve: undefined }, provider);

    const failed = await app.request('/api/webrtc/ice');
    cloudflareAnswers = true;
    const recovered = await app.request('/api/webrtc/ice');

    assert.equal(failed.status, 502);
    assert.deepEqual(await failed.json(), { error: 'ICE configuration is temporarily unavailable' });
    assert.equal(recovered.status, 200);
});

test('ICE route reports both providers and answers 502 when Cloudflare and the reserve fail', async () => {
    const provider = createTurnProvider((request) =>
        isCloudflare(request) ? new Response('first detail', { status: 500 }) : new Response('second detail', { status: 402 })
    );

    const response = await createIceApp(CLOUDFLARE_CONFIGURATION, provider).request('/api/webrtc/ice');

    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'ICE configuration is temporarily unavailable' });
    assert.deepEqual(provider.failures, [
        { provider: 'cloudflare', reason: 'http-500' },
        { provider: 'metered', reason: 'http-402' }
    ]);
});

test('ICE route returns to Cloudflare when the window in which the reserve was given out ends', async () => {
    await withMutableClock(300_000, async (clock) => {
        let cloudflareAnswers = false;
        const provider = createTurnProvider((request) => {
            if (!isCloudflare(request)) {
                return Response.json(METERED_ICE_SERVERS);
            }
            return cloudflareAnswers
                ? Response.json({ iceServers: CLOUDFLARE_ICE_SERVERS }, { status: 201 })
                : new Response(null, { status: 503 });
        });
        const app = createIceApp(CLOUDFLARE_CONFIGURATION, provider, () => clock.nowEpochMs);

        const reserve = await app.request('/api/webrtc/ice');
        cloudflareAnswers = true;
        clock.nowEpochMs += CLOUDFLARE_CONFIGURATION.cacheTtlMs + 1;
        const returned = await app.request('/api/webrtc/ice');

        assert.deepEqual((await reserve.json()).iceServers, METERED_ICE_SERVERS);
        assert.deepEqual((await returned.json()).iceServers, CLOUDFLARE_ICE_SERVERS);
    });
});

test('ICE route advertises at least 30 seconds of validity near the end of the cache window', async () => {
    await withMutableClock(300_000, async (clock) => {
        const app = new Hono();
        registerIceRoutes(app, {
            requireApiAuthSession: () => Promise.resolve(testSession()),
            configuration: {
                mode: 'local',
                cacheTtlMs: 300_000,
                rateLimit: { windowMs: 60_000, requests: 10 }
            },
            nowEpochMs: () => clock.nowEpochMs,
            ...NO_TURN_PROVIDER
        });

        const first = await app.request('/api/webrtc/ice');
        clock.nowEpochMs = 600_000 - 178;
        const nearExpiry = await app.request('/api/webrtc/ice');

        assert.deepEqual(await first.json(), { iceServers: [], expiresAtEpochMs: 600_000 });
        assert.deepEqual(await nearExpiry.json(), {
            iceServers: [],
            expiresAtEpochMs: 600_000 - 178 + 30_000
        });
    });
});

test('ICE route refreshes the provider only after the cache window really ends', async () => {
    await withMutableClock(300_000, async (clock) => {
        const provider = createTurnProvider(() => Response.json(METERED_ICE_SERVERS));
        const app = createIceApp({ ...METERED_CONFIGURATION, cacheTtlMs: 300_000 }, provider, () => clock.nowEpochMs);

        await app.request('/api/webrtc/ice');
        clock.nowEpochMs = 600_000 - 178;
        const nearExpiry = await app.request('/api/webrtc/ice');
        const providerCallsNearExpiry = provider.requestedHosts.length;
        clock.nowEpochMs = 600_000 + 1;
        const afterExpiry = await app.request('/api/webrtc/ice');

        assert.equal(providerCallsNearExpiry, 1);
        assert.equal((await nearExpiry.json()).expiresAtEpochMs, 600_000 - 178 + 30_000);
        assert.equal(provider.requestedHosts.length, 2);
        assert.equal((await afterExpiry.json()).expiresAtEpochMs, 600_000 + 1 + 300_000);
    });
});

test('canonical retention ICE budget admits 101 requests and denies 102 for one authenticated principal', async () => {
    await withPGliteSql(async (sql) => {
        const configuration = await readFixtureConfiguration('101');
        const repository = new AuthSessionRepository(new PSqlRuntimeStateRepository(sql));
        const session = await issueSession(repository);
        const fixedNow = Date.now();
        const originalNow = Date.now;
        Date.now = () => fixedNow;
        try {
            const app = new Hono();
            registerIceRoutes(app, {
                configuration: configuration.ice,
                requireApiAuthSession: (request) => requireApiAuthSession(request, repository),
                nowEpochMs: () => fixedNow,
                ...NO_TURN_PROVIDER
            });
            for (let request = 1; request <= 101; request += 1) {
                const response = await app.request('/api/webrtc/ice', { headers: authHeaders(session) });
                assert.equal(response.status, 200, `ICE admission ${request} of 101`);
                assert.deepEqual(await response.json(), { iceServers: [], expiresAtEpochMs: fixedNow + 300_000 });
            }
            const denied = await app.request('/api/webrtc/ice', { headers: authHeaders(session) });
            assert.equal(denied.status, 429);
            assert.deepEqual(await denied.json(), { error: 'Too many ICE configuration requests' });
        }
        finally {
            Date.now = originalNow;
        }
    });
});

test('canonical default ICE budget preserves authentication, client isolation and window expiry', async () => {
    await withPGliteSql(async (sql) => {
        const configuration = await readFixtureConfiguration();
        const repository = new AuthSessionRepository(new PSqlRuntimeStateRepository(sql));
        const session = await issueSession(repository);
        const otherSession = await issueSession(repository);
        let clock = Date.now();
        const originalNow = Date.now;
        Date.now = () => clock;
        try {
            const app = new Hono();
            registerIceRoutes(app, {
                configuration: configuration.ice,
                requireApiAuthSession: (request) => requireApiAuthSession(request, repository),
                nowEpochMs: () => clock,
                ...NO_TURN_PROVIDER
            });
            assert.equal((await app.request('/api/webrtc/ice')).status, 401);
            for (let request = 1; request <= 20; request += 1) {
                assert.equal((await app.request('/api/webrtc/ice', { headers: authHeaders(session) })).status, 200);
            }
            assert.equal((await app.request('/api/webrtc/ice', { headers: authHeaders(session) })).status, 429);
            assert.equal((await app.request('/api/webrtc/ice', { headers: authHeaders(otherSession) })).status, 200);
            clock += 120_000;
            assert.equal((await app.request('/api/webrtc/ice', { headers: authHeaders(session) })).status, 200);
        }
        finally {
            Date.now = originalNow;
        }
    });
});

interface TurnProviderDouble {
    readonly requestedHosts: readonly string[];
    readonly failures: readonly TurnProviderFailure[];
    readonly fetchTurnProvider: (request: Request) => Promise<Response>;
    readonly onTurnProviderFailure: (failure: TurnProviderFailure) => void;
}

function createTurnProvider(respond: (request: Request) => Response | Promise<Response>): TurnProviderDouble {
    const requestedHosts: string[] = [];
    const failures: TurnProviderFailure[] = [];
    return {
        requestedHosts,
        failures,
        fetchTurnProvider: async (request) => {
            requestedHosts.push(new URL(request.url).host);
            return await respond(request);
        },
        onTurnProviderFailure: (failure) => failures.push(failure)
    };
}

function createIceApp(
    configuration: ApiV1IceConfiguration,
    provider: TurnProviderDouble,
    nowEpochMs: () => number = () => 300_000
): Hono {
    const app = new Hono();
    registerIceRoutes(app, {
        requireApiAuthSession: () => Promise.resolve(testSession()),
        configuration,
        nowEpochMs,
        fetchTurnProvider: provider.fetchTurnProvider,
        onTurnProviderFailure: provider.onTurnProviderFailure
    });
    return app;
}

function isCloudflare(request: Request): boolean {
    return new URL(request.url).host === 'rtc.live.cloudflare.com';
}

function rejectWhenAborted(request: Request): Promise<Response> {
    return new Promise((_resolve, reject) => {
        request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
    });
}

/** Sends the headers and the first byte, and then nothing. */
function createUnfinishedBody(): ReadableStream<Uint8Array> {
    return new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode('{')) });
}

/** Keeps the hanging provider from holding the test for the real limit; the request still has to carry a limit. */
async function withShortTimeouts(run: () => Promise<void>): Promise<void> {
    const originalTimeout = AbortSignal.timeout;
    AbortSignal.timeout = () => originalTimeout.call(AbortSignal, 20);
    try {
        await run();
    }
    finally {
        AbortSignal.timeout = originalTimeout;
    }
}

async function withMutableClock(
    startEpochMs: number,
    run: (clock: { nowEpochMs: number; }) => Promise<void>
): Promise<void> {
    const clock = { nowEpochMs: startEpochMs };
    const originalNow = Date.now;
    Date.now = () => clock.nowEpochMs;
    try {
        await run(clock);
    }
    finally {
        Date.now = originalNow;
    }
}

function readFixtureConfiguration(requests?: string) {
    const resource = (name: string) => new URL(`../resources/configuration/${name}-config.json`, import.meta.url);
    const environment: Record<string, string> = {
        RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
        RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: '[]',
        RALLAR_AUTH_CREDENTIAL_SECRET: 'local-test-auth-secret-0123456789',
        RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: 'local-test-operator-secret-0123456789'
    };
    if (requests !== undefined) {
        environment.RALLAR_ICE_RATE_LIMIT_REQUESTS = requests;
    }
    return readApiV1Configuration({
        environment,
        hardwareConcurrency: 4,
        readTextFile: (url) => readFile(url, 'utf8'),
        defaultsUrl: resource('defaults'),
        profileUrls: { dev: resource('dev'), prod: resource('prod'), 'prod-hardened': resource('prod-hardened'), 'prod-in-memory': resource('prod-in-memory') },
        staticClientsUrl: new URL('../resources/authorised-clients.json', import.meta.url)
    });
}

async function issueSession(repository: AuthSessionRepository): Promise<AuthSession> {
    const sessionId = crypto.randomUUID();
    const issuer = createHmacAuthCredentialIssuer('local-test-auth-secret-0123456789');
    const session = {
        clientId: `ice-client-${crypto.randomUUID()}`,
        username: 'charlie',
        sessionId,
        accessToken: await issuer.issueAccessToken(sessionId),
        issuedAtEpochMs: Date.now(),
        expiresAtEpochMs: Date.now() + 3_600_000
    };
    await repository.putSession(session);
    return session;
}

function authHeaders(session: AuthSession): Record<string, string> {
    return { authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId };
}

function testSession(): AuthSession {
    return {
        clientId: `ice-client-${crypto.randomUUID()}`,
        username: 'alice',
        accessToken: 'access-token',
        sessionId: 'session-1',
        expiresAtEpochMs: 360_000
    };
}
