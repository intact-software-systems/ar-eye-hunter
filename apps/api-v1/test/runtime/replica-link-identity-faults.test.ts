import { afterAll, afterEach, describe, expect, test } from 'bun:test';

import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import { createReplicaLinkPeerVerifier } from '@shared-server/rallar-system/replica-link/create-replica-link-peer-verifier.ts';
import {
    REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
    REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
    REPLICA_LINK_RECONNECT_BACKOFF,
    REPLICA_LINK_STABLE_AFTER_MS
} from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import { REPLICA_LINK_MAX_FRAME_BYTES } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import type { ReplicaLinkCredential } from '@shared-server/rallar-system/replica-link/replica-link-identity-port.ts';
import { ReplicaLinkService } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import type { ReplicaLinkTlsMaterial } from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { createBunReplicaLinkSocketPort } from '../../src/runtime/create-bun-replica-link-socket-port.ts';
import { readFreePort } from './read-free-port.ts';
import { createTestCertificateAuthority } from './replica-link-test-certificates.ts';

/** The dialing end, which these tests play by hand, and the accepting end, a real service over the real socket port. */
const DIALER = '00000000-0000-4000-8000-00000000000a';
const ACCEPTOR = '00000000-0000-4000-8000-00000000000b';
const OTHER = '00000000-0000-4000-8000-00000000000c';
const DAY_MS = 86_400_000;
const REFUSED = 4401;
const SILENT = 4408;
const NO_PROOF_REFUSALS = { 'not-a-certificate': 0, 'wrong-authority': 0, 'not-yet-valid': 0, expired: 0, 'bad-signature': 0 };
const NONE = { busy: 0, silent: 0, 'hello-refused': 0, 'unknown-peer': 0, 'proof-refused': 0, 'verifier-refused': 0, 'out-of-turn': 0, 'frame-too-large': 0 };

const authority = createTestCertificateAuthority();
const otherAuthority = createTestCertificateAuthority();
afterAll(() => {
    authority.remove();
    otherAuthority.remove();
});
/** Every process of these tests runs on 127.0.0.1; the dialing process's lease row names that host. */
const hostTls = authority.issue(['127.0.0.1']);
const otherHostTls = authority.issue(['10.9.9.9']);
const rogueTls = otherAuthority.issue(['127.0.0.1']);

const stops: Array<() => Promise<void> | void> = [];
afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) {
        await stop();
    }
});

/** The accepting end starts by its own clock; a test may then move that clock by `clock.offsetMs`. */
async function startAcceptor() {
    const port = readFreePort();
    const clock = { offsetMs: 0 };
    const service = new ReplicaLinkService(
        {
            streamId: ACCEPTOR,
            listen: { hostname: '127.0.0.1', port },
            tls: hostTls,
            timing: {
                heartbeatIntervalMs: REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
                heartbeatTimeoutMs: REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
                reconnectBackoff: REPLICA_LINK_RECONNECT_BACKOFF,
                stableAfterMs: REPLICA_LINK_STABLE_AFTER_MS
            }
        },
        {
            sockets: createBunReplicaLinkSocketPort(),
            timers: createDefaultElapsedTimers(),
            random: Math.random,
            identity: createReplicaLinkCertificateIdentity({
                tls: hostTls,
                advertisedAddress: `wss://127.0.0.1:${port}`,
                wallClockEpochMs: () => Date.now() + clock.offsetMs
            }),
            verifyPeer: createReplicaLinkPeerVerifier((streamId) => Promise.resolve(streamId === DIALER ? 'wss://127.0.0.1:1' : undefined)),
            onProofRefused: () => {},
            onLinkStateChanged: () => {}
        }
    );
    await service.start();
    stops.push(() => service.stop());
    service.setPeers([{ streamId: DIALER, address: 'wss://127.0.0.1:1' }]);
    return { port, service, clock };
}

/** A frame the accepting end sent, as a test reads it: its kind, a challenge's nonce, a hello's fields. */
interface ReceivedFrame {
    readonly kind: string;
    readonly nonce?: string;
    readonly protocolVersion?: number;
    readonly streamId?: string;
    readonly peerStreamId?: string;
}

interface Dialed {
    readonly frames: ReceivedFrame[];
    send(frame: object): void;
    /** Resolves with the next frame of `kind`. */
    next(kind: string): Promise<ReceivedFrame>;
    /** Resolves with the close code. */
    readonly closed: Promise<number>;
}

