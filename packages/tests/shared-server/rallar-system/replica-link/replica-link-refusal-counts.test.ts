import { describe, expect, it } from 'vitest';

import { REPLICA_LINK_MAX_UNADMITTED_CONNECTIONS } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import { A, addressOf, advance, B, C, claim, defer, hello, startAlone, TIMING } from './replica-link-test-cluster.ts';

const NONE = { busy: 0, silent: 0, 'hello-refused': 0, 'unknown-peer': 0, 'proof-refused': 0, 'verifier-refused': 0, 'out-of-turn': 0, 'frame-too-large': 0 };

describe('the inbound connections a replica link service refused', () => {
    it('are none while links come up as they should', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);
        await cluster.sockets.settle();

        expect(b.service.getRefusalCounts()).toEqual(NONE);
    });

    it.each([
        ['hello-refused', hello(A, C)],
        ['hello-refused', hello(A, B, 3)],
        ['hello-refused', 'not a frame'],
        ['hello-refused', hello(C, B)],
        ['unknown-peer', hello('0', B)]
    ])('count as %s a first frame the service does not take: %s', async (cause, frame) => {
        const { cluster, process: b } = await startAlone(B, A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        raw.socket.send(frame);
        await cluster.sockets.settle();

        expect(b.service.getRefusalCounts()).toEqual({ ...NONE, [cause]: 1 });
    });

    it('names the stream id of an unknown peer, and of no other refusal, to whoever reads the peers', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        for (const frame of [hello('0', B), hello(A, C), 'not a frame', hello('00', B)]) {
            const raw = cluster.sockets.dialRaw(addressOf(B));
            await cluster.sockets.settle();
            raw.socket.send(frame);
            await cluster.sockets.settle();
        }

        expect(b.unknownPeers).toEqual(['0', '00']);
    });

    it('count a verifier\'s refusal and its failure', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        b.refused.add(A);
        const refused = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, refused, A, B);
        await cluster.sockets.settle();
        b.verify = () => Promise.reject(new Error('the lease read failed'));
        const failed = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, failed, A, B);
        await cluster.sockets.settle();

        expect(b.service.getRefusalCounts()).toEqual({ ...NONE, 'verifier-refused': 2 });
    });

    it('count a connection that said nothing, one over the bound, and one that spoke out of turn', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const answer = defer<boolean>();
        b.verify = () => answer.promise;
        const outOfTurn = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, outOfTurn, A, B);
        outOfTurn.socket.send(hello(A, B));
        await cluster.sockets.settle();
        Array.from({ length: REPLICA_LINK_MAX_UNADMITTED_CONNECTIONS + 1 }, () => cluster.sockets.dialRaw(addressOf(B)));
        await cluster.sockets.settle();
        await advance(cluster, TIMING.heartbeatTimeoutMs);

        expect(b.service.getRefusalCounts()).toEqual({
            ...NONE,
            'out-of-turn': 1,
            busy: 1,
            silent: REPLICA_LINK_MAX_UNADMITTED_CONNECTIONS
        });
    });

    it('do not count a connection the peer closed itself, or one closed because the service stopped', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const closed = cluster.sockets.dialRaw(addressOf(B));
        cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        closed.socket.close(1000, '');
        await cluster.sockets.settle();
        await b.service.stop();

        expect(b.service.getRefusalCounts()).toEqual(NONE);
    });
});
