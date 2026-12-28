import { describe, expect, it } from 'vitest';

import { REPLICA_LINK_DEFAULT_TIMING } from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import { REPLICA_LINK_CLOSE } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import {
    A,
    addProcess,
    addressOf,
    advance,
    B,
    C,
    createCluster,
    hello,
    linkTo,
    recordDialTimes,
    startAlone,
    startAloneIn,
    startPair
} from './replica-link-test-cluster.ts';

describe('the wait before a replica link dials again', () => {
    it.each([
        [1, [0, 100, 300, 700, 1_200, 1_700, 2_200, 2_700]],
        [0.5, [0, 100, 250, 550, 950, 1_350, 1_750, 2_150, 2_550, 2_950]],
        [0, [0, 50, 150, 350, 600, 850, 1_100, 1_350, 1_600, 1_850, 2_100, 2_350, 2_600, 2_850]]
    ])('is between half the backoff and all of it, and at most 500 ms, for a link that was never up: with a random draw of %d', async (random, expected) => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        a.random = random;
        await a.service.start();
        a.service.setPeers([{ streamId: B, address: addressOf(B) }]);

        expect(await recordDialTimes(cluster, a, 3_000)).toEqual(expected);
    });

    it('brings a link up within 500 ms of the peer learning of this process, however long it was refused before', async () => {
        const cluster = createCluster();
        const b = addProcess(cluster, B);
        await b.service.start();
        const { process: a } = await startAloneIn(cluster, A, B);
        await advance(cluster, 750);
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'refused-by-peer' });

        b.service.setPeers([{ streamId: A, address: addressOf(A) }]);
        await advance(cluster, 500);

        expect(linkTo(a, B)).toEqual({ status: 'up' });
        expect(linkTo(b, A)).toEqual({ status: 'up' });
    });

    it('grows to 2 s for a link that was up once and whose peer is gone', async () => {
        const { cluster, a, b } = await startPair();
        expect(linkTo(a, B)).toEqual({ status: 'up' });
        await b.service.stop();

        // The first time is that of the dial that brought the link up.
        expect(await recordDialTimes(cluster, a, 9_000)).toEqual([0, 100, 300, 700, 1_500, 3_100, 5_100, 7_100]);
    });

    it('keeps growing while each link comes up and is lost at once', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const a = addProcess(cluster, A);
        await a.service.start();
        a.service.setPeers([{ streamId: B, address: addressOf(B) }]);
        let answered = 0;

        const dialTimes = await recordDialTimes(cluster, a, 9_000, async () => {
            for (; answered < accepted.length; answered += 1) {
                accepted[answered]!.socket.send(hello(B, A));
                await cluster.sockets.settle();
                accepted[answered]!.socket.close(1000, '');
                await cluster.sockets.settle();
            }
        });

        expect(a.changes.filter((change) => change.status === 'up')).toHaveLength(dialTimes.length);
        expect(dialTimes).toEqual([0, 100, 300, 700, 1_500, 3_100, 5_100, 7_100]);
    });

    it('keeps growing while each link is lost before it has been up for the stable time', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        await startAloneIn(cluster, A, B);
        for (const connection of [0, 1]) {
            accepted[connection]!.socket.send(hello(B, A));
            await cluster.sockets.settle();
            await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.stableAfterMs / 4);
            accepted[connection]!.socket.close(1000, '');
            await cluster.sockets.settle();
            await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.baseMs);
        }

        expect(cluster.sockets.dials).toHaveLength(2);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.baseMs);
        expect(cluster.sockets.dials).toHaveLength(3);
    });

    it('starts over once a link has stayed up for the stable time', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);
        accepted[0]!.socket.send(hello(B, A));
        await cluster.sockets.settle();
        accepted[0]!.socket.close(1000, '');
        await cluster.sockets.settle();
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.baseMs);
        accepted[1]!.socket.send(hello(B, A));
        await cluster.sockets.settle();
        for (let upMs = 0; upMs < REPLICA_LINK_DEFAULT_TIMING.stableAfterMs; upMs += REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs) {
            await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs);
            for (const text of accepted[1]!.texts.splice(0).filter((frame) => frame.includes('"ping"'))) {
                accepted[1]!.socket.send(text.replace('"ping"', '"pong"'));
            }
        }
        expect(linkTo(a, B)).toEqual({ status: 'up' });

        accepted[1]!.socket.close(1000, '');
        await cluster.sockets.settle();
        const dialsBefore = cluster.sockets.dials.length;
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.baseMs);

        expect(cluster.sockets.dials).toHaveLength(dialsBefore + 1);
    });
});

