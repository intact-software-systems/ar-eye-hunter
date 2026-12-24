import { describe, expect, it } from 'vitest';

import { encodeReplicaLinkFrame, REPLICA_LINK_CLOSE } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import { ReplicaLinkService } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import type { ReplicaLinkState } from '@shared-server/rallar-system/replica-link/replica-link-state.ts';
import { createManualTimers, type ManualTimers } from '../../../shared/resilience/manual-timers.ts';
import { createInMemoryReplicaLinkSockets, type InMemoryReplicaLinkSockets } from './in-memory-replica-link-sockets.ts';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const TIMING = {
    heartbeatIntervalMs: 250,
    heartbeatTimeoutMs: 1_000,
    reconnectBackoff: { baseMs: 100, maxMs: 2_000 }
} as const;
const STEP_MS = 50;

interface TestProcess {
    readonly streamId: string;
    readonly service: ReplicaLinkService;
    readonly timers: ManualTimers;
    readonly changes: ReplicaLinkState[];
    /** The stream ids this process's verifier refuses. */
    readonly refused: Set<string>;
}

interface TestCluster {
    readonly sockets: InMemoryReplicaLinkSockets;
    readonly processes: TestProcess[];
    readonly frozen: Set<TestProcess>;
}

const addressOf = (streamId: string): string => `link://${streamId}`;

function createCluster(): TestCluster {
    return { sockets: createInMemoryReplicaLinkSockets(), processes: [], frozen: new Set() };
}

function addProcess(cluster: TestCluster, streamId: string): TestProcess {
    const timers = createManualTimers(cluster.processes[0]?.timers.nowMs() ?? 0);
    const changes: ReplicaLinkState[] = [];
    const refused = new Set<string>();
    const service = new ReplicaLinkService(
        { streamId, listen: { hostname: addressOf(streamId), port: 0 }, tls: undefined, timing: TIMING },
        {
            sockets: cluster.sockets.portAt(addressOf(streamId)),
            timers,
            random: () => 1,
            verifyPeer: (peerStreamId) => Promise.resolve(!refused.has(peerStreamId)),
            onLinkStateChanged: (state) => {
                changes.push(state);
            }
        }
    );
    const process = { streamId, service, timers, changes, refused };
    cluster.processes.push(process);
    return process;
}

/** Starts every process and tells each about all the others, in the order given. */
async function startAll(cluster: TestCluster): Promise<void> {
    for (const process of cluster.processes) {
        await process.service.start();
        process.service.setPeers(peersOf(cluster, process));
    }
    await cluster.sockets.settle();
}

function peersOf(cluster: TestCluster, process: TestProcess): ReplicaLinkService.Peer[] {
    return cluster.processes
        .filter((other) => other !== process)
        .map((other) => ({ streamId: other.streamId, address: addressOf(other.streamId) }));
}

/** Moves every process that is not frozen `byMs` ahead in small steps, delivering what each step sends. */
async function advance(cluster: TestCluster, byMs: number): Promise<void> {
    for (let elapsedMs = 0; elapsedMs < byMs; elapsedMs += STEP_MS) {
        for (const process of cluster.processes) {
            if (!cluster.frozen.has(process)) {
                await process.timers.advance(STEP_MS);
            }
        }
        await cluster.sockets.settle();
    }
}

function freeze(cluster: TestCluster, process: TestProcess): void {
    cluster.frozen.add(process);
    cluster.sockets.freeze(addressOf(process.streamId));
}

async function resume(cluster: TestCluster, process: TestProcess): Promise<void> {
    cluster.frozen.delete(process);
    cluster.sockets.resume(addressOf(process.streamId));
    await process.timers.advanceTo(cluster.processes.find((other) => other !== process)!.timers.nowMs());
    await cluster.sockets.settle();
}

function linkTo(process: TestProcess, peerStreamId: string): Pick<ReplicaLinkState, 'status'> & { reason?: string; } {
    const state = process.service.getLinkStates().find((link) => link.peerStreamId === peerStreamId);
    if (state === undefined) {
        throw new Error(`${process.streamId} has no link to ${peerStreamId}`);
    }
    return state.status === 'up' ? { status: 'up' } : { status: 'down', reason: state.reason };
}