/** A connection with a certificate of the link authority, on which a test speaks the dialing end's frames itself. */
function dial(port: number, tls: ReplicaLinkTlsMaterial = hostTls): Promise<Dialed> {
    return new Promise((resolve, reject) => {
        const socket: WebSocket = Reflect.construct(WebSocket, [
            `wss://127.0.0.1:${port}`,
            { tls: { key: tls.privateKey, cert: tls.certificate, ca: tls.certificateAuthority } }
        ]);
        stops.push(() => socket.close());
        const frames: ReceivedFrame[] = [];
        const waiters: Array<() => void> = [];
        socket.addEventListener('message', (event) => {
            frames.push(JSON.parse(String(event.data)));
            waiters.splice(0).forEach((wake) => wake());
        });
        const closed = new Promise<number>((onClosed) => socket.addEventListener('close', (event) => onClosed(event.code)));
        const next = async (kind: string): Promise<ReceivedFrame> => {
            for (;;) {
                const frame = frames.find((candidate) => candidate.kind === kind);
                if (frame !== undefined) {
                    return frame;
                }
                await new Promise<void>((wake) => waiters.push(wake));
            }
        };
        socket.addEventListener('open', () => resolve({ frames, send: (frame) => socket.send(JSON.stringify(frame)), next, closed }));
        socket.addEventListener('error', () => reject(new Error('the connection did not open')));
    });
}

const helloAs = (streamId: string) => ({ kind: 'hello', protocolVersion: 2, streamId, peerStreamId: ACCEPTOR });

/** Says hello as the dialing process and answers the challenge with what `toCredential` makes of its nonce. */
async function claim(dialed: Dialed, toCredential: (nonce: string) => ReplicaLinkCredential): Promise<void> {
    dialed.send(helloAs(DIALER));
    const { nonce } = await dialed.next('challenge');
    const { certificate, signature } = toCredential(String(nonce));
    dialed.send({ kind: 'certificate', certificate });
    dialed.send({ kind: 'proof', signature });
}

const subjectOf = (nonce: string, dialerStreamId = DIALER) => ({
    protocolVersion: 2,
    dialerStreamId,
    acceptorStreamId: ACCEPTOR,
    nonce
});
const identityOf = (tls: ReplicaLinkTlsMaterial, host = '127.0.0.1') =>
    createReplicaLinkCertificateIdentity({ tls, advertisedAddress: `wss://${host}:1`, wallClockEpochMs: Date.now });
const honest = (nonce: string): ReplicaLinkCredential => identityOf(hostTls).prove(subjectOf(nonce));

