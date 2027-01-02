import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { readNearbyNetwork, readNearbyNetworks, type NearbyNetworkPolicy } from '../../src/nearby/read-nearby-network.ts';

const scope = { applicationId: 'table', workspaceId: 'default' };
const secret = 'network-observation-test'.repeat(2);
const direct: NearbyNetworkPolicy = { mode: 'direct', secret };
const proxy: NearbyNetworkPolicy = { mode: 'trusted-proxy', secret, trustedProxyAddresses: ['192.0.2.1'] };
const request = { scope, peerAddress: '192.0.2.12', headers: new Headers(), policy: direct, nowEpochMs: 40_000 };
const forwarded = {
    ...request,
    peerAddress: '::ffff:192.0.2.1',
    policy: proxy,
    headers: new Headers({ 'X-Forwarded-For': request.peerAddress })
};

test('trusted ingress matches direct, mapped and expanded IPv6 clients by exact address', async () => {
    const network = await readNearbyNetwork(request);
    assert.ok(network && !network.includes(request.peerAddress));
    assert.equal(await readNearbyNetwork(forwarded), network);
    assert.equal(await readNearbyNetwork({ ...request, peerAddress: '0:0:0:0:0:FFFF:C000:020c' }), network);
    const ipv6 = await readNearbyNetwork({ ...request, peerAddress: '2001:db8::1' });
    assert.ok(ipv6);
    assert.equal(await readNearbyNetwork({ ...request, peerAddress: '2001:0DB8:0:0:0:0:0:1' }), ipv6);
    assert.notEqual(await readNearbyNetwork({ ...request, peerAddress: '2001:db8::2' }), ipv6);
});

test('network lookup is scoped, keyed and rotates on the UTC hour', async () => {
    const network = await readNearbyNetwork(request);
    assert.ok(network);
    assert.equal(await readNearbyNetwork({ ...request, nowEpochMs: 3_599_999 }), network);
    for (
        const variant of [
            { nowEpochMs: 3_600_000 },
            { scope: { ...scope, workspaceId: 'other' } },
            { scope: { ...scope, applicationId: 'other' } },
            { policy: { ...direct, secret: secret + 'x' } }
        ]
    ) {
        const other = await readNearbyNetwork({ ...request, ...variant });
        assert.ok(other && other !== network);
    }
});

test('disabled policy, missing peer and forwarded direct connections have no trusted observation', async () => {
    assert.equal(await readNearbyNetwork({ ...request, policy: undefined }), undefined);
    assert.equal(await readNearbyNetwork({ ...request, peerAddress: undefined }), undefined);
    assert.equal(await readNearbyNetwork({ ...request, policy: { ...direct, secret: '' } }), undefined);
    for (const name of ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'forwarded']) {
        const headers = new Headers({ [name]: '192.0.2.9' });
        assert.equal(await readNearbyNetwork({ ...request, headers }), undefined);
    }
});

test('only the configured immediate peer with one replacement address may assert a visitor', async () => {
    assert.equal(await readNearbyNetwork({ ...forwarded, peerAddress: '192.0.2.2' }), undefined);
    assert.equal(await readNearbyNetwork({ ...forwarded, headers: new Headers() }), undefined);
    for (const address of ['192.0.2.12, 192.0.2.2', '127.1', 'unknown', '0.0.0.0', '::', 'fe80::1%eth0', '192.0.2.12:80']) {
        const headers = new Headers({ 'x-forwarded-for': address });
        assert.equal(await readNearbyNetwork({ ...forwarded, headers }), undefined);
    }
});

test('a request relayed by a Worker has no network, because unrelated visitors share its address', async () => {
    const workerAddress = '192.0.2.30';
    const headers = new Headers({ 'x-forwarded-for': workerAddress });
    const proxied = { ...forwarded, headers };
    const connected = { ...request, peerAddress: workerAddress };
    assert.ok(await readNearbyNetwork(proxied));
    assert.ok(await readNearbyNetwork(connected));
    for (const visitor of ['198.51.100.7', '203.0.113.8']) {
        const relay = { 'cf-worker': 'game.example', 'cf-connecting-ip': visitor };
        const relayed = { ...proxied, headers: new Headers({ ...relay, 'x-forwarded-for': workerAddress }) };
        assert.equal(await readNearbyNetwork(relayed), undefined);
        assert.equal(await readNearbyNetworks(relayed), undefined);
    }
    assert.equal(await readNearbyNetwork({ ...connected, headers: new Headers({ 'cf-worker': 'game.example' }) }), undefined);
});

test('the previous key stays available for one lease lifetime after a rotation', async () => {
    const before = await readNearbyNetwork({ ...request, nowEpochMs: 3_599_999 });
    const after = await readNearbyNetwork({ ...request, nowEpochMs: 3_600_000 });
    const readAt = (nowEpochMs: number) => readNearbyNetworks({ ...request, nowEpochMs });
    assert.deepEqual(await readAt(0), { current: before, previous: before });
    assert.deepEqual(await readAt(3_599_999), { current: before, previous: before });
    assert.deepEqual(await readAt(3_600_000), { current: after, previous: before });
    assert.deepEqual(await readAt(3_659_999), { current: after, previous: before });
    assert.deepEqual(await readAt(3_660_000), { current: after, previous: after });
    assert.equal(await readNearbyNetworks({ ...request, policy: undefined }), undefined);
});
