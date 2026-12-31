import { describe, expect, it } from 'vitest';

import { REPLICA_LINK_DEFAULT_TIMING } from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import {
    REPLICA_LINK_CLOSE,
    REPLICA_LINK_MAX_MESSAGE_FRAME_BYTES
} from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import type { ReplicaLinkDirectMessage } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import type { ReplicaLinkSendOutcomes } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import {
    REPLICA_LINK_MAX_UNANSWERED_BYTES,
    REPLICA_LINK_MAX_UNANSWERED_BYTES_FOR_FAST,
    REPLICA_LINK_PING_AFTER_BYTES,
    REPLICA_LINK_SENDER_SHARE
} from '@shared-server/rallar-system/replica-link/replica-link-unanswered-bytes.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';

import { createRtcSignalingMessage } from '../communication/rtc-signaling-fixture.ts';
import {
    A,
    acceptAfter,
    addProcess,
    addressOf,
    advance,
    B,
    C,
    claim,
    createCluster,
    freeze,
    linkTo,
    resume,
    startAll,
    startAlone,
    startPair,
    type TestProcess
} from './replica-link-test-cluster.ts';

const NOTHING_SENT = { sent: 0, 'link-down': 0, 'link-full': 0, 'too-large': 0 };

function signalOf(name: string, sdp = 'v=0', senderId = 'sender'): ReplicaLinkDirectMessage {
    return {
        kind: 'signal',
        recipientSessionIds: ['receiver'],
        scope: { applicationId: 'app', workspaceId: 'workspace' },
        message: createRtcSignalingMessage(name, { sdp, senderId, traceId: name })
    };
}

const receivedNames = (process: TestProcess): string[] => process.signals.map(({ message }) => Object(message['id']).traceId);

describe('a signal over the replica links', () => {
    it('reaches every other process once, in the order it was sent, from either end', async () => {
        const cluster = createCluster();
        const [a, b, c] = [addProcess(cluster, A), addProcess(cluster, B), addProcess(cluster, C)];
        await startAll(cluster);
        // The most one connection may have in flight.
        const ids = Array.from({ length: 400 }, (_, index) => `signal-${index}`);

        const first = signalOf(ids[0]!);
        expect(b.service.sendDirectMessage(first)).toEqual({ ...NOTHING_SENT, sent: 2 });
        for (const id of ids.slice(1)) {
            expect(b.service.sendDirectMessage(signalOf(id))).toEqual({ ...NOTHING_SENT, sent: 2 });
        }
        await cluster.sockets.settle();

        expect(receivedNames(a)).toEqual(ids);
        expect(receivedNames(c)).toEqual(ids);
        expect(b.signals).toEqual([]);
        const { kind: _kind, ...sent } = first;
        expect(a.signals[0]).toEqual({ peerStreamId: B, ...sent });
    });

    it('is dropped, and counted for each link, while a link is down', async () => {
        const { process: a } = await startAlone(A, B);

        expect(a.service.sendDirectMessage(signalOf('early'))).toEqual({ ...NOTHING_SENT, 'link-down': 1 });
    });

    it('is sent nowhere by a process without peers', () => {
        expect(addProcess(createCluster(), A).service.sendDirectMessage(signalOf('alone'))).toEqual(NOTHING_SENT);
    });

    it('may be as large as the largest message a client may send, and no larger', async () => {
        const { cluster, a, b } = await startPair();
        const emptyBytes = JSON.stringify(signalOf('large', '').message).length;
        const largest = signalOf('large', 'x'.repeat(AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes - emptyBytes));

        expect(a.service.sendDirectMessage(largest)).toMatchObject({ sent: 1 });
        expect(a.service.sendDirectMessage(signalOf('two bytes a character', 'é'.repeat(REPLICA_LINK_MAX_MESSAGE_FRAME_BYTES / 2)))).toEqual({
            ...NOTHING_SENT,
            'too-large': 1
        });
        await cluster.sockets.settle();

        expect(receivedNames(b)).toEqual(['large']);
        expect(linkTo(a, B)).toEqual({ status: 'up' });
    });
});

