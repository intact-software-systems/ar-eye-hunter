import { describe, expect, it } from 'vitest';

import { REPLICA_LINK_DEFAULT_TIMING } from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import {
    REPLICA_LINK_CLOSE,
    REPLICA_LINK_MAX_FRAME_BYTES,
    REPLICA_LINK_MAX_MESSAGE_FRAME_BYTES,
    REPLICA_LINK_PROTOCOL_VERSION
} from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import { REPLICA_LINK_MAX_UNADMITTED_CONNECTIONS } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import {
    A,
    acceptAfter,
    addProcess,
    addressOf,
    advance,
    B,
    C,
    certificateOf,
    claim,
    createCluster,
    defer,
    hello,
    linkTo,
    startAll,
    startAlone,
    startAloneIn,
    startPair,
    STEP_MS
} from './replica-link-test-cluster.ts';

const statusesOf = (process: { changes: readonly { status: string; }[]; }): string[] => process.changes.map((change) => change.status);

describe('a replica link whose verifier takes time', () => {
    it.each([
        ['dialing', A],
        ['accepting', B]
    ])('comes up when the %s end\'s verifier answers after more than one heartbeat interval', async (_name, slowId) => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        const b = addProcess(cluster, B);
        const slow = slowId === A ? a : b;
        slow.verify = acceptAfter(slow, REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs + STEP_MS);
        await startAll(cluster);
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs + STEP_MS * 2);

        expect(linkTo(a, B)).toEqual({ status: 'up' });
        expect(linkTo(b, A)).toEqual({ status: 'up' });
        expect(statusesOf(a)).toEqual(['up']);
        expect(statusesOf(b)).toEqual(['up']);
    });

    it('gives up at the heartbeat timeout when the dialing end\'s verifier never answers, and dials again', async () => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        const b = addProcess(cluster, B);
        a.verify = () => new Promise(() => {});
        await startAll(cluster);

        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs - STEP_MS);
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'not-connected' });
        await advance(cluster, STEP_MS);
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'handshake-timeout' });
        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'closed-by-peer' });
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.baseMs);
        expect(cluster.sockets.dials).toHaveLength(2);
    });

    it('closes the connection at the heartbeat timeout when the accepting end\'s verifier never answers', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        b.verify = () => new Promise(() => {});
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);

        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs - STEP_MS);
        expect(raw.closeCode()).toBeUndefined();
        await advance(cluster, STEP_MS);
        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.silent);
        expect(statusesOf(b)).toEqual([]);
    });

    it('closes a connection whose verifier has not answered when the service stops', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        b.verify = () => new Promise(() => {});
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);
        await cluster.sockets.settle();

        await b.service.stop();
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.stopped);
        expect(b.timers.pendingCount()).toBe(0);
    });

    it.each([
        ['dialing', A],
        ['accepting', B]
    ])('does not come up when the %s end stops before its verifier accepts', async (_name, stoppedId) => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        const b = addProcess(cluster, B);
        const stopped = stoppedId === A ? a : b;
        const answer = defer<boolean>();
        stopped.verify = () => answer.promise;
        await startAll(cluster);

        await stopped.service.stop();
        answer.resolve(true);
        await cluster.sockets.settle();

        expect(statusesOf(stopped)).not.toContain('up');
        expect(stopped.timers.pendingCount()).toBe(0);
    });
});

describe('a replica link whose verifier fails', () => {
    it('refuses the dialer when the accepting end\'s verifier rejects', async () => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        const b = addProcess(cluster, B);
        b.verify = () => Promise.reject(new Error('the lease read failed'));
        await startAll(cluster);

        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'identity-refused' });
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'refused-by-peer' });
    });

    it('refuses the end that answered when the dialing end\'s verifier rejects', async () => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        const b = addProcess(cluster, B);
        a.verify = () => Promise.reject(new Error('the lease read failed'));
        await startAll(cluster);

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'identity-refused' });
        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'refused-by-peer' });
    });
});

describe('what a replica link\'s verifier is asked', () => {
    it('is the stream id with what the transport knows of the peer, on each end', async () => {
        const { a, b } = await startPair();

        expect(b.claims).toEqual([{ streamId: A, transport: { remoteAddress: addressOf(A), certificate: certificateOf(A) } }]);
        expect(a.claims).toEqual([{ streamId: B, transport: { remoteAddress: undefined, certificate: certificateOf(addressOf(B)) } }]);
    });

    it('is nothing for a hello from a process the accepting end was not told about', async () => {
        const cluster = createCluster();
        const b = addProcess(cluster, B);
        await b.service.start();
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        raw.socket.send(hello(A, B));
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
        expect(b.claims).toEqual([]);
    });
});

