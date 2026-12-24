import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { X509Certificate } from 'node:crypto';

import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import {
    REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
    REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
    REPLICA_LINK_RECONNECT_BACKOFF,
    REPLICA_LINK_STABLE_AFTER_MS
} from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import { REPLICA_LINK_MAX_FRAME_BYTES } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import { ReplicaLinkService } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import type {
    ReplicaLinkPeerClaim,
    ReplicaLinkTlsMaterial
} from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';
import type { ReplicaLinkState } from '@shared-server/rallar-system/replica-link/replica-link-state.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { createBunReplicaLinkSocketPort } from '../../src/runtime/create-bun-replica-link-socket-port.ts';
import { readFreePort } from './read-free-port.ts';
import { createTestCertificateAuthority } from './replica-link-test-certificates.ts';

const LOWER = '00000000-0000-4000-8000-00000000000a';
const HIGHER = '00000000-0000-4000-8000-00000000000b';
const PEER_PROCESS = new URL('./replica-link-peer-process.ts', import.meta.url).pathname;
const TIMING = {
    heartbeatIntervalMs: REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs: REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
    reconnectBackoff: REPLICA_LINK_RECONNECT_BACKOFF,
    stableAfterMs: REPLICA_LINK_STABLE_AFTER_MS
};
/** A close code of the WebSocket protocol: the message was too big. */
const MESSAGE_TOO_BIG = 1009;

const authority = createTestCertificateAuthority();
const otherAuthority = createTestCertificateAuthority();
/** The certificate of this host: every end of these tests runs on 127.0.0.1. */
const hostTls = authority.issue(['127.0.0.1']);
afterAll(() => {
    authority.remove();
    otherAuthority.remove();
});
/** The bounds below are the step's acceptance figures; the measured times are far inside them. */
const KILL_DETECTION_BOUND_MS = 50;
const FREEZE_DETECTION_MARGIN_MS = 250;
const UP_AGAIN_BOUND_MS = REPLICA_LINK_HEARTBEAT_TIMEOUT_MS + REPLICA_LINK_RECONNECT_BACKOFF.maxMs + 1_000;

interface LinkEnd {
    readonly port: number;
    readonly service: ReplicaLinkService;
    /** Every claim this end's verifier was asked about. */
    readonly claims: ReplicaLinkPeerClaim[];
    /** Resolves with the elapsed time, in ms from the call, at which the link first matches. */
    waitFor(matches: (state: ReplicaLinkState) => boolean, withinMs: number): Promise<number>;
}

const stops: Array<() => Promise<void> | void> = [];
afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) {
        await stop();
    }
});

