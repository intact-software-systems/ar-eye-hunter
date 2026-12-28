import { test } from 'bun:test';
import { Hono } from 'hono';
import assert from 'node:assert/strict';
import type { ApiV1StateApiConfiguration } from '../../../src/configuration/api-v1-configuration.ts';
import { createStateApiResilienceMiddleware } from '../../../src/services/state-api/state-api-resilience-middleware.ts';

test('state API event-list middleware uses event-list rate limits', async () => {
    const app = new Hono();
    app.use(
        '/api/state/*',
        createStateApiResilienceMiddleware({
            namespace: `test-${crypto.randomUUID()}`,
            configuration: createStateApiConfiguration({ request: 100, eventList: 1 })
        })
    );
    app.get(
        '/api/state/apps/app/workspaces/workspace/groups/room/events',
        (c) => c.json({ ok: true })
    );

    const first = await app.request(
        '/api/state/apps/app/workspaces/workspace/groups/room/events',
        { headers: { 'x-client-id': 'alice' } }
    );
    const second = await app.request(
        '/api/state/apps/app/workspaces/workspace/groups/room/events',
        { headers: { 'x-client-id': 'alice' } }
    );

    assert.equal(first.status, 200);
    assert.equal(second.status, 429);
    assert.deepEqual(await second.json(), {
        error: 'Too many state API requests'
    });
});

test('state API event page middleware uses event-list rate limits', async () => {
    const app = new Hono();
    app.use(
        '/api/state/*',
        createStateApiResilienceMiddleware({
            namespace: `test-${crypto.randomUUID()}`,
            configuration: createStateApiConfiguration({ request: 100, eventList: 1 })
        })
    );
    app.get(
        '/api/state/apps/app/workspaces/workspace/groups/room/events/page',
        (c) => c.json({ ok: true })
    );

    const first = await app.request(
        '/api/state/apps/app/workspaces/workspace/groups/room/events/page',
        { headers: { 'x-client-id': 'alice' } }
    );
    const second = await app.request(
        '/api/state/apps/app/workspaces/workspace/groups/room/events/page',
        { headers: { 'x-client-id': 'alice' } }
    );

    assert.equal(first.status, 200);
    assert.equal(second.status, 429);
    assert.deepEqual(await second.json(), {
        error: 'Too many state API requests'
    });
});

test('state API circuit breaker opens after repeated server failures', async () => {
    const app = new Hono();
    app.use(
        '/api/state/*',
        createStateApiResilienceMiddleware({
            namespace: `test-${crypto.randomUUID()}`,
            configuration: createStateApiConfiguration({
                request: 100,
                failureThreshold: 0,
                circuitDurationMs: 60_000
            })
        })
    );
    app.get('/api/state/failing', (c) => c.json({ error: 'failed' }, 500));

    const first = await app.request('/api/state/failing', {
        headers: { 'x-client-id': 'alice' }
    });
    const second = await app.request('/api/state/failing', {
        headers: { 'x-client-id': 'alice' }
    });

    assert.equal(first.status, 500);
    assert.equal(second.status, 503);
    assert.deepEqual(await second.json(), {
        error: 'State API is temporarily unavailable'
    });
});

test('state API circuit breaker ignores repeated revision-floor conflicts', async () => {
    const app = new Hono();
    app.use(
        '/api/state/*',
        createStateApiResilienceMiddleware({
            namespace: `test-${crypto.randomUUID()}`,
            configuration: createStateApiConfiguration({
                request: 100,
                failureThreshold: 0,
                circuitDurationMs: 60_000
            })
        })
    );
    app.get(
        '/api/state/client-error',
        (c) => c.json({ code: 'state-revision-floor-not-satisfied' }, 409)
    );

    const first = await app.request('/api/state/client-error', {
        headers: { 'x-client-id': 'alice' }
    });
    const second = await app.request('/api/state/client-error', {
        headers: { 'x-client-id': 'alice' }
    });

    assert.equal(first.status, 409);
    assert.equal(second.status, 409);
});