describe('a hello out of turn', () => {
    it.each([
        ['at once', 0],
        ['after more than a heartbeat interval', REPLICA_LINK_DEFAULT_TIMING.heartbeatIntervalMs + STEP_MS]
    ])('ends the link when the accepting end answers twice and the verifier answers %s', async (_name, verifierDelayMs) => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const a = addProcess(cluster, A);
        if (verifierDelayMs > 0) {
            a.verify = acceptAfter(a, verifierDelayMs);
        }
        await a.service.start();
        a.service.setPeers([{ streamId: B, address: addressOf(B) }]);
        await cluster.sockets.settle();

        accepted[0]!.socket.send(hello(B, A));
        accepted[0]!.socket.send(hello(B, A));
        await cluster.sockets.settle();

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'protocol-error' });
        expect(accepted[0]!.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
        await a.service.stop();
        await a.timers.advance(verifierDelayMs);
        expect(a.timers.pendingCount()).toBe(0);
        expect(statusesOf(a)).not.toContain('up');
    });

    it('ends the link when the dialing end says hello again while the link is up', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);
        await cluster.sockets.settle();
        expect(linkTo(b, A)).toEqual({ status: 'up' });

        await claim(cluster, raw, A, B);
        await cluster.sockets.settle();

        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'protocol-error' });
        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
    });

    it('refuses a connection that sends more while the accepting end\'s verifier is asked', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const answer = defer<boolean>();
        b.verify = () => answer.promise;
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);
        raw.socket.send(hello(A, B));
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
        answer.resolve(true);
        await cluster.sockets.settle();
        expect(statusesOf(b)).not.toContain('up');
    });
});

describe('a connection that closes while the accepting end\'s verifier is asked', () => {
    it('does not become the link', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const answer = defer<boolean>();
        b.verify = () => answer.promise;
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);
        await cluster.sockets.settle();

        raw.socket.close(1000, '');
        await cluster.sockets.settle();
        answer.resolve(true);
        await cluster.sockets.settle();

        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'not-connected' });
        expect(b.changes).toEqual([]);
        expect(b.timers.pendingCount()).toBe(0);
    });

    it('leaves a link that is up as it is', async () => {
        const { cluster, a, b } = await startPair();
        const answer = defer<boolean>();
        b.verify = () => answer.promise;
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);
        await cluster.sockets.settle();

        raw.socket.close(1000, '');
        await cluster.sockets.settle();
        answer.resolve(true);
        await cluster.sockets.settle();

        expect(linkTo(b, A)).toEqual({ status: 'up' });
        expect(linkTo(a, B)).toEqual({ status: 'up' });
        expect(statusesOf(b)).toEqual(['up']);
    });
});

describe('a peer that changes while the accepting end\'s verifier is asked', () => {
    async function claimWhileAsked() {
        const { cluster, process: b } = await startAlone(B, A);
        const answer = defer<boolean>();
        b.verify = () => answer.promise;
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);
        await cluster.sockets.settle();
        return { cluster, b, raw, answer };
    }

    it('is refused when the process is no longer told about it, though the verifier accepts', async () => {
        const { cluster, b, raw, answer } = await claimWhileAsked();

        b.service.setPeers([]);
        answer.resolve(true);
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
        expect(raw.texts.map((text) => JSON.parse(text).kind)).toEqual(['challenge']);
        expect(b.service.getLinkStates()).toEqual([]);
        expect(b.service.getRefusalCounts()['verifier-refused']).toBe(1);
        expect(b.timers.pendingCount()).toBe(0);
    });

    it('is refused when the process was told another address for it, and the link to that address is not up', async () => {
        const { cluster, b, raw, answer } = await claimWhileAsked();

        b.service.setPeers([{ streamId: A, address: 'link://elsewhere' }]);
        answer.resolve(true);
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
        expect(raw.texts.map((text) => JSON.parse(text).kind)).toEqual(['challenge']);
        expect(linkTo(b, A).status).toBe('down');
        expect(statusesOf(b)).not.toContain('up');
        expect(b.service.getRefusalCounts()['verifier-refused']).toBe(1);
    });
});

