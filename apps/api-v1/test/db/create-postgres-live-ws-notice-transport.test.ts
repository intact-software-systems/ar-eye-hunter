import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { encodeLiveWsNotice, type LiveWsNotice } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import { newALBroadcastMessage, newALRoute } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';

import { createPostgresLiveWsNoticeTransport } from '../../src/db/create-postgres-live-ws-notice-transport.ts';

const SCOPE = { applicationId: 'game-a', workspaceId: 'region-a' };

/** A server's own unicast of 9,000 bytes: it has no inbound reference, so it crosses as parts. */
function encodeServerUnicast(noticeLifetimeMs: number): LiveWsNotice {
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server-a',
        route: newALRoute('app.reply', 'reply', 'game'),
        scope: 'all',
        typeId: 'app.reply.v1',
        resource: { data: 'x'.repeat(9_000) },
        options: { ttlMs: noticeLifetimeMs + 1000 }
    });
    const encoded = encodeLiveWsNotice({
        channel: 'ws',
        publisherId: 'server-a',
        expiresAtMs: Date.now() + noticeLifetimeMs,
        message: { ...message, targets: { mode: 'unicast', toPeerId: 'alice' } },
        scope: SCOPE,
        audience: { mode: 'peer', recipientSessionIds: ['alice'] }
    });
    assert.equal(encoded.kind, 'fragmented');
    return encoded.kind === 'fragmented' ? encoded.notice : assert.fail('Expected a fragmented unicast');
}

function encodeRoomSnapshot(noticeLifetimeMs: number): LiveWsNotice {
    const groupRef = { ...SCOPE, groupId: 'room' };
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server-a',
        route: newALRoute(AppTopics.serverRoomSnapshot, 'room', 'game'),
        scope: 'room',
        typeId: AppTopics.serverRoomSnapshot,
        resource: { data: 's'.repeat(9_000) },
        options: { groupRef, ttlMs: noticeLifetimeMs + 1000 }
    });
    const encoded = encodeLiveWsNotice({
        channel: 'ws',
        publisherId: 'server-a',
        expiresAtMs: Date.now() + noticeLifetimeMs,
        message,
        scope: SCOPE,
        audience: { mode: 'generation-room', groupRef, recipientSessionIds: ['alice'], generations: { alice: 'g-a' } }
    });
    assert.equal(encoded.kind, 'fragmented');
    return encoded.kind === 'fragmented' ? encoded.notice : assert.fail('Expected a fragmented snapshot');
}

/** Two processes on one bus: each NOTIFY of the publisher reaches the subscriber's LISTEN unless it is withheld. */
async function createTwoProcessBus(withheldPartIndex: number | undefined) {
    let listener: (payload: string) => void | Promise<void> = () => {};
    let sent = 0;
    const publisher = createPostgresLiveWsNoticeTransport({
        notify: async (_channel, message) => {
            if (sent++ !== withheldPartIndex) {
                await listener(JSON.stringify(message));
            }
        },
        listen: async () => {}
    }, Date.now);
    const subscriber = createPostgresLiveWsNoticeTransport({
        notify: async () => {},
        listen: async (_channel, onMessage) => {
            listener = onMessage;
        }
    }, Date.now);
    const received: LiveWsNotice[] = [];
    const repairs = { count: 0 };
    await subscriber.subscribe('ws', (notice) => {
        received.push(notice);
    }, () => {
        repairs.count++;
    });
    const stop = async () => {
        await publisher.stop();
        await subscriber.stop();
    };
    return { publisher, received, repairs, stop };
}

test('a fragmented server unicast published on one process reaches the other process\'s subscriber once', async () => {
    const bus = await createTwoProcessBus(undefined);
    const notice = encodeServerUnicast(5000);
    await bus.publisher.publish(notice);
    assert.deepEqual(bus.received, [notice]);
    assert.equal(bus.repairs.count, 0);
    await bus.stop();
});

test('a fragmented server unicast with one part withheld delivers nothing and runs no gap repair when it stalls', async () => {
    const bus = await createTwoProcessBus(1);
    await bus.publisher.publish(encodeServerUnicast(200));
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.deepEqual(bus.received, []);
    assert.equal(bus.repairs.count, 0);
    await bus.stop();
});

test('a fragmented room snapshot with one part withheld delivers nothing and runs the gap repair when it stalls', async () => {
    const bus = await createTwoProcessBus(1);
    await bus.publisher.publish(encodeRoomSnapshot(200));
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.deepEqual(bus.received, []);
    assert.equal(bus.repairs.count, 1);
    await bus.stop();
});
