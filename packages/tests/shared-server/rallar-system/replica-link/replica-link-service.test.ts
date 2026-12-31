import { describe, expect, it } from 'vitest';

import { REPLICA_LINK_DEFAULT_TIMING } from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import {
    encodeReplicaLinkFrame,
    REPLICA_LINK_CLOSE,
    REPLICA_LINK_PROTOCOL_VERSION
} from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import { createRtcSignalingMessage } from '../communication/rtc-signaling-fixture.ts';
import {
    A,
    addProcess,
    addressOf,
    advance,
    B,
    C,
    createCluster,
    freeze,
    linkTo,
    peersOf,
    resume,
    startAll,
    startPair,
    STEP_MS,
    type TestProcess
} from './replica-link-test-cluster.ts';

describe('one link per pair of API processes', () => {
    it('is opened once, by the end both ends name, whichever end learns of the other first', async () => {
        for (const order of [[A, B], [B, A]]) {
            const cluster = createCluster();
            const first = addProcess(cluster, order[0]!);
            const second = addProcess(cluster, order[1]!);
            await startAll(cluster);

            expect(linkTo(first, second.streamId)).toEqual({ status: 'up' });
            expect(linkTo(second, first.streamId)).toEqual({ status: 'up' });
            expect(cluster.sockets.dials).toEqual([`${addressOf(A)}>${addressOf(B)}`]);
        }
    });

    it('links three processes with three connections', async () => {
        const cluster = createCluster();
        const processes = [addProcess(cluster, C), addProcess(cluster, A), addProcess(cluster, B)];
        await startAll(cluster);

        for (const process of processes) {
            expect(process.service.getLinkStates().map((link) => link.status)).toEqual(['up', 'up']);
        }
        expect([...cluster.sockets.dials].sort()).toEqual([
            `${addressOf(A)}>${addressOf(B)}`,
            `${addressOf(A)}>${addressOf(C)}`,
            `${addressOf(B)}>${addressOf(C)}`
        ]);
    });

    it('reports a link down before it connects, then each change once', async () => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        const b = addProcess(cluster, B);
        await a.service.start();
        a.service.setPeers(peersOf(cluster, a));

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'not-connected' });

        await startAll(cluster);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs * 2);

        expect(a.changes.map((change) => change.status)).toEqual(['up']);
        expect(b.changes.map((change) => change.status)).toEqual(['up']);
    });

    it('measures the round trip of its heartbeat', async () => {
        const { cluster, a } = await startPair();
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs);

        const state = a.service.getLinkStates()[0]!;
        expect(state.status === 'up' && state.roundTripMs).toBe(0);
    });
});

describe('the round trip a replica link reports', () => {
    /** A dials a raw end that plays B: it admits A, and then answers A's pings only as the test says. */
    async function startUpWithRawPeer() {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const a = addProcess(cluster, A);
        await a.service.start();
        a.service.setPeers([{ streamId: B, address: addressOf(B) }]);
        await cluster.sockets.settle();
        const raw = accepted[0]!;
        raw.socket.send(encodeReplicaLinkFrame({ kind: 'hello', protocolVersion: REPLICA_LINK_PROTOCOL_VERSION, streamId: B, peerStreamId: A }));
        await cluster.sockets.settle();
        const roundTripMs = () => {
            const state = a.service.getLinkStates()[0]!;
            return state.status === 'up' ? state.roundTripMs : 'down';
        };
        const pingsSeen = () => raw.texts.map((text) => JSON.parse(text)).filter((frame) => frame.kind === 'ping');
        return { cluster, a, raw, roundTripMs, pingsSeen };
    }

    it.each([
        ['far in the past', -1e300],
        ['in the future', 1e300],
        ['at the time of no ping', 1]
    ])('is not set by a pong nobody asked for, stamped %s', async (_name, sentAtMs) => {
        const { cluster, raw, roundTripMs } = await startUpWithRawPeer();

        raw.socket.send(encodeReplicaLinkFrame({ kind: 'pong', sentAtMs }));
        await cluster.sockets.settle();

        expect(roundTripMs()).toBeUndefined();
    });

    it('is the time from a ping to its pong, once: the same pong again changes nothing', async () => {
        const { cluster, a, raw, roundTripMs, pingsSeen } = await startUpWithRawPeer();
        await a.timers.advance(REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs);
        await cluster.sockets.settle();
        const ping = pingsSeen().at(-1);
        await a.timers.advance(100);

        raw.socket.send(encodeReplicaLinkFrame({ kind: 'pong', sentAtMs: ping.sentAtMs }));
        await cluster.sockets.settle();
        expect(roundTripMs()).toBe(100);

        await a.timers.advance(50);
        raw.socket.send(encodeReplicaLinkFrame({ kind: 'pong', sentAtMs: ping.sentAtMs }));
        await cluster.sockets.settle();
        expect(roundTripMs()).toBe(100);
    });

    it('is still measured when a pong comes after the next ping left', async () => {
        const { cluster, a, raw, roundTripMs, pingsSeen } = await startUpWithRawPeer();
        await a.timers.advance(REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs * 2);
        await cluster.sockets.settle();
        const answered = pingsSeen().at(-2);

        raw.socket.send(encodeReplicaLinkFrame({ kind: 'pong', sentAtMs: answered.sentAtMs }));
        await cluster.sockets.settle();

        expect(roundTripMs()).toBe(REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs);
    });

    it('is not set by a pong later than the heartbeat timeout, from a peer whose pings alone kept the link up', async () => {
        const { cluster, a, raw, roundTripMs, pingsSeen } = await startUpWithRawPeer();
        for (let elapsedMs = 0; elapsedMs < REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs * 2; elapsedMs += REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs) {
            await a.timers.advance(REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs);
            raw.socket.send(encodeReplicaLinkFrame({ kind: 'ping', sentAtMs: elapsedMs }));
            await cluster.sockets.settle();
        }
        expect(linkTo(a, B)).toEqual({ status: 'up' });

        raw.socket.send(encodeReplicaLinkFrame({ kind: 'pong', sentAtMs: pingsSeen()[0].sentAtMs }));
        await cluster.sockets.settle();

        expect(roundTripMs()).toBeUndefined();
    });
});