/** An end that listens on 127.0.0.1 with a certificate for `certificateHost`, which a fault test makes another host. */
async function startEnd(streamId: string, tls: ReplicaLinkTlsMaterial = hostTls, certificateHost = '127.0.0.1'): Promise<LinkEnd> {
    const port = readFreePort();
    const claims: ReplicaLinkPeerClaim[] = [];
    const waiters = new Set<(state: ReplicaLinkState) => void>();
    const service = new ReplicaLinkService(
        { streamId, listen: { hostname: '127.0.0.1', port }, tls, timing: TIMING },
        {
            sockets: createBunReplicaLinkSocketPort(),
            timers: createDefaultElapsedTimers(),
            random: Math.random,
            identity: createReplicaLinkCertificateIdentity({ tls, advertisedAddress: `wss://${certificateHost}:${port}`, wallClockEpochMs: Date.now }),
            verifyPeer: (claim) => {
                claims.push(claim);
                return Promise.resolve(true);
            },
            onProofRefused: () => {},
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
    return { port, service, claims, waitFor };
}

const isUp = (state: ReplicaLinkState): boolean => state.status === 'up';
const isDownFor = (reason: string) => (state: ReplicaLinkState): boolean => state.status === 'down' && state.reason === reason;

/** The other end as a process of its own, started once this end listens; resolves when it listens too. */
async function spawnPeer(input: { streamId: string; port: number; own: LinkEnd; ownStreamId: string; }): Promise<Bun.Subprocess> {
    const child = Bun.spawn({
        cmd: [process.execPath, PEER_PROCESS, input.streamId, String(input.port), input.ownStreamId, String(input.own.port)],
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'inherit',
        env: { ...process.env, REPLICA_LINK_TEST_TLS: JSON.stringify(hostTls) }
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

const addressOf = (port: number): string => `wss://127.0.0.1:${port}`;

interface RawClient {
    readonly opened: boolean;
    /** The close code, once the connection has closed. */
    readonly closeCode: number | undefined;
    readonly socket: WebSocket;
}

/** A client of its own making, with the TLS options and headers given; resolves once it opened or closed. */
function openRawClient(url: string, options: Bun.WebSocketOptions): Promise<RawClient> {
    return new Promise((resolve) => {
        const socket: WebSocket = Reflect.construct(WebSocket, [url, options]);
        const client = { opened: false, closeCode: undefined as number | undefined, socket };
        stops.push(() => socket.close());
        socket.addEventListener('open', () => {
            client.opened = true;
            resolve(client);
        });
        socket.addEventListener('close', (event) => {
            client.closeCode = event.code;
            resolve(client);
        });
    });
}

function waitForClose(client: RawClient, withinMs: number): Promise<number> {
    return new Promise((resolve, reject) => {
        if (client.closeCode !== undefined) {
            resolve(client.closeCode);
            return;
        }
        const timeout = setTimeout(() => reject(new Error(`the connection stayed open for ${withinMs} ms`)), withinMs);
        client.socket.addEventListener('close', (event) => {
            clearTimeout(timeout);
            resolve(event.code);
        });
    });
}

const clientTls = (tls: ReplicaLinkTlsMaterial): Bun.WebSocketOptions => ({
    tls: { key: tls.privateKey, cert: tls.certificate, ca: tls.certificateAuthority }
});

describe('replica links over the native Bun WebSocket with mutual TLS', () => {
    test('two ends in one process link up, and the one left sees the other stop', async () => {
        const lower = await startEnd(LOWER);
        const higher = await startEnd(HIGHER);
        lower.service.setPeers([{ streamId: HIGHER, address: addressOf(higher.port) }]);
        higher.service.setPeers([{ streamId: LOWER, address: addressOf(lower.port) }]);

        await Promise.all([lower.waitFor(isUp, 2_000), higher.waitFor(isUp, 2_000)]);

        await higher.service.stop();
        await lower.waitFor(isDownFor('closed-by-peer'), 2_000);
    });

    test('each end\'s verifier is told what the transport knows: the dialer\'s address, each peer\'s certificate', async () => {
        const lower = await startEnd(LOWER);
        const higher = await startEnd(HIGHER);
        lower.service.setPeers([{ streamId: HIGHER, address: addressOf(higher.port) }]);
        higher.service.setPeers([{ streamId: LOWER, address: addressOf(lower.port) }]);
        await Promise.all([lower.waitFor(isUp, 2_000), higher.waitFor(isUp, 2_000)]);

        const hostCertificate = new X509Certificate(hostTls.certificate).raw.toString('base64');
        expect(higher.claims).toEqual([{ streamId: LOWER, transport: { remoteAddress: '127.0.0.1', certificate: hostCertificate } }]);
        expect(lower.claims).toEqual([{ streamId: HIGHER, transport: { remoteAddress: undefined, certificate: hostCertificate } }]);
    });

    test('an end whose peer does not listen keeps its link down as a failed connect', async () => {
        const lower = await startEnd(LOWER);
        lower.service.setPeers([{ streamId: HIGHER, address: addressOf(readFreePort()) }]);

        await lower.waitFor(isDownFor('connect-failed'), 2_000);
    });

    for (const [role, ownStreamId, peerStreamId] of [['dialing', LOWER, HIGHER], ['accepting', HIGHER, LOWER]] as const) {
        test(`the ${role} end sees a killed peer at once, and a frozen peer at the heartbeat timeout`, async () => {
            const own = await startEnd(ownStreamId);
            const peerPort = readFreePort();
            own.service.setPeers([{ streamId: peerStreamId, address: addressOf(peerPort) }]);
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
            await own.waitFor(isDownFor('closed-by-peer'), KILL_DETECTION_BOUND_MS);
        }, 20_000);
    }
});

describe('replica links while the authority is renewed, with the old and the new one both trusted', () => {
    const renewed = createTestCertificateAuthority();
    afterAll(() => renewed.remove());
    const onOld = authority.issue(['127.0.0.1']);
    const onNew = renewed.issue(['127.0.0.1']);

    test.each(
        [
            ['the old authority\'s host dials, the old authority first in the file', LOWER, HIGHER, `${authority.certificate}${renewed.certificate}`],
            ['the old authority\'s host dials, the new authority first in the file', LOWER, HIGHER, `${renewed.certificate}${authority.certificate}`],
            ['the new authority\'s host dials, the old authority first in the file', HIGHER, LOWER, `${authority.certificate}${renewed.certificate}`],
            ['the new authority\'s host dials, the new authority first in the file', HIGHER, LOWER, `${renewed.certificate}${authority.certificate}`]
        ] as const
    )('a host of each authority links up: %s', async (_name, oldStreamId, newStreamId, certificateAuthority) => {
        const oldEnd = await startEnd(oldStreamId, { ...onOld, certificateAuthority });
        const newEnd = await startEnd(newStreamId, { ...onNew, certificateAuthority });
        oldEnd.service.setPeers([{ streamId: newStreamId, address: addressOf(newEnd.port) }]);
        newEnd.service.setPeers([{ streamId: oldStreamId, address: addressOf(oldEnd.port) }]);

        await Promise.all([oldEnd.waitFor(isUp, 2_000), newEnd.waitFor(isUp, 2_000)]);
    });

    test('a host that trusts the new authority alone links with no host of the old one', async () => {
        const oldEnd = await startEnd(LOWER, { ...onOld, certificateAuthority: `${authority.certificate}${renewed.certificate}` });
        const newEnd = await startEnd(HIGHER, onNew);
        oldEnd.service.setPeers([{ streamId: HIGHER, address: addressOf(newEnd.port) }]);
        newEnd.service.setPeers([{ streamId: LOWER, address: addressOf(oldEnd.port) }]);

        await oldEnd.waitFor(isDownFor('connect-failed'), 2_000);
        expect(newEnd.service.getLinkStates()).toMatchObject([{ status: 'down', reason: 'not-connected' }]);
    });
});

describe('what a replica link refuses before any frame is read', () => {
    test('a client without a certificate', async () => {
        const higher = await startEnd(HIGHER);
        higher.service.setPeers([{ streamId: LOWER, address: addressOf(readFreePort()) }]);

        const client = await openRawClient(addressOf(higher.port), { tls: { ca: hostTls.certificateAuthority } });

        expect(client.opened).toBe(false);
        expect(higher.claims).toEqual([]);
    });

    test('an end whose certificate another authority issued, on either side', async () => {
        const foreignTls = otherAuthority.issue(['127.0.0.1']);
        const lower = await startEnd(LOWER, foreignTls);
        const higher = await startEnd(HIGHER);
        lower.service.setPeers([{ streamId: HIGHER, address: addressOf(higher.port) }]);
        higher.service.setPeers([{ streamId: LOWER, address: addressOf(lower.port) }]);

        await lower.waitFor(isDownFor('connect-failed'), 2_000);
        const client = await openRawClient(addressOf(higher.port), clientTls({ ...foreignTls, certificateAuthority: hostTls.certificateAuthority }));

        expect(client.opened).toBe(false);
        expect(higher.service.getLinkStates()).toMatchObject([{ status: 'down', reason: 'not-connected' }]);
        expect(higher.claims).toEqual([]);
    });

    test('an accepting end whose certificate names another host than the one dialed', async () => {
        const lower = await startEnd(LOWER);
        const higher = await startEnd(HIGHER, authority.issue(['127.0.0.2', 'another-host.test']), '127.0.0.2');
        lower.service.setPeers([{ streamId: HIGHER, address: addressOf(higher.port) }]);
        higher.service.setPeers([{ streamId: LOWER, address: addressOf(lower.port) }]);

        await lower.waitFor(isDownFor('connect-failed'), 2_000);

        expect(lower.claims).toEqual([]);
        expect(higher.claims).toEqual([]);
    });

    test('a peer address that is not wss: nothing is dialed in the clear', async () => {
        const lower = await startEnd(LOWER);
        let plainConnections = 0;
        const plainPort = readFreePort();
        const plain = Bun.listen({
            hostname: '127.0.0.1',
            port: plainPort,
            socket: {
                open: () => {
                    plainConnections += 1;
                },
                data: () => undefined
            }
        });
        stops.push(() => plain.stop(true));

        lower.service.setPeers([{ streamId: HIGHER, address: `ws://127.0.0.1:${plainPort}` }]);
        await lower.waitFor(isDownFor('connect-failed'), 2_000);
        await Bun.sleep(REPLICA_LINK_RECONNECT_BACKOFF.baseMs * 4);

        expect(plainConnections).toBe(0);
    });
});

describe('the listener of the Bun replica link socket port', () => {
    async function listen(hostname = '127.0.0.1'): Promise<{ port: number; texts: string[]; }> {
        const port = readFreePort();
        const texts: string[] = [];
        const listener = await createBunReplicaLinkSocketPort().listen({
            hostname,
            port,
            tls: authority.issue(['127.0.0.1', '127.0.0.2']),
            maxFrameBytes: REPLICA_LINK_MAX_FRAME_BYTES,
            onSocket: () => ({
                onText: (text) => {
                    texts.push(text);
                },
                onClose: () => {}
            })
        });
        stops.push(() => listener.stop());
        return { port, texts };
    }

    test('refuses a request that carries an Origin header, as a browser\'s would', async () => {
        const { port } = await listen();

        const fromPage = await openRawClient(addressOf(port), { ...clientTls(hostTls), headers: { Origin: 'https://page.test' } });
        const fromPeer = await openRawClient(addressOf(port), clientTls(hostTls));

        expect(fromPage.opened).toBe(false);
        expect(fromPeer.opened).toBe(true);
    });

    test('answers a request that is not a WebSocket upgrade with 426', async () => {
        const { port } = await listen();

        const response = await fetch(`https://127.0.0.1:${port}/`, {
            tls: { key: hostTls.privateKey, cert: hostTls.certificate, ca: hostTls.certificateAuthority }
        });

        expect(response.status).toBe(426);
    });

    test('listens on the configured address only', async () => {
        const { port } = await listen('127.0.0.1');

        const elsewhere = await openRawClient(`wss://127.0.0.2:${port}`, clientTls(hostTls));
        const configured = await openRawClient(addressOf(port), clientTls(hostTls));

        expect(elsewhere.opened).toBe(false);
        expect(configured.opened).toBe(true);
    });

    test('closes a connection that sends a frame over the bound, and hands the frame to nobody', async () => {
        const { port, texts } = await listen();
        const client = await openRawClient(addressOf(port), clientTls(hostTls));

        client.socket.send('x'.repeat(REPLICA_LINK_MAX_FRAME_BYTES + 1));

        expect(await waitForClose(client, 2_000)).toBe(MESSAGE_TOO_BIG);
        expect(texts).toEqual([]);
    });

    test('closes the connections it accepted when it stops', async () => {
        const port = readFreePort();
        const listener = await createBunReplicaLinkSocketPort().listen({
            hostname: '127.0.0.1',
            port,
            tls: hostTls,
            maxFrameBytes: REPLICA_LINK_MAX_FRAME_BYTES,
            onSocket: () => ({ onText: () => {}, onClose: () => {} })
        });
        const client = await openRawClient(addressOf(port), clientTls(hostTls));
        expect(client.opened).toBe(true);

        await listener.stop();

        await waitForClose(client, 2_000);
    });
});