describe('the answer a dialing end accepts', () => {
    it.each([
        ['speaks another protocol version', hello(B, A, REPLICA_LINK_PROTOCOL_VERSION + 1)],
        ['speaks version 2, whose links carry no signal', hello(B, A, 2)],
        ['comes from another process', hello(C, A)],
        ['names another process as its target', hello(B, C)],
        ['is not a hello', JSON.stringify({ kind: 'ping', sentAtMs: 0 })]
    ])('refuses an answer that %s, without asking the verifier', async (_name, answer) => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);

        accepted[0]!.socket.send(answer);
        await cluster.sockets.settle();

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'identity-refused' });
        expect(accepted[0]!.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
        expect(a.claims).toEqual([]);
    });

    it('gives up at the heartbeat timeout when no answer comes', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);

        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs - STEP_MS);
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'not-connected' });
        await advance(cluster, STEP_MS);

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'handshake-timeout' });
        expect(accepted[0]!.closeCode()).toBe(REPLICA_LINK_CLOSE.silent);
    });

    it('gives up a connect that neither opens nor fails at the heartbeat timeout, and dials again', async () => {
        const cluster = createCluster();
        cluster.sockets.blackhole(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);

        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs);
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'connect-failed' });
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.reconnectBackoff.baseMs);
        expect(cluster.sockets.dials).toHaveLength(2);
    });
});

describe('the size of a replica link frame', () => {
    const padded = (text: string, bytes = REPLICA_LINK_MAX_FRAME_BYTES): string => text + ' '.repeat(bytes);

    it('is bounded at the listener by the largest signal', async () => {
        const { cluster } = await startAlone(B, A);

        expect(cluster.sockets.listenInputOf(addressOf(B))?.maxFrameBytes).toBe(REPLICA_LINK_MAX_MESSAGE_FRAME_BYTES);
    });

    it('refuses a first frame over the bound before reading it', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        raw.socket.send(padded(hello(A, B)));
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
        expect(b.claims).toEqual([]);
    });

    it('ends the dial on an answer over the bound before reading it', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);

        accepted[0]!.socket.send(padded(hello(B, A)));
        await cluster.sockets.settle();

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'protocol-error' });
        expect(a.claims).toEqual([]);
    });

    it('ends a link that is up on a frame over the bound', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);
        accepted[0]!.socket.send(hello(B, A));
        await cluster.sockets.settle();
        expect(linkTo(a, B)).toEqual({ status: 'up' });

        accepted[0]!.socket.send(padded(JSON.stringify({ kind: 'ping', sentAtMs: 0 }), REPLICA_LINK_MAX_MESSAGE_FRAME_BYTES));
        await cluster.sockets.settle();

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'protocol-error' });
        expect(accepted[0]!.texts.filter((text) => text.includes('"pong"'))).toEqual([]);
    });

    it('ends a link that is up on a frame that is not of the protocol', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);
        accepted[0]!.socket.send(hello(B, A));
        await cluster.sockets.settle();

        accepted[0]!.socket.send('not a frame');
        await cluster.sockets.settle();

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'protocol-error' });
        expect(accepted[0]!.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
    });
});

describe('connections a replica link service has not admitted', () => {
    it('are refused beyond the bound, and admitted again once one has gone', async () => {
        const { cluster } = await startAlone(B, A);
        const silent = Array.from({ length: REPLICA_LINK_MAX_UNADMITTED_CONNECTIONS }, () => cluster.sockets.dialRaw(addressOf(B)));
        await cluster.sockets.settle();
        const over = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();

        expect(silent.map((raw) => raw.closeCode())).toEqual(silent.map(() => undefined));
        expect(over.closeCode()).toBe(REPLICA_LINK_CLOSE.busy);

        silent[0]!.socket.close(1000, '');
        await cluster.sockets.settle();
        const next = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        expect(next.closeCode()).toBeUndefined();
    });

    it('are closed as stopped when the service stops', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();

        await b.service.stop();
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.stopped);
    });
});

describe('a second connection for a link that is up', () => {
    it('replaces the first, which is closed as superseded, and the change is reported', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const first = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, first, A, B);
        await cluster.sockets.settle();

        const second = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, second, A, B);
        await cluster.sockets.settle();

        expect(first.closeCode()).toBe(REPLICA_LINK_CLOSE.superseded);
        expect(second.closeCode()).toBeUndefined();
        expect(b.changes.map((change) => (change.status === 'up' ? 'up' : change.reason))).toEqual(['up', 'superseded', 'up']);
    });

    it('leaves the link as it is when the verifier refuses it', async () => {
        const { cluster, a, b } = await startPair();
        b.refused.add(A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        await claim(cluster, raw, A, B);
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
        expect(linkTo(b, A)).toEqual({ status: 'up' });
        expect(linkTo(a, B)).toEqual({ status: 'up' });
        expect(statusesOf(b)).toEqual(['up']);
    });
});