describe('the identity a replica link accepts', () => {
    it('stays down on both ends when the accepting end\'s verifier refuses the dialer', async () => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        const b = addProcess(cluster, B);
        b.refused.add(A);
        await startAll(cluster);

        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'identity-refused' });
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'refused-by-peer' });
    });

    it('stays down when the dialing end\'s verifier refuses the end that answered', async () => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        const b = addProcess(cluster, B);
        a.refused.add(B);
        await startAll(cluster);

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'identity-refused' });
        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'refused-by-peer' });
    });

    it('comes up on a later attempt once the verifier accepts the peer', async () => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        const b = addProcess(cluster, B);
        b.refused.add(A);
        await startAll(cluster);
        b.refused.clear();
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.baseMs);

        expect(linkTo(a, B)).toEqual({ status: 'up' });
        expect(linkTo(b, A)).toEqual({ status: 'up' });
    });

    it.each(
        [
            ['names another process as its target', { kind: 'hello', protocolVersion: REPLICA_LINK_PROTOCOL_VERSION, streamId: A, peerStreamId: C }],
            ['comes from a process the accepting end was not told about', {
                kind: 'hello',
                protocolVersion: REPLICA_LINK_PROTOCOL_VERSION,
                streamId: '0',
                peerStreamId: B
            }],
            ['speaks another protocol version', { kind: 'hello', protocolVersion: REPLICA_LINK_PROTOCOL_VERSION + 1, streamId: A, peerStreamId: B }],
            ['is not a hello', { kind: 'ping', sentAtMs: 0 }]
        ] as const
    )('refuses a first frame that %s', async (_name, frame) => {
        const cluster = createCluster();
        const b = addProcess(cluster, B);
        await b.service.start();
        b.service.setPeers([{ streamId: A, address: addressOf(A) }]);

        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        raw.socket.send(encodeReplicaLinkFrame(frame));
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
        expect(raw.texts).toEqual([]);
        expect(linkTo(b, A).status).toBe('down');
    });

    it('refuses a hello from the end that should have accepted', async () => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        await a.service.start();
        a.service.setPeers([{ streamId: B, address: addressOf(B) }]);

        const raw = cluster.sockets.dialRaw(addressOf(A));
        await cluster.sockets.settle();
        raw.socket.send(encodeReplicaLinkFrame({ kind: 'hello', protocolVersion: REPLICA_LINK_PROTOCOL_VERSION, streamId: B, peerStreamId: A }));
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
    });

    it('closes a connection that says nothing within the heartbeat timeout', async () => {
        const cluster = createCluster();
        const b = addProcess(cluster, B);
        await b.service.start();
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();

        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs - STEP_MS);
        expect(raw.closeCode()).toBeUndefined();
        await advance(cluster, STEP_MS);
        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.silent);
    });
});