test('state API rate limiting uses the canonical client mutation failure', async () => {
    const app = new Hono();
    app.use(
        '/api/state/*',
        createStateApiResilienceMiddleware({
            namespace: `test-${crypto.randomUUID()}`,
            configuration: createStateApiConfiguration({ windowMs: 12_500, request: 1 })
        })
    );
    const path = '/api/state/apps/app/workspaces/workspace/clients/alice/principal/' +
        'requests/Request_ID-012345678';
    app.put(path, (context) => context.json({ ok: true }));

    const success = await app.request(path, { method: 'PUT' });
    assert.equal(success.status, 200);
    assert.equal(success.headers.get('retry-after'), null);
    const response = await app.request(path, { method: 'PUT' });

    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '13');
    assert.deepEqual(await response.json(), {
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'rate-limited',
        status: 429,
        message: 'Too many state API requests',
        issues: null,
        denial: null,
        retry: {
            kind: 'rate-limited',
            retryAfterMs: 12_500,
            attempts: null,
            lane: null,
            queueAgeMs: null,
            dueAgeMs: null
        }
    });
});

test('state API circuit breaking uses the canonical client mutation failure', async () => {
    const app = new Hono();
    app.use(
        '/api/state/*',
        createStateApiResilienceMiddleware({
            namespace: `test-${crypto.randomUUID()}`,
            configuration: createStateApiConfiguration({
                request: 100,
                failureThreshold: 0,
                circuitDurationMs: 60_000
            })
        })
    );
    const path = '/api/state/apps/app/workspaces/workspace/clients/alice/principal/' +
        'requests/Request_ID-012345678';
    app.put(path, (context) => context.json({ error: 'failed' }, 500));

    assert.equal((await app.request(path, { method: 'PUT' })).status, 500);
    const response = await app.request(path, { method: 'PUT' });

    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'api-mutation-unavailable',
        status: 503,
        message: 'State API is temporarily unavailable',
        issues: null,
        denial: null,
        retry: {
            kind: 'unavailable',
            retryAfterMs: null,
            attempts: null,
            lane: null,
            queueAgeMs: null,
            dueAgeMs: null
        }
    });
});

function createStateApiConfiguration(
    input: Readonly<{
        windowMs?: number;
        request: number;
        eventList?: number;
        failureThreshold?: number;
        circuitDurationMs?: number;
    }>
): ApiV1StateApiConfiguration {
    const circuitDurationMs = input.circuitDurationMs ?? 10_000;
    return {
        strictReadAuthorization: false,
        rateLimits: {
            windowMs: input.windowMs ?? 60_000,
            request: input.request,
            eventList: input.eventList ?? 60,
            refusedLogin: 600
        },
        circuitBreaker: {
            failureThreshold: input.failureThreshold ?? 10,
            openDurationMs: circuitDurationMs,
            resetDurationMs: circuitDurationMs,
            samplingDurationMs: circuitDurationMs
        }
    };
}

test('anonymous room operations share the ingress budget across caller-supplied client IDs', async () => {
    for (
        const path of [
            'groups/court/guests/requests/abc',
            'groups/court/guests/preview',
            'temporary-rooms/requests/abc',
            'guest-events/requests/abc',
            'groups/court/session/guest/preview',
            'groups/court/session/guest/requests/abc',
            'groups/court/event/guest/status',
            'groups/court/event/guest/requests/abc',
            'series/season'
        ]
    ) {
        const app = new Hono();
        app.use(
            '/api/state/*',
            createStateApiResilienceMiddleware({
                namespace: crypto.randomUUID(),
                configuration: createStateApiConfiguration({ request: 1, eventList: 1 })
            })
        );
        app.all('/api/state/*', (context) => context.text('admitted'));
        const visit = (name: string) =>
            app.request('/api/state/apps/app/workspaces/' + name + '/' + path, {
                method: path.startsWith('series/') ? 'GET' : 'POST',
                headers: { 'x-client-id': name }
            });
        assert.equal((await visit('market')).status, 200);
        assert.equal((await visit('square')).status, 429, path);
    }
});
