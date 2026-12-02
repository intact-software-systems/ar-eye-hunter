import { computeSha256CanonicalJson } from '@shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts';
import { encodeLiveWsNotice, type LiveWsNotice } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import { newALBroadcastMessage, newALRoute } from '@shared/al-contracts/al-contract.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { test } from 'bun:test';
const PRODUCER_ID = 'snapshot-publisher';
import assert from 'node:assert/strict';
import { createPostgresLiveWsNoticeTransport } from '../../src/db/create-postgres-live-ws-notice-transport.ts';
import { fragmentPostgresNativeFrame, type PostgresNativeFramePartKind } from '../../src/db/postgres-native-frame-fragments.ts';

test('oversized native frame crosses bounded PostgreSQL notifications and emits only a complete, hash-checked notice', async () => {
    const groupRef = { applicationId: 'game-a', workspaceId: 'region-a', groupId: 'room' };
    const topic = AppTopics.serverRoomSnapshot;
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: PRODUCER_ID,
        route: newALRoute(topic, 'room', 'game'),
        scope: 'room',
        typeId: topic,
        resource: { data: 'é'.repeat(8000) },
        options: { groupRef, ttlMs: 5000 }
    });
    const encoded = encodeLiveWsNotice({
        channel: 'test',
        publisherId: 'serverA',
        expiresAtMs: message.constraints!.expiresAtMs!,
        message,
        scope: { applicationId: groupRef.applicationId, workspaceId: groupRef.workspaceId },
        audience: { mode: 'generation-room', groupRef, recipientSessionIds: ['alice'], generations: { alice: 'g-a' } }
    });
    assert.equal(encoded.kind, 'fragmented');
    if (encoded.kind !== 'fragmented') {
        throw Error('Expected a private fragmented notice');
    }
    const payloads: string[] = [];
    let receive: (text: string) => void | Promise<void> = () => {};
    const transport = createPostgresLiveWsNoticeTransport({
        notify: async (_channel, fragment) => {
            const text = JSON.stringify(fragment);
            assert.ok(new TextEncoder().encode(text).length < 8000, 'PostgreSQL NOTIFY payload must fit its real limit');
            payloads.push(text);
        },
        listen: async (_channel, onMessage) => {
            receive = onMessage;
        }
    }, Date.now);
    const received: LiveWsNotice[] = [];
    let repairs = 0;
    await transport.subscribe('test', (value) => {
        received.push(value);
    }, () => {
        repairs++;
    });
    await transport.publish(encoded.notice);
    assert.ok(payloads.length >= 3);
    assert.ok(payloads.every((text) => JSON.parse(text).kind === 'server-room-fragment'));
    await receive(payloads[1]);
    await receive(payloads[1]);
    assert.equal(received.length, 0);
    for (const text of payloads.toReversed()) {
        await receive(text);
    }
    assert.deepEqual(received, [encoded.notice]);
    for (const text of payloads) {
        await receive(text);
    }
    assert.equal(received.length, 1, 'late parts and a complete replay are suppressed');
    const corrupted = payloads.map((text) => JSON.stringify({ ...JSON.parse(text), hash: computeSha256CanonicalJson('corrupt') }));
    const part = JSON.parse(corrupted[1]);
    part.data = part.data.replace(/^./u, part.data.startsWith('A') ? 'B' : 'A');
    corrupted[1] = JSON.stringify(part);
    for (const text of corrupted) {
        await receive(text);
    }
    assert.equal(received.length, 1);
    await transport.stop();
    const repairsBeforeLateDelivery = repairs;
    for (const text of payloads) {
        await receive(text);
    }
    assert.deepEqual(received, [encoded.notice]);
    assert.equal(repairs, repairsBeforeLateDelivery);
});

function encodeSnapshotNotice(noticeLifetimeMs: number): LiveWsNotice {
    const groupRef = { applicationId: 'game-a', workspaceId: 'region-a', groupId: 'room' };
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: PRODUCER_ID,
        route: newALRoute(AppTopics.serverRoomSnapshot, 'room', 'game'),
        scope: 'room',
        typeId: AppTopics.serverRoomSnapshot,
        resource: { data: 's'.repeat(9_000) },
        options: { groupRef, ttlMs: noticeLifetimeMs + 1000 }
    });
    const encoded = encodeLiveWsNotice({
        channel: 'test',
        publisherId: 'serverA',
        expiresAtMs: Date.now() + noticeLifetimeMs,
        message,
        scope: { applicationId: groupRef.applicationId, workspaceId: groupRef.workspaceId },
        audience: { mode: 'generation-room', groupRef, recipientSessionIds: ['alice'], generations: { alice: 'g-a' } }
    });
    if (encoded.kind !== 'fragmented') {
        throw Error('Expected a fragmented snapshot notice');
    }
    return encoded.notice;
}

