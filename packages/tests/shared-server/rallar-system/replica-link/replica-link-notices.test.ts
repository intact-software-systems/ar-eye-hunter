import { describe, expect, it } from 'vitest';

import { REPLICA_LINK_DEFAULT_TIMING } from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import { REPLICA_LINK_CLOSE } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import { REPLICA_LINK_MAX_UNANSWERED_BYTES } from '@shared-server/rallar-system/replica-link/replica-link-unanswered-bytes.ts';

import { createRtcSignalingMessage } from '../communication/rtc-signaling-fixture.ts';
import {
    A,
    addProcess,
    addressOf,
    advance,
    B,
    C,
    claim,
    createCluster,
    freeze,
    linkTo,
    startAll,
    startAlone,
    startPair,
    type TestProcess
} from './replica-link-test-cluster.ts';

const NOTHING_SENT = { sent: 0, 'link-down': 0, 'link-full': 0 };

function sendSignal(process: TestProcess, sdp: string, senderId = 'sender') {
    return process.service.sendDirectMessage({
        kind: 'signal',
        recipientSessionIds: ['receiver'],
        scope: { applicationId: 'app', workspaceId: 'workspace' },
        message: createRtcSignalingMessage('offer', { sdp, senderId })
    });
}

describe('a notice over the replica links', () => {
    it('reaches every other process once, in order, and says which process sent it', async () => {
        const cluster = createCluster();
        const [a, b, c] = [addProcess(cluster, A), addProcess(cluster, B), addProcess(cluster, C)];
        await startAll(cluster);

        b.service.sendNotice({ number: 1 });
        b.service.sendNotice({ number: 2 });
        await cluster.sockets.settle();

        const received = [1, 2].map((number) => ({ peerStreamId: B, notice: { number } }));
        expect([a.notices, b.notices, c.notices]).toEqual([received, [], received]);
        // One for each link.
        expect(b.service.getNoticeOutcomes()).toEqual({ ...NOTHING_SENT, sent: 4 });
    });

    it('is dropped and counted while the link is down, and is not kept', async () => {
        const { process: a } = await startAlone(A, B);

        a.service.sendNotice({ number: 1 });

        expect(a.service.getNoticeOutcomes()).toEqual({ ...NOTHING_SENT, 'link-down': 1 });
    });

    it('has room on a link that one client\'s signals fill to their share, and none on a full one', async () => {
        const { cluster, a, b } = await startPair();
        freeze(cluster, b);
        const large = 'x'.repeat(60_000);
        while (sendSignal(a, large).sent === 1) {
            // Up to the share of one sender.
        }
        a.service.sendNotice({ padding: large });
        expect(a.service.getNoticeOutcomes()).toEqual({ ...NOTHING_SENT, sent: 1 });

        for (let bytes = 0; bytes < REPLICA_LINK_MAX_UNANSWERED_BYTES; bytes += large.length) {
            sendSignal(a, large, 'another sender');
        }
        while (sendSignal(a, '', 'another sender').sent === 1) {
            // Up to the bound of the link.
        }
        a.service.sendNotice({ padding: 'x'.repeat(1_000) });
        // The signals that were dropped are not among them.
        expect(a.service.getNoticeOutcomes()).toEqual({ ...NOTHING_SENT, sent: 1, 'link-full': 1 });
    });

    it('gives way, when the next one makes up for it, before a notice that nothing makes up for', async () => {
        const { cluster, a, b } = await startPair();
        freeze(cluster, b);
        const padding = 'x'.repeat(60_000);
        for (let bytes = 0; bytes < REPLICA_LINK_MAX_UNANSWERED_BYTES; bytes += padding.length) {
            a.service.sendReplaceableNotice({ padding }, `source ${bytes % 7}`);
        }
        const { sent, 'link-full': dropped } = a.service.getNoticeOutcomes();
        expect(dropped).toBeGreaterThan(0);

        a.service.sendNotice({ padding });

        expect(a.service.getNoticeOutcomes()).toMatchObject({ sent: sent + 1, 'link-full': dropped });
    });

    it('is a sign of life of its sender', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);
        await cluster.sockets.settle();

        for (let index = 0; index < 6; index += 1) {
            await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs / 2);
            raw.socket.send(JSON.stringify({ kind: 'notice', notice: { number: index } }));
            await cluster.sockets.settle();
        }

        expect(b.notices).toHaveLength(6);
        expect(linkTo(b, A)).toEqual({ status: 'up' });
    });

    it('is refused from an end that is not admitted', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        raw.socket.send(JSON.stringify({ kind: 'notice', notice: { number: 1 } }));
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
        expect(b.notices).toEqual([]);
    });
});