describe('the accepting end of a replica link over the Bun socket port, asked for a link by hand', () => {
    test('admits the host that proves the key of a certificate naming the host of its lease row', async () => {
        const { port, service } = await startAcceptor();
        const dialed = await dial(port);
        await claim(dialed, honest);

        expect(await dialed.next('hello')).toEqual({ kind: 'hello', protocolVersion: 2, streamId: ACCEPTOR, peerStreamId: DIALER });
        expect(service.getLinkStates()).toMatchObject([{ peerStreamId: DIALER, status: 'up' }]);
        expect(service.getRefusalCounts()).toEqual(NONE);
    });

    test.each(
        [
            ['a certificate another authority issued', 'wrong-authority', (nonce: string) => identityOf(rogueTls).prove(subjectOf(nonce))],
            ['text that is no certificate', 'not-a-certificate', (nonce: string) => ({ ...honest(nonce), certificate: 'bm90IGEgY2VydGlmaWNhdGU=' })],
            ['a certificate with one bit changed', 'wrong-authority', (nonce: string) => {
                const { certificate, signature } = honest(nonce);
                const bytes = Buffer.from(certificate, 'base64');
                bytes[bytes.length - 80] = bytes[bytes.length - 80]! ^ 1;
                return { certificate: bytes.toString('base64'), signature };
            }],
            ['a proof made as another stream id', 'bad-signature', (nonce: string) => identityOf(hostTls).prove(subjectOf(nonce, OTHER))],
            ['another host\'s certificate with a proof of its own key', 'bad-signature', (nonce: string) => ({
                certificate: identityOf(otherHostTls, '10.9.9.9').prove(subjectOf(nonce)).certificate,
                signature: honest(nonce).signature
            })]
        ] as const
    )('refuses %s, and counts it as %s', async (_name, cause, toCredential) => {
        const { port, service } = await startAcceptor();
        const dialed = await dial(port);
        await claim(dialed, toCredential);

        expect(await dialed.closed).toBe(REFUSED);
        expect(service.getLinkStates()).toMatchObject([{ status: 'down', reason: 'identity-refused' }]);
        expect(service.getRefusalCounts()).toEqual({ ...NONE, 'proof-refused': 1 });
        expect(service.getProofRefusalCounts()).toEqual({ ...NO_PROOF_REFUSALS, [cause]: 1 });
    });

    test.each(
        [
            ['after its last day', 'expired', 3 * DAY_MS],
            ['before its first day', 'not-yet-valid', -DAY_MS]
        ] as const
    )('refuses a certificate %s, by the accepting end\'s clock, and counts it as %s', async (_name, cause, clockOffsetMs) => {
        const { port, service, clock } = await startAcceptor();
        clock.offsetMs = clockOffsetMs;
        const dialed = await dial(port);
        await claim(dialed, honest);

        expect(await dialed.closed).toBe(REFUSED);
        expect(service.getRefusalCounts()).toEqual({ ...NONE, 'proof-refused': 1 });
        expect(service.getProofRefusalCounts()).toEqual({ ...NO_PROOF_REFUSALS, [cause]: 1 });
    });

    test('refuses a proof replayed from an earlier connection', async () => {
        const { port, service } = await startAcceptor();
        let recorded: ReplicaLinkCredential | undefined;
        const first = await dial(port);
        await claim(first, (nonce) => recorded = honest(nonce));
        await first.next('hello');

        const second = await dial(port);
        await claim(second, () => recorded!);

        expect(await second.closed).toBe(REFUSED);
        expect(service.getLinkStates()).toMatchObject([{ status: 'up' }]);
        expect(service.getRefusalCounts()).toEqual({ ...NONE, 'proof-refused': 1 });
    });

    test('refuses a host of the fleet whose certificate does not name the host of the claimed stream id\'s lease row', async () => {
        const { port, service } = await startAcceptor();
        const dialed = await dial(port, otherHostTls);
        await claim(dialed, (nonce) => identityOf(otherHostTls, '10.9.9.9').prove(subjectOf(nonce)));

        expect(await dialed.closed).toBe(REFUSED);
        expect(service.getRefusalCounts()).toEqual({ ...NONE, 'verifier-refused': 1 });
    });

    test('refuses a stream id it was not told about, which holds no valid lease, without a challenge', async () => {
        const { port, service } = await startAcceptor();
        const dialed = await dial(port);
        dialed.send(helloAs('00000000-0000-4000-8000-000000000001'));

        expect(await dialed.closed).toBe(REFUSED);
        expect(dialed.frames).toEqual([]);
        expect(service.getRefusalCounts()).toEqual({ ...NONE, 'unknown-peer': 1 });
    });

    test('closes as silent a connection whose proof never comes, at the heartbeat timeout', async () => {
        const { port, service } = await startAcceptor();
        const startedAt = performance.now();
        const dialed = await dial(port);
        dialed.send(helloAs(DIALER));
        await dialed.next('challenge');
        dialed.send({ kind: 'certificate', certificate: honest('unused').certificate });

        expect(await dialed.closed).toBe(SILENT);
        expect(performance.now() - startedAt).toBeGreaterThanOrEqual(REPLICA_LINK_HEARTBEAT_TIMEOUT_MS - 20);
        expect(service.getRefusalCounts()).toEqual({ ...NONE, silent: 1 });
    });

    test('refuses a certificate frame over the frame bound, and counts it', async () => {
        const { port, service } = await startAcceptor();
        const dialed = await dial(port);
        dialed.send(helloAs(DIALER));
        await dialed.next('challenge');
        dialed.send({ kind: 'certificate', certificate: 'c'.repeat(REPLICA_LINK_MAX_FRAME_BYTES) });
        await dialed.closed;

        expect(service.getLinkStates()).toMatchObject([{ status: 'down' }]);
        expect(service.getRefusalCounts()).toEqual({ ...NONE, 'frame-too-large': 1 });
    });
});