describe('a replica link service that stops', () => {
    it('leaves no timer behind and dials no more while it waits to dial again', async () => {
        const { cluster, process: a } = await startAlone(A, B);
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'connect-failed' });

        await a.service.stop();
        expect(a.timers.pendingCount()).toBe(0);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.maxMs * 2);

        expect(cluster.sockets.dials).toHaveLength(1);
    });

    it('starts no link for peers it is told about afterwards', async () => {
        const { cluster, process: a } = await startAlone(A, B);
        await a.service.stop();

        a.service.setPeers([{ streamId: B, address: addressOf(B) }, { streamId: C, address: addressOf(C) }]);
        await cluster.sockets.settle();

        expect(a.service.getLinkStates().map((link) => link.peerStreamId)).toEqual([B]);
        expect(cluster.sockets.dials).toHaveLength(1);
        expect(a.timers.pendingCount()).toBe(0);
    });
});

describe('the peers a replica link service is told about', () => {
    it('never include itself', async () => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        await a.service.start();

        a.service.setPeers([{ streamId: A, address: addressOf(A) }]);
        await cluster.sockets.settle();

        expect(a.service.getLinkStates()).toEqual([]);
        expect(cluster.sockets.dials).toEqual([]);
    });

    it('keep a link down as a failed connect when the address cannot be dialed, and go on trying', async () => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        await a.service.start();

        expect(() => a.service.setPeers([{ streamId: B, address: 'not an address' }])).not.toThrow();
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'connect-failed' });
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.maxMs * 2);
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'connect-failed' });

        await a.service.stop();
        expect(a.timers.pendingCount()).toBe(0);
    });

    it('dial the new address when a known peer is named with another one', async () => {
        const { cluster, process: a } = await startAlone(A, B);

        a.service.setPeers([{ streamId: B, address: addressOf(C) }]);
        await cluster.sockets.settle();

        expect(cluster.sockets.dials).toEqual([`${addressOf(A)}>${addressOf(B)}`, `${addressOf(A)}>${addressOf(C)}`]);
        expect(a.service.getLinkStates()).toHaveLength(1);
    });
});

describe('what a replica link reports of itself', () => {
    it('dates each state on the clock of its timers', async () => {
        const cluster = createCluster();
        const { process: a } = await startAloneIn(cluster, A, B);
        const b = addProcess(cluster, B);
        await b.service.start();
        b.service.setPeers([{ streamId: A, address: addressOf(A) }]);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.baseMs);
        expect(a.service.getLinkStates()[0]).toMatchObject({ status: 'up', sinceMs: 100 });

        await advance(cluster, 150);
        await b.service.stop();
        await cluster.sockets.settle();

        expect(a.service.getLinkStates()[0]).toMatchObject({ status: 'down', reason: 'closed-by-peer', sinceMs: 250 });
    });

    it('measures the round trip of a heartbeat that took time', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);
        accepted[0]!.socket.send(hello(B, A));
        await cluster.sockets.settle();
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs);
        const ping = accepted[0]!.texts.findLast((text) => text.includes('"ping"'));

        await a.timers.advance(50);
        accepted[0]!.socket.send(ping!.replace('"ping"', '"pong"'));
        await cluster.sockets.settle();

        expect(a.service.getLinkStates()[0]).toMatchObject({ status: 'up', roundTripMs: 50 });
    });

    it('closes a link it stops with the stopped code', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);
        accepted[0]!.socket.send(hello(B, A));
        await cluster.sockets.settle();

        await a.service.stop();
        await cluster.sockets.settle();

        expect(accepted[0]!.closeCode()).toBe(REPLICA_LINK_CLOSE.stopped);
    });
});

describe('the reasons a replica link gives its peer for closing', () => {
    it('reads the peer\'s refusal as refused, and any other close as closed', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);
        accepted[0]!.socket.close(REPLICA_LINK_CLOSE.refused, '');
        await cluster.sockets.settle();
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'refused-by-peer' });

        const { a: first, b, cluster: pair } = await startPair();
        await b.service.stop();
        await pair.sockets.settle();
        expect(linkTo(first, B)).toEqual({ status: 'down', reason: 'closed-by-peer' });
    });
});
