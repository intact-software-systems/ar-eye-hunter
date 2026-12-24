import { afterEach, describe, expect, test } from 'bun:test';

import {
    REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
    REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
    REPLICA_LINK_RECONNECT_BACKOFF
} from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import { ReplicaLinkService } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import type { ReplicaLinkState } from '@shared-server/rallar-system/replica-link/replica-link-state.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { createBunReplicaLinkSocketPort } from '../../src/runtime/create-bun-replica-link-socket-port.ts';
import { readFreePort } from './in-memory-api-process.ts';

const LOWER = '00000000-0000-4000-8000-00000000000a';
const HIGHER = '00000000-0000-4000-8000-00000000000b';
const PEER_PROCESS = new URL('./replica-link-peer-process.ts', import.meta.url).pathname;
const TIMING = {
    heartbeatIntervalMs: REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs: REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
    reconnectBackoff: REPLICA_LINK_RECONNECT_BACKOFF
};
/** The bounds below are the step's acceptance figures; the measured times are far inside them. */
const KILL_DETECTION_BOUND_MS = 50;
const FREEZE_DETECTION_MARGIN_MS = 250;
const UP_AGAIN_BOUND_MS = REPLICA_LINK_HEARTBEAT_TIMEOUT_MS + REPLICA_LINK_RECONNECT_BACKOFF.maxMs + 1_000;

interface LinkEnd {
    readonly port: number;
    readonly service: ReplicaLinkService;
    /** Resolves with the elapsed time, in ms from the call, at which the link first matches. */
    waitFor(matches: (state: ReplicaLinkState) => boolean, withinMs: number): Promise<number>;
}

const stops: Array<() => Promise<void> | void> = [];
afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) {
        await stop();
    }
});

async function startEnd(streamId: string): Promise<LinkEnd> {
    const port = readFreePort();
    const waiters = new Set<(state: ReplicaLinkState) => void>();
    const service = new ReplicaLinkService(
        { streamId, listen: { hostname: '127.0.0.1', port }, tls: undefined, timing: TIMING },
        {
            sockets: createBunReplicaLinkSocketPort(),
            timers: createDefaultElapsedTimers(),
            random: Math.random,
            verifyPeer: () => Promise.resolve(true),
            onLinkStateChanged: (state) => {
                for (const waiter of [...waiters]) {
                    waiter(state);
                }
            }
        }
    );
    await service.start();
    stops.push(() => service.stop());
    const waitFor = (matches: (state: ReplicaLinkState) => boolean, withinMs: number): Promise<number> => {
        const startedAt = performance.now();
        return new Promise((resolve, reject) => {
            const waiter = (state: ReplicaLinkState): void => {
                if (matches(state)) {
                    clearTimeout(timeout);
                    waiters.delete(waiter);
                    resolve(performance.now() - startedAt);
                }
            };
            const timeout = setTimeout(() => {
                waiters.delete(waiter);
                reject(new Error(`no matching link state within ${withinMs} ms; now ${JSON.stringify(service.getLinkStates())}`));
            }, withinMs);
            waiters.add(waiter);
            service.getLinkStates().forEach(waiter);
        });
    };
    return { port, service, waitFor };
}

const isUp = (state: ReplicaLinkState): boolean => state.status === 'up';
const isDownFor = (reason: string) => (state: ReplicaLinkState): boolean => state.status === 'down' && state.reason === reason;

/** The other end as a process of its own, started once this end listens; resolves when it listens too. */
async function spawnPeer(input: { streamId: string; port: number; own: LinkEnd; ownStreamId: string; }): Promise<Bun.Subprocess> {
    const child = Bun.spawn({
        cmd: [process.execPath, PEER_PROCESS, input.streamId, String(input.port), input.ownStreamId, String(input.own.port)],
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'inherit'
    });
    stops.push(async () => {
        child.kill('SIGKILL');
        await child.exited;
    });
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of child.stdout) {
        text += decoder.decode(chunk, { stream: true });
        if (text.includes('listening')) {
            return child;
        }
    }
    throw new Error('the peer process ended before it listened');
}

describe('replica links over the native Bun WebSocket', () => {
    test('two ends in one process link up, and the one left sees the other stop', async () => {
        const lower = await startEnd(LOWER);
        const higher = await startEnd(HIGHER);
        lower.service.setPeers([{ streamId: HIGHER, address: `ws://127.0.0.1:${higher.port}` }]);
        higher.service.setPeers([{ streamId: LOWER, address: `ws://127.0.0.1:${lower.port}` }]);

        await Promise.all([lower.waitFor(isUp, 2_000), higher.waitFor(isUp, 2_000)]);

        await higher.service.stop();
        await lower.waitFor(isDownFor('closed-by-peer'), 2_000);
    });

    test('an end whose peer does not listen keeps its link down as a failed connect', async () => {
        const lower = await startEnd(LOWER);
        lower.service.setPeers([{ streamId: HIGHER, address: `ws://127.0.0.1:${readFreePort()}` }]);

        await lower.waitFor(isDownFor('connect-failed'), 2_000);
    });

    for (const [role, ownStreamId, peerStreamId] of [['dialing', LOWER, HIGHER], ['accepting', HIGHER, LOWER]] as const) {
        test(`the ${role} end sees a killed peer at once, and a frozen peer at the heartbeat timeout`, async () => {
            const own = await startEnd(ownStreamId);
            const peerPort = readFreePort();
            own.service.setPeers([{ streamId: peerStreamId, address: `ws://127.0.0.1:${peerPort}` }]);
            const peer = await spawnPeer({ streamId: peerStreamId, port: peerPort, own, ownStreamId });
            await own.waitFor(isUp, UP_AGAIN_BOUND_MS);

            peer.kill('SIGSTOP');
            const frozenDownAfterMs = await own.waitFor(
                isDownFor('heartbeat-timeout'),
                REPLICA_LINK_HEARTBEAT_TIMEOUT_MS + FREEZE_DETECTION_MARGIN_MS
            );
            expect(frozenDownAfterMs).toBeGreaterThanOrEqual(REPLICA_LINK_HEARTBEAT_TIMEOUT_MS - REPLICA_LINK_HEARTBEAT_INTERVAL_MS - 50);

            peer.kill('SIGCONT');
            await own.waitFor(isUp, UP_AGAIN_BOUND_MS);

            peer.kill('SIGKILL');
            await own.waitFor((state) => state.status === 'down', KILL_DETECTION_BOUND_MS);
        }, 20_000);
    }
});
