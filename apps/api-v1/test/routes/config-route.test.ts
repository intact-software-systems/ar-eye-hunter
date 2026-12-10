import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { toApiV1PublicConfiguration } from '../../src/configuration/to-api-v1-public-configuration.ts';

import { NO_DECLARATIONS } from '../../../../packages/tests/shared/api/ws-topic-policy/ws-topic-policy-messages.ts';
import { createConfigRouteTestApp, createConfigRouteTestDependencies } from './config-route-test-runtime.ts';

test('/api/time observes the server clock for each uncached response', async () => {
    let now = 1_800_000_000_000;
    const app = createConfigRouteTestApp({ now: () => now });
    const first = await app.request('/api/time');
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await first.json(), {
        serverPeerId: 'default-qbox-server',
        serverNowEpochMs: 1_800_000_000_000,
        build: null
    });

    now += 125;
    const second = await app.request('/api/time');
    assert.equal(second.status, 200);
    assert.equal(second.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await second.json(), {
        serverPeerId: 'default-qbox-server',
        serverNowEpochMs: 1_800_000_000_125,
        build: null
    });
});

test('/api/time states the build the process was started from, and /api/config does not', async () => {
    const build = { id: 'b1d5e0c4a7f2963e8d0b1c2a3f4e5d6c7b8a9f01', committedAtEpochMs: 1_799_999_000_000 };
    const app = createConfigRouteTestApp({ build });

    assert.deepEqual(await (await app.request('/api/time')).json(), {
        serverPeerId: 'default-qbox-server',
        serverNowEpochMs: 2_000,
        build
    });
    assert.equal(Object.hasOwn(await (await app.request('/api/config')).json(), 'build'), false);
});

test('/api/config serves the configured replaced-layout overlap', async () => {
    const app = createConfigRouteTestApp({
        publicConfiguration: {
            ...toApiV1PublicConfiguration({
                apiBaseUrl: 'https://api.example.test',
                wsBaseUrl: 'wss://api.example.test',
                rtcReplacedLayoutOverlapMs: 7_000,
                build: null
            }),
            serverPeerId: 'default-qbox-server'
        }
    });

    const response = await app.request('/api/config');

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        apiBaseUrl: 'https://api.example.test',
        wsBaseUrl: 'wss://api.example.test',
        endpoints: { createWs: '/api/ws/:id' },
        rtcReplacedLayoutOverlapMs: 7_000,
        serverPeerId: 'default-qbox-server',
        wsTopicPolicy: NO_DECLARATIONS
    });
});

test('/api/config reads the WS topic policy when it answers each request', async () => {
    let wsTopicPolicy: RallarServerWsTopicPolicy = NO_DECLARATIONS;
    const app = createConfigRouteTestApp({ getWsTopicPolicy: () => wsTopicPolicy });
    assert.deepEqual((await (await app.request('/api/config')).json()).wsTopicPolicy, NO_DECLARATIONS);
    assert.equal((await (await app.request('/api/config')).json()).wsTopicPolicy.maxPayloadBytes, 65_536);

    wsTopicPolicy = {
        ...NO_DECLARATIONS,
        topics: [{ topicId: 'app.late', participation: 'members', fanout: 'outbox' }]
    };

    assert.deepEqual((await (await app.request('/api/config')).json()).wsTopicPolicy, wsTopicPolicy);
});

test('clock reads identify the configured node while messaging keeps its shared peer', async () => {
    const { publicConfiguration } = createConfigRouteTestDependencies();
    const app = createConfigRouteTestApp({ publicConfiguration: { ...publicConfiguration, clockPeerId: 'node-a' } });

    assert.deepEqual(await (await app.request('/api/config')).json(), {
        ...publicConfiguration,
        clockPeerId: 'node-a',
        wsTopicPolicy: NO_DECLARATIONS
    });
    assert.deepEqual(await (await app.request('/api/time')).json(), {
        serverPeerId: 'node-a',
        serverNowEpochMs: 2_000,
        build: null
    });
});