describe('the first moments of a replica link', () => {
    it('sends nothing from the accepting end before the dialing end is up, and keeps the link', async () => {
        const cluster = createCluster();
        const [a, b] = [addProcess(cluster, A), addProcess(cluster, B)];
        a.verify = acceptAfter(a, 200);
        await startAll(cluster);

        const outcomes: string[] = [];
        for (let index = 0; index < 20; index += 1) {
            outcomes.push(b.service.sendDirectMessage(signalOf(`signal-${index}`)).sent === 1 ? 'sent' : 'dropped');
            await advance(cluster, 50);
        }

        expect(outcomes).toEqual([...Array<string>(4).fill('dropped'), ...Array<string>(16).fill('sent')]);
        expect(receivedNames(a)).toEqual(Array.from({ length: 16 }, (_, index) => `signal-${index + 4}`));
        expect(a.changes.map(({ status }) => status)).toEqual(['up']);
        expect(b.changes.map(({ status }) => status)).toEqual(['up']);
    });

    it('is settled at the accepting end only once the dialing end is up as well, for the start that waits for it', async () => {
        const cluster = createCluster();
        const [a, b] = [addProcess(cluster, A), addProcess(cluster, B)];
        a.verify = acceptAfter(a, 200);
        await startAll(cluster);

        expect(linkTo(b, A)).toEqual({ status: 'up' });
        expect(b.service.isSettled()).toBe(false);

        await advance(cluster, 200);
        expect(b.service.isSettled()).toBe(true);
        expect(a.service.isSettled()).toBe(true);
    });

    it('sends from the accepting end once the dialing end is up, with no wait for the next heartbeat', async () => {
        const { cluster, a, b } = await startPair();

        expect(b.service.sendDirectMessage(signalOf('first'))).toMatchObject({ sent: 1 });
        await cluster.sockets.settle();

        expect(receivedNames(a)).toEqual(['first']);
    });

    it('does not take a pong for the sign that the dialing end is up', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);
        await cluster.sockets.settle();

        raw.socket.send(JSON.stringify({ kind: 'pong', sentAtMs: 0 }));
        await cluster.sockets.settle();
        expect(b.service.sendDirectMessage(signalOf('too early'))).toMatchObject({ 'link-down': 1 });
        raw.socket.send(JSON.stringify({ kind: 'ping', sentAtMs: 0 }));
        await cluster.sockets.settle();
        expect(b.service.sendDirectMessage(signalOf('in time'))).toMatchObject({ sent: 1 });
    });

    it('takes a signal for a sign of life: a peer that sends signals and no ping stays up', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);
        await cluster.sockets.settle();

        for (let index = 0; index < 6; index += 1) {
            await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs / 2);
            raw.socket.send(JSON.stringify(signalOf(`signal-${index}`)));
            await cluster.sockets.settle();
        }

        expect(b.signals).toHaveLength(6);
        expect(linkTo(b, A)).toEqual({ status: 'up' });
    });

    it('refuses a signal from an end that is not admitted', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        raw.socket.send(JSON.stringify(signalOf('stranger')));
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
        expect(b.signals).toEqual([]);
    });
});