/** A server's own unicast of 9,000 bytes: no inbound reference, so its inline notice is split by the transport. */
function encodePeerNotice(noticeLifetimeMs: number, variant = ''): LiveWsNotice {
    const base = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: PRODUCER_ID,
        route: newALRoute('app.reply', 'reply', 'game'),
        scope: 'all',
        typeId: 'app.reply.v1',
        resource: { data: 'x'.repeat(9_000) + variant },
        options: { ttlMs: noticeLifetimeMs + 1000 }
    });
    const encoded = encodeLiveWsNotice({
        channel: 'test',
        publisherId: 'serverA',
        expiresAtMs: Date.now() + noticeLifetimeMs,
        message: { ...base, targets: { mode: 'unicast', toPeerId: 'alice' } },
        scope: { applicationId: 'game-a', workspaceId: 'region-a' },
        audience: { mode: 'peer', recipientSessionIds: ['alice'] }
    });
    if (encoded.kind !== 'fragmented') {
        throw Error('Expected a fragmented peer notice');
    }
    return encoded.notice;
}

/** One transport whose NOTIFY payloads are kept for the test to hand back to its own listener. */
async function createLoopbackTransport() {
    const payloads: string[] = [];
    let receive: (text: string) => void | Promise<void> = () => {};
    const transport = createPostgresLiveWsNoticeTransport({
        notify: async (_channel, fragment) => {
            payloads.push(JSON.stringify(fragment));
        },
        listen: async (_channel, onMessage) => {
            receive = onMessage;
        }
    }, Date.now);
    const received: LiveWsNotice[] = [];
    const gaps = { count: 0 };
    await transport.subscribe('test', (value) => {
        received.push(value);
    }, () => {
        gaps.count++;
    });
    const publish = async (notice: LiveWsNotice) => {
        const first = payloads.length;
        await transport.publish(notice);
        return payloads.slice(first);
    };
    return { publish, receive: (text: string) => receive(text), received, gaps, transport };
}

test('a non-snapshot inline notice crosses as parts of its own kind and is emitted once, a duplicate part ignored', async () => {
    const loopback = await createLoopbackTransport();
    const notice = encodePeerNotice(5000);
    const payloads = await loopback.publish(notice);
    assert.equal(payloads.length, 2);
    assert.ok(payloads.every((text) => JSON.parse(text).kind === 'live-notice-fragment'));
    await loopback.receive(payloads[0]);
    await loopback.receive(payloads[0]);
    assert.deepEqual(loopback.received, []);
    await loopback.receive(payloads[1]);
    await loopback.receive(payloads[1]);
    assert.deepEqual(loopback.received, [notice]);
    assert.equal(loopback.gaps.count, 0);
    await loopback.transport.stop();
});

test('a non-snapshot inline notice whose part is tampered is not emitted and reports no gap', async () => {
    const loopback = await createLoopbackTransport();
    const payloads = await loopback.publish(encodePeerNotice(5000));
    const part = JSON.parse(payloads[1]);
    part.data = part.data.replace(/^./u, part.data.startsWith('A') ? 'B' : 'A');
    await loopback.receive(payloads[0]);
    await loopback.receive(JSON.stringify(part));
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(loopback.received, []);
    assert.equal(loopback.gaps.count, 0);
    await loopback.transport.stop();
});

test('a non-snapshot inline notice whose part is lost is not emitted and reports no gap when its transfer stalls', async () => {
    const loopback = await createLoopbackTransport();
    const payloads = await loopback.publish(encodePeerNotice(200));
    await loopback.receive(payloads[0]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.deepEqual(loopback.received, []);
    assert.equal(loopback.gaps.count, 0);
    await loopback.transport.stop();
});

test('each part kind restores only its own notice: a snapshot under the other kind is dropped silently, a unicast under the snapshot kind reports a gap', async () => {
    const loopback = await createLoopbackTransport();
    const snapshotText = JSON.stringify(encodeSnapshotNotice(5000));
    const unicastText = JSON.stringify(encodePeerNotice(5000));
    const asKind = (kind: PostgresNativeFramePartKind, text: string) =>
        fragmentPostgresNativeFrame(text, JSON.parse(text).expiresAtMs, kind).map((part) => JSON.stringify(part));
    for (const part of asKind('live-notice-fragment', snapshotText)) {
        await loopback.receive(part);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(loopback.received, []);
    assert.equal(loopback.gaps.count, 0);
    for (const part of asKind('server-room-fragment', unicastText)) {
        await loopback.receive(part);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(loopback.received, []);
    assert.equal(loopback.gaps.count, 1);
    await loopback.transport.stop();
});

test('stalled non-snapshot transfers at their stream bound neither refuse nor report a gap for a snapshot transfer', async () => {
    const loopback = await createLoopbackTransport();
    for (let index = 0; index <= AL_PUBLICATION_STAGE_LIMITS.maxStreams; index++) {
        const payloads = await loopback.publish(encodePeerNotice(5000, String(index)));
        await loopback.receive(payloads[0]);
    }
    const snapshot = encodeSnapshotNotice(5000);
    for (const text of await loopback.publish(snapshot)) {
        await loopback.receive(text);
    }
    assert.deepEqual(loopback.received, [snapshot]);
    assert.equal(loopback.gaps.count, 0);
    await loopback.transport.stop();
});