async function startPair(): Promise<{ cluster: TestCluster; a: TestProcess; b: TestProcess; }> {
    const cluster = createCluster();
    const a = addProcess(cluster, A);
    const b = addProcess(cluster, B);
    await startAll(cluster);
    return { cluster, a, b };
}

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
        await advance(cluster, TIMING.heartbeatIntervalMs * 2);

        expect(a.changes.map((change) => change.status)).toEqual(['up']);
        expect(b.changes.map((change) => change.status)).toEqual(['up']);
    });

    it('measures the round trip of its heartbeat', async () => {
        const { cluster, a } = await startPair();
        await advance(cluster, TIMING.heartbeatIntervalMs);

        const state = a.service.getLinkStates()[0]!;
        expect(state.status === 'up' && state.roundTripMs).toBe(0);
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
        await advance(cluster, TIMING.reconnectBackoff.baseMs);

        expect(linkTo(a, B)).toEqual({ status: 'up' });
        expect(linkTo(b, A)).toEqual({ status: 'up' });
    });

    it.each(
        [
            ['names another process as its target', { kind: 'hello', protocolVersion: 1, streamId: A, peerStreamId: C }],
            ['comes from a process the accepting end was not told about', { kind: 'hello', protocolVersion: 1, streamId: '0', peerStreamId: B }],
            ['speaks another protocol version', { kind: 'hello', protocolVersion: 2, streamId: A, peerStreamId: B }],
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
        raw.socket.send(encodeReplicaLinkFrame({ kind: 'hello', protocolVersion: 1, streamId: B, peerStreamId: A }));
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REPLICA_LINK_CLOSE.refused);
    });

    it('closes a connection that says nothing within the heartbeat timeout', async () => {
        const cluster = createCluster();
        const b = addProcess(cluster, B);
        await b.service.start();
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();

        await advance(cluster, TIMING.heartbeatTimeoutMs - STEP_MS);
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
        await advance(cluster, TIMING.heartbeatIntervalMs * 2);

        freeze(cluster, silent);
        await advance(cluster, TIMING.heartbeatTimeoutMs - TIMING.heartbeatIntervalMs);
        expect(linkTo(watcher, silent.streamId)).toEqual({ status: 'up' });
        await advance(cluster, TIMING.heartbeatIntervalMs);
        expect(linkTo(watcher, silent.streamId)).toEqual({ status: 'down', reason: 'heartbeat-timeout' });

        await advance(cluster, 3_000);
        await resume(cluster, silent);
        await advance(cluster, TIMING.reconnectBackoff.maxMs);
        expect(linkTo(watcher, silent.streamId)).toEqual({ status: 'up' });
        expect(linkTo(silent, watcher.streamId)).toEqual({ status: 'up' });
    });

    it('stays up while heartbeats arrive, however long', async () => {
        const { cluster, a, b } = await startPair();
        await advance(cluster, TIMING.heartbeatTimeoutMs * 5);

        expect(linkTo(a, B)).toEqual({ status: 'up' });
        expect(a.changes).toHaveLength(1);
        expect(b.changes).toHaveLength(1);
    });
});

describe('a replica link that lost its connection', () => {
    it('dials again after the base wait, then doubles the wait up to its bound', async () => {
        const cluster = createCluster();
        const a = addProcess(cluster, A);
        await a.service.start();
        a.service.setPeers([{ streamId: B, address: addressOf(B) }]);
        const dialTimes: number[] = [];
        for (let elapsedMs = 0; elapsedMs <= 9_000; elapsedMs += STEP_MS) {
            await cluster.sockets.settle();
            while (dialTimes.length < cluster.sockets.dials.length) {
                dialTimes.push(elapsedMs);
            }
            await a.timers.advance(STEP_MS);
        }

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'connect-failed' });
        expect(dialTimes).toEqual([0, 100, 300, 700, 1_500, 3_100, 5_100, 7_100]);
    });

    it('reports the peer\'s clean stop, and is up again once the peer listens', async () => {
        const { cluster, a, b } = await startPair();

        await b.service.stop();
        await cluster.sockets.settle();
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'closed-by-peer' });

        const restarted = addProcess(cluster, B);
        await restarted.service.start();
        restarted.service.setPeers([{ streamId: A, address: addressOf(A) }]);
        await advance(cluster, TIMING.reconnectBackoff.baseMs);
        expect(linkTo(a, B)).toEqual({ status: 'up' });
    });

    it('starts the wait over after a link that came up', async () => {
        const { cluster, a, b } = await startPair();
        await b.service.stop();
        await advance(cluster, 3_000);
        const restarted = addProcess(cluster, B);
        await restarted.service.start();
        restarted.service.setPeers([{ streamId: A, address: addressOf(A) }]);
        await advance(cluster, TIMING.reconnectBackoff.maxMs);
        expect(linkTo(a, B)).toEqual({ status: 'up' });

        const dialsBefore = cluster.sockets.dials.length;
        await restarted.service.stop();
        await cluster.sockets.settle();
        await advance(cluster, TIMING.reconnectBackoff.baseMs);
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
        await advance(cluster, TIMING.reconnectBackoff.maxMs * 2);

        expect(a.service.getLinkStates()).toEqual([]);
        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'closed-by-peer' });
        expect(cluster.sockets.dials).toHaveLength(1);
    });
});