describe('a replica link whose peer goes silent', () => {
    it.each([
        ['the accepting end', (pair: { a: TestProcess; b: TestProcess; }) => ({ silent: pair.b, watcher: pair.a })],
        ['the dialing end', (pair: { a: TestProcess; b: TestProcess; }) => ({ silent: pair.a, watcher: pair.b })]
    ])('is down at the heartbeat timeout and not before, when %s freezes; it is up again after the thaw', async (_name, pick) => {
        const pair = await startPair();
        const { cluster } = pair;
        const { silent, watcher } = pick(pair);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs * 2);

        freeze(cluster, silent);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs - REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs);
        expect(linkTo(watcher, silent.streamId)).toEqual({ status: 'up' });
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs);
        expect(linkTo(watcher, silent.streamId)).toEqual({ status: 'down', reason: 'heartbeat-timeout' });

        await advance(cluster, 3_000);
        await resume(cluster, silent);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.maxMs);
        expect(linkTo(watcher, silent.streamId)).toEqual({ status: 'up' });
        expect(linkTo(silent, watcher.streamId)).toEqual({ status: 'up' });
    });

    it.each([
        ['the accepting end', (pair: { a: TestProcess; b: TestProcess; }) => ({ still: pair.b, sender: pair.a })],
        ['the dialing end', (pair: { a: TestProcess; b: TestProcess; }) => ({ still: pair.a, sender: pair.b })]
    ])('hands on nothing that waited while %s stood still for the timeout, whether or not its timer ran first', async (_name, pick) => {
        const pair = await startPair();
        const { cluster } = pair;
        const { still, sender } = pick(pair);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs * 2);
        freeze(cluster, still);
        for (const kind of ['signal', 'fast'] as const) {
            sender.service.sendDirectMessage({
                kind,
                recipientSessionIds: ['receiver'],
                scope: { applicationId: 'app', workspaceId: 'workspace' },
                message: createRtcSignalingMessage('waited', { senderId: 'sender' })
            });
        }
        sender.service.sendNotice({ number: 1 });

        // The socket is read before the timers run; the other end has noticed nothing yet and has the connection open.
        still.timers.standStill(REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs);
        cluster.sockets.resume(addressOf(still.streamId));
        await cluster.sockets.settle();

        expect([still.signals, still.fastMessages, still.notices]).toEqual([[], [], []]);
        expect(linkTo(still, sender.streamId)).toEqual({ status: 'down', reason: 'heartbeat-timeout' });
        expect(linkTo(sender, still.streamId)).toEqual({ status: 'down', reason: 'closed-by-peer' });

        cluster.frozen.delete(still);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.maxMs);
        expect(linkTo(still, sender.streamId)).toEqual({ status: 'up' });
        expect([still.signals, still.fastMessages, still.notices]).toEqual([[], [], []]);
    });

    it('hands on what waited while the process stood still for less than the timeout', async () => {
        const { cluster, a, b } = await startPair();
        freeze(cluster, b);
        a.service.sendNotice({ number: 1 });

        b.timers.standStill(REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs - 1);
        cluster.sockets.resume(addressOf(B));
        await cluster.sockets.settle();

        expect(b.notices).toHaveLength(1);
        expect(linkTo(b, A)).toEqual({ status: 'up' });
    });

    it('stays up while heartbeats arrive, however long', async () => {
        const { cluster, a, b } = await startPair();
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs * 5);

        expect(linkTo(a, B)).toEqual({ status: 'up' });
        expect(a.changes).toHaveLength(1);
        expect(b.changes).toHaveLength(1);
    });

    it('holds no more to let go of after a minute up than after a second', async () => {
        const cancelsAtStop = async (upForMs: number): Promise<number> => {
            const cluster = createCluster();
            const a = addProcess(cluster, A);
            addProcess(cluster, B);
            const { schedule } = a.timers;
            let cancels = 0;
            a.timers.schedule = (run, delayMs) => {
                const cancel = schedule(run, delayMs);
                return () => {
                    cancels += 1;
                    cancel();
                };
            };
            await startAll(cluster);
            await advance(cluster, upForMs);
            expect(linkTo(a, B)).toEqual({ status: 'up' });
            cancels = 0;
            await a.service.stop();
            return cancels;
        };

        expect(await cancelsAtStop(60_000)).toBeLessThanOrEqual(await cancelsAtStop(1_000));
    });
});

describe('a replica link that lost its connection', () => {
    it('reports the peer\'s clean stop, and is up again once the peer listens', async () => {
        const { cluster, a, b } = await startPair();

        await b.service.stop();
        await cluster.sockets.settle();
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'closed-by-peer' });

        const restarted = addProcess(cluster, B);
        await restarted.service.start();
        restarted.service.setPeers([{ streamId: A, address: addressOf(A) }]);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.baseMs);
        expect(linkTo(a, B)).toEqual({ status: 'up' });
    });

    it('starts the wait over after a link that stayed up for the stable time', async () => {
        const { cluster, a, b } = await startPair();
        await b.service.stop();
        await advance(cluster, 3_000);
        const restarted = addProcess(cluster, B);
        await restarted.service.start();
        restarted.service.setPeers([{ streamId: A, address: addressOf(A) }]);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.maxMs + REPLICA_LINK_DEFAULT_TIMING.stableAfterMs);
        expect(linkTo(a, B)).toEqual({ status: 'up' });

        const dialsBefore = cluster.sockets.dials.length;
        await restarted.service.stop();
        await cluster.sockets.settle();
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.baseMs);
        expect(cluster.sockets.dials.length).toBe(dialsBefore + 1);
    });
});

describe('stopping a replica link service', () => {
    it('closes its links as stopped, leaves no timer behind and no longer listens', async () => {
        const { cluster, a, b } = await startPair();

        await a.service.stop();
        await b.service.stop();
        await cluster.sockets.settle();

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'stopped' });
        expect(a.timers.pendingCount()).toBe(0);
        expect(b.timers.pendingCount()).toBe(0);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        expect(raw.closeCode()).toBeDefined();
    });

    it('drops the link to a peer it is no longer told about, and does not dial it again', async () => {
        const { cluster, a, b } = await startPair();

        a.service.setPeers([]);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.maxMs * 2);

        expect(a.service.getLinkStates()).toEqual([]);
        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'closed-by-peer' });
        expect(cluster.sockets.dials).toHaveLength(1);
    });
});
