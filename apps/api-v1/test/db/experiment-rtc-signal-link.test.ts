import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';

import { encodeLiveWsNotice } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import { newALBroadcastMessage, newALRoute } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';

import type { ApiV1DatabaseNotificationPort } from '../../src/db/api-v1-database-lifecycle.ts';
import {
    startExperimentRtcSignalLink,
    type ExperimentRtcSignalLink
} from '../../src/db/experiment-rtc-signal-link.ts';

const SCOPE = { applicationId: 'game-a', workspaceId: 'region-a' };
const started: ExperimentRtcSignalLink[] = [];

afterEach(async () => {
    await Promise.all(started.splice(0).map((link) => link.stop()));
});

function encodeNotice(topicId: string): object {
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'alice',
        route: newALRoute(topicId, 'signal', 'game'),
        scope: 'all',
        typeId: topicId,
        resource: { sdp: 'offer' },
        options: { ttlMs: 30_000 }
    });
    const encoded = encodeLiveWsNotice({
        channel: 'ws-live-notice',
        publisherId: 'server-a',
        expiresAtMs: Date.now() + 20_000,
        message: { ...message, targets: { mode: 'unicast', toPeerId: 'bob' } },
        scope: SCOPE,
        audience: { mode: 'peer', recipientSessionIds: ['bob'] }
    });
    return encoded.kind === 'inline' ? encoded.notice : assert.fail('Expected an inline notice');
}

function createRecordingNotification() {
    const notified: string[] = [];
    const listened: string[] = [];
    const notification: ApiV1DatabaseNotificationPort = {
        notify: (channel) => {
            notified.push(channel);
            return Promise.resolve();
        },
        listen: (channel) => {
            listened.push(channel);
            return Promise.resolve();
        }
    };
    return { notification, notified, listened };
}

async function startPair() {
    const base = 41_000 + Math.floor(Math.random() * 2_000) * 2;
    const ports = [base, base + 1];
    const a = createRecordingNotification();
    const b = createRecordingNotification();
    const linkA = startExperimentRtcSignalLink({ notification: a.notification, listenPort: ports[0], peerPorts: ports });
    const linkB = startExperimentRtcSignalLink({ notification: b.notification, listenPort: ports[1], peerPorts: ports });
    started.push(linkA, linkB);
    await Promise.all([linkA.connected, linkB.connected]);
    return { a, b, linkA, linkB };
}

test('an RTC signaling notice crosses the link and costs no database notify', async () => {
    const { a, b, linkA, linkB } = await startPair();
    const received = Promise.withResolvers<string>();
    await linkB.notification.listen('ws-live-notice', (payload) => received.resolve(payload));
    const notice = encodeNotice(AppTopics.rtcSignaling);

    await linkA.notification.notify('ws-live-notice', notice);

    assert.deepEqual(JSON.parse(await received.promise), JSON.parse(JSON.stringify(notice)));
    assert.deepEqual(a.notified, []);
    assert.deepEqual(b.listened, ['ws-live-notice']);
});

test('any other notice still goes to the database notify', async () => {
    const { a, linkA } = await startPair();

    await linkA.notification.notify('ws-live-notice', encodeNotice('app.reply'));

    assert.deepEqual(a.notified, ['ws-live-notice']);
});