describe('the bytes a peer has not answered', () => {
    const LARGE = 'x'.repeat(60_000);
    /** From one of three senders in turn, so that none reaches the share of one sender before the link is full. */
    const largeSignalOf = (id: string) => signalOf(id, LARGE, `sender-${Number(id) % 3}`);
    const frameBytes = JSON.stringify(largeSignalOf('0000')).length;
    const roomFor = Math.floor(REPLICA_LINK_MAX_UNANSWERED_BYTES / frameBytes);
    const roomForOneSender = Math.floor(REPLICA_LINK_MAX_UNANSWERED_BYTES * REPLICA_LINK_SENDER_SHARE / frameBytes);

    it('have the bounds that were measured (D1272, D1279)', () => {
        // A healthy link had up to 5 MiB unanswered while 200 members dialed at once, and a frozen peer costs all of it.
        expect(REPLICA_LINK_MAX_UNANSWERED_BYTES).toBe(8 * 1_024 * 1_024);
        // One client's signals leave a quarter, 2 MiB, to everybody else.
        expect(REPLICA_LINK_MAX_UNANSWERED_BYTES * REPLICA_LINK_SENDER_SHARE).toBe(6 * 1_024 * 1_024);
        // The largest signal a client may send is 64 KiB: a ping after each keeps a burst answered for by round trips.
        expect(REPLICA_LINK_PING_AFTER_BYTES).toBe(64 * 1_024);
    });

    it('are bounded while a peer is frozen, delay no other peer, and leave no gap in what the bound let through', async () => {
        const cluster = createCluster();
        const [a, b, c] = [addProcess(cluster, A), addProcess(cluster, B), addProcess(cluster, C)];
        await startAll(cluster);
        freeze(cluster, b);
        const ids = Array.from({ length: roomFor + 5 }, (_, index) => String(index).padStart(4, '0'));

        const outcomes: ReplicaLinkSendOutcomes[] = [];
        for (const id of ids) {
            outcomes.push(a.service.sendDirectMessage(largeSignalOf(id)));
            await cluster.sockets.settle();
        }
        // No heartbeat ran: the frozen peer's link is full, and the other peer has answered for all it was sent.
        expect(outcomes).toEqual([
            ...Array(roomFor).fill({ ...NOTHING_SENT, sent: 2 }),
            ...Array(5).fill({ ...NOTHING_SENT, sent: 1, 'link-full': 1 })
        ]);
        expect(receivedNames(c)).toEqual(ids);

        await resume(cluster, b);
        expect(receivedNames(b)).toEqual(ids.slice(0, roomFor));
    });

    it('are answered for within a round trip, so that a burst of many times the bound fits a healthy link', async () => {
        const { cluster, a, b } = await startPair();
        const ids = Array.from({ length: 5 * roomFor }, (_, index) => String(index).padStart(4, '0'));

        for (const id of ids) {
            expect(a.service.sendDirectMessage(largeSignalOf(id))).toEqual({ ...NOTHING_SENT, sent: 1 });
            await cluster.sockets.settle();
        }

        expect(receivedNames(b)).toEqual(ids);
    });

    it('are answered for before the next burst, also when they are less than a quarter of the bound', async () => {
        const { cluster, a, b } = await startPair();
        for (let index = 0; index < 200; index += 1) {
            a.service.sendDirectMessage(signalOf(`small-${index}`, 'v=0'.repeat(100)));
        }
        await cluster.sockets.settle();
        expect(b.signals).toHaveLength(200);

        const sent = Array.from({ length: 10 }, (_, index) => a.service.sendDirectMessage(signalOf(`large-${index}`, 'x'.repeat(61_000))).sent);

        expect(sent).toEqual(Array(10).fill(1));
    });

    it('of one sender fill no more than its share, so that a burst of one client leaves room for the others', async () => {
        const { cluster, a, b } = await startPair();

        // Nothing settles between the sends: a round trip as long as the burst.
        const burst = Array.from({ length: 2 * roomFor }, () => a.service.sendDirectMessage(signalOf('burst', LARGE, 'busy')).sent);
        const others = Array.from({ length: 40 }, (_, index) => a.service.sendDirectMessage(signalOf(`other-${index}`, 'v=0', 'quiet')).sent);

        expect(burst.reduce((sum, sent) => sum + sent)).toBe(roomForOneSender);
        expect(others).toEqual(Array(40).fill(1));

        await cluster.sockets.settle();
        expect(a.service.sendDirectMessage(signalOf('after', LARGE, 'busy'))).toMatchObject({ sent: 1 });
        await cluster.sockets.settle();
        expect(b.signals.length).toBe(roomForOneSender + 41);
    });

    it('leave a fast message half of the bound, and a signal the rest', async () => {
        const { cluster, a, b } = await startPair();
        freeze(cluster, b);
        const roomForFast = Math.floor(REPLICA_LINK_MAX_UNANSWERED_BYTES_FOR_FAST / (frameBytes - 'signal'.length + 'fast'.length));

        const fast = Array.from(
            { length: roomFor },
            (_, index) => a.service.sendDirectMessage({ ...largeSignalOf(String(index).padStart(4, '0')), kind: 'fast' }).sent
        );
        const signal = a.service.sendDirectMessage(largeSignalOf('0000'));

        expect(fast.reduce((sum, sent) => sum + sent)).toBe(roomForFast);
        expect(roomForFast).toBeLessThan(roomFor);
        expect(signal).toMatchObject({ sent: 1 });
        await resume(cluster, b);
        expect([b.fastMessages.length, b.signals.length]).toEqual([roomForFast, 1]);
    });

    it('leave the fast messages of the others the same share of their half as the signals of the others have of the whole', async () => {
        const { cluster, a, b } = await startPair();
        freeze(cluster, b);
        const sendFast = (id: string, senderId: string) => a.service.sendDirectMessage({ ...signalOf(id, LARGE, senderId), kind: 'fast' }).sent;

        const ofOne = Array.from({ length: roomFor }, () => sendFast('fast', 'busy')).reduce((sum, sent) => sum + sent);

        const fastBytes = JSON.stringify({ ...signalOf('fast', LARGE, 'busy'), kind: 'fast' }).length;
        expect(ofOne).toBe(Math.floor(REPLICA_LINK_MAX_UNANSWERED_BYTES_FOR_FAST * REPLICA_LINK_SENDER_SHARE / fastBytes));
        expect(Array.from({ length: 10 }, () => sendFast('other', 'quiet'))).toEqual(Array(10).fill(1));
    });

    it('do not outlive the connection', async () => {
        const { cluster, a, b } = await startPair();
        freeze(cluster, b);
        for (let index = 0; index <= roomFor; index += 1) {
            a.service.sendDirectMessage(largeSignalOf(String(index)));
        }
        expect(a.service.sendDirectMessage(largeSignalOf('0000'))).toMatchObject({ 'link-full': 1 });

        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs);
        expect(a.service.sendDirectMessage(signalOf('0000'))).toMatchObject({ 'link-down': 1 });
        await resume(cluster, b);
        await advance(cluster, 3_000);

        expect(linkTo(a, B)).toEqual({ status: 'up' });
        expect(a.service.sendDirectMessage(signalOf('after'))).toMatchObject({ sent: 1 });
    });
});
