import { createConnection, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { setImmediate as waitForNextTurn } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { NetworkImpairmentStreamRelay } from '@shared-test/network-impairment/network-impairment-stream-relay.ts';
import type { NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';
import type { Either } from '@shared/resilience/Either.ts';

import { createCountingElapsedTimers, type CountingElapsedTimers } from './counting-elapsed-timers.ts';

/** What one side of a connection saw from the other, in order. */
interface StreamObservation {
    readonly chunks: Buffer[];
    /** The elapsed time at which the other side's end arrived, once it has. */
    endedAtMs: number | undefined;
    closed: boolean;
}

/** An upstream server that keeps what each connection sends and leaves the answering to the test. */
interface Upstream {
    readonly server: Server;
    readonly port: number;
    /** By connection, in the order they were accepted. */
    readonly sockets: Socket[];
    readonly observations: StreamObservation[];
}

interface RelayedUpstream {
    readonly relay: NetworkImpairmentStreamRelay;
    readonly timers: CountingElapsedTimers;
    readonly upstream: Upstream;
}

interface Client {
    readonly socket: Socket;
    readonly observation: StreamObservation;
}

const UNIMPAIRED: NetworkImpairment = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 20_261_224
};
const LOOPBACK_ADDRESS = '127.0.0.1';
const SEGMENT_BYTES = 1460;
/** The most one socket read hands the relay, by which a direction may exceed its bound. */
const SOCKET_READ_BYTES = 65_536;
const WAIT = { timeout: 4000, interval: 2 };

const openServers: Server[] = [];
const openSockets: Socket[] = [];
const openRelays: NetworkImpairmentStreamRelay[] = [];

function toRight<Left, Right>(either: Either<Left, Right>): Right {
    return either.fold(
        (left) => {
            throw new Error(`Expected a right, got the left ${JSON.stringify(left)}`);
        },
        (right) => right
    );
}

function observeStream(socket: Socket): StreamObservation {
    const observation: StreamObservation = { chunks: [], endedAtMs: undefined, closed: false };
    socket.on('data', (chunk: Buffer) => observation.chunks.push(chunk));
    socket.once('end', () => {
        observation.endedAtMs = performance.now();
    });
    socket.once('close', () => {
        observation.closed = true;
    });
    socket.on('error', () => {});
    return observation;
}

/** Whether the other side has ended or closed the connection, as this side sees it. */
function hasEnded(observation: StreamObservation): boolean {
    return observation.endedAtMs !== undefined || observation.closed;
}

function countBytes(observation: StreamObservation): number {
    return observation.chunks.reduce((bytes, chunk) => bytes + chunk.length, 0);
}

async function listenOnLoopback(server: Server, port: number): Promise<number> {
    openServers.push(server);
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, LOOPBACK_ADDRESS, resolve);
    });
    return (server.address() as AddressInfo).port;
}

async function openUpstream(): Promise<Upstream> {
    const sockets: Socket[] = [];
    const observations: StreamObservation[] = [];
    // Half-open, so the test decides when the upstream ends its own side.
    const server = createServer({ allowHalfOpen: true }, (socket) => {
        openSockets.push(socket);
        sockets.push(socket);
        observations.push(observeStream(socket));
    });
    return { server, port: await listenOnLoopback(server, 0), sockets, observations };
}

async function openRelayedUpstream(impairment: NetworkImpairment, maxHeldBytes = 262_144): Promise<RelayedUpstream> {
    const upstream = await openUpstream();
    const timers = createCountingElapsedTimers();
    const relay = toRight(
        await NetworkImpairmentStreamRelay.open({
            impairment,
            route: { listenHost: LOOPBACK_ADDRESS, listenPort: 0, upstreamHost: LOOPBACK_ADDRESS, upstreamPort: upstream.port },
            direction: { segmentBytes: SEGMENT_BYTES, maxHeldBytes },
            timers
        })
    );
    openRelays.push(relay);
    return { relay, timers, upstream };
}

/** A client connected through the relay, once the upstream has accepted its connection. */
async function connectClient(relayed: RelayedUpstream): Promise<Client> {
    const acceptedCount = relayed.upstream.sockets.length + 1;
    const socket = createConnection({ host: LOOPBACK_ADDRESS, port: relayed.relay.getListenPort(), allowHalfOpen: true });
    openSockets.push(socket);
    const observation = observeStream(socket);
    await vi.waitFor(() => expect(relayed.upstream.sockets.length).toBe(acceptedCount), WAIT);
    return { socket, observation };
}

function answerEveryChunk(upstream: Upstream): void {
    upstream.server.on('connection', (socket) => socket.on('data', (chunk: Buffer) => socket.write(chunk)));
}

/** Bytes whose every four-byte word is its own index, so a byte lost, repeated or out of place changes them. */
function createCountedBytes(byteCount: number): Buffer {
    const bytes = Buffer.alloc(byteCount);
    for (let offset = 0; offset + 4 <= byteCount; offset += 4) {
        bytes.writeUInt32BE(offset / 4, offset);
    }
    return bytes;
}

async function waitForBytes(observation: StreamObservation, byteCount: number): Promise<void> {
    await vi.waitFor(() => expect(countBytes(observation)).toBeGreaterThanOrEqual(byteCount), WAIT);
}

/** The elapsed milliseconds of one byte to an answering upstream and its answer back, on the test's clock. */
async function measureRoundTripMs(client: Client): Promise<number> {
    const answeredBytes = countBytes(client.observation) + 1;
    const startedAtMs = performance.now();
    client.socket.write('p');
    await waitForBytes(client.observation, answeredBytes);
    return performance.now() - startedAtMs;
}

afterEach(async () => {
    await Promise.all(openRelays.splice(0).map((relay) => relay.close()));
    for (const socket of openSockets.splice(0)) {
        socket.destroy();
    }
    await Promise.all(openServers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

describe('network impairment stream relay', () => {
    it('passes every byte both ways in order and names each connection\'s two links', async () => {
        const relayed = await openRelayedUpstream(UNIMPAIRED);
        answerEveryChunk(relayed.upstream);
        const sent = createCountedBytes(300_000);
        const first = await connectClient(relayed);
        const second = await connectClient(relayed);

        first.socket.write(sent);
        second.socket.write(sent.subarray(0, 5000));
        await waitForBytes(first.observation, sent.length);
        await waitForBytes(second.observation, 5000);
        const counts = relayed.relay.getCounts();

        expect(Buffer.concat(first.observation.chunks).equals(sent)).toBe(true);
        expect(Buffer.concat(relayed.upstream.observations[0]?.chunks ?? []).equals(sent)).toBe(true);
        expect(Buffer.concat(second.observation.chunks).equals(sent.subarray(0, 5000))).toBe(true);
        expect([...counts.byLinkName.keys()].toSorted()).toEqual([
            '1:client>upstream',
            '1:upstream>client',
            '2:client>upstream',
            '2:upstream>client'
        ]);
        expect(counts.byLinkName.get('1:client>upstream')?.released.bytes).toBe(sent.length);
        expect(counts.total.released.bytes).toBe(2 * sent.length + 2 * 5000);
        expect(counts.total.lost.units + counts.total.queueDropped.units).toBe(0);
    });

    it('delays a round trip by the latency each way, and no longer once the impairment is replaced', async () => {
        const latencyMs = 150;
        const relayed = await openRelayedUpstream({ ...UNIMPAIRED, latencyMs });
        answerEveryChunk(relayed.upstream);
        const client = await connectClient(relayed);

        const impairedRoundTripMs = await measureRoundTripMs(client);
        relayed.relay.setImpairment(UNIMPAIRED);
        const unimpairedRoundTripsMs = [
            await measureRoundTripMs(client),
            await measureRoundTripMs(client),
            await measureRoundTripMs(client)
        ];

        expect(impairedRoundTripMs).toBeGreaterThanOrEqual(2 * latencyMs);
        // The best of three, so that one stall of a loaded machine does not read as a latency still applied.
        expect(Math.min(...unimpairedRoundTripsMs)).toBeLessThan(latencyMs / 2);
    });

    it('keeps bytes in order under jitter, and across an impairment replaced while bytes are held', async () => {
        // Long enough that the first half is still held when the test, however late it looks, replaces the impairment.
        const relayed = await openRelayedUpstream({ ...UNIMPAIRED, latencyMs: 400, jitterMs: 40 });
        const client = await connectClient(relayed);
        const sent = createCountedBytes(120_000);

        client.socket.write(sent.subarray(0, 60_000));
        await vi.waitFor(() => expect(relayed.relay.getCounts().total.offered.bytes).toBe(60_000), WAIT);
        const heldBytesBeforeReplacing = relayed.relay.getHeldBytes();
        relayed.relay.setImpairment(UNIMPAIRED);
        client.socket.write(sent.subarray(60_000));
        const upstreamObservation = relayed.upstream.observations[0] as StreamObservation;
        await waitForBytes(upstreamObservation, sent.length);

        expect(heldBytesBeforeReplacing).toBe(60_000);
        expect(Buffer.concat(upstreamObservation.chunks).equals(sent)).toBe(true);
    });

    it('meters bytes at the bandwidth cap and delivers all of them', async () => {
        const bytesPerSecond = 100_000;
        const relayed = await openRelayedUpstream({ ...UNIMPAIRED, bytesPerSecond });
        const client = await connectClient(relayed);
        const sent = createCountedBytes(30_000);
        const upstreamObservation = relayed.upstream.observations[0] as StreamObservation;

        const startedAtMs = performance.now();
        client.socket.write(sent);
        await waitForBytes(upstreamObservation, sent.length);
        const elapsedMs = performance.now() - startedAtMs;

        // The last segment cannot leave a path of this rate sooner, whatever the machine does.
        expect(elapsedMs).toBeGreaterThanOrEqual(((sent.length - SEGMENT_BYTES) * 1000) / bytesPerSecond);
        expect(Buffer.concat(upstreamObservation.chunks).equals(sent)).toBe(true);
    });

    it('fills the sender\'s own buffers behind a cap while holding no more than its bound, then drains', async () => {
        const bytesPerSecond = 500_000;
        const maxHeldBytes = 65_536;
        const relayed = await openRelayedUpstream({ ...UNIMPAIRED, bytesPerSecond }, maxHeldBytes);
        const client = await connectClient(relayed);
        const upstreamObservation = relayed.upstream.observations[0] as StreamObservation;
        const sent = createCountedBytes(16 * 1024 * 1024);

        const startedAtMs = performance.now();
        let everyWriteAccepted = true;
        for (let offset = 0; offset < sent.length; offset += SOCKET_READ_BYTES) {
            everyWriteAccepted = client.socket.write(sent.subarray(offset, offset + SOCKET_READ_BYTES)) && everyWriteAccepted;
        }
        let mostHeldBytes = 0;
        while (performance.now() - startedAtMs < 150) {
            mostHeldBytes = Math.max(mostHeldBytes, relayed.relay.getHeldBytes());
            await waitForNextTurn();
        }
        const deliveredBytesUnderCap = countBytes(upstreamObservation);
        const elapsedSecondsUnderCap = (performance.now() - startedAtMs) / 1000;
        const senderBufferedBytesUnderCap = client.socket.writableLength;

        relayed.relay.setImpairment(UNIMPAIRED);
        await vi.waitFor(() => expect(countBytes(upstreamObservation)).toBe(sent.length), { timeout: 20_000, interval: 5 });
        mostHeldBytes = Math.max(mostHeldBytes, relayed.relay.getHeldBytes());

        expect(everyWriteAccepted).toBe(false);
        // What the kernel's buffers and the relay did not take is still with the sender: megabytes of it.
        expect(senderBufferedBytesUnderCap).toBeGreaterThan(1024 * 1024);
        expect(mostHeldBytes).toBeGreaterThanOrEqual(maxHeldBytes);
        expect(mostHeldBytes).toBeLessThan(maxHeldBytes + SOCKET_READ_BYTES);
        expect(deliveredBytesUnderCap).toBeLessThanOrEqual(bytesPerSecond * elapsedSecondsUnderCap + SEGMENT_BYTES);
        expect(client.socket.writableLength).toBe(0);
        expect(Buffer.concat(upstreamObservation.chunks).equals(sent)).toBe(true);
    }, 30_000);

    it('passes on a half-close behind the bytes held before it, and leaves the other way open', async () => {
        const latencyMs = 100;
        const relayed = await openRelayedUpstream({ ...UNIMPAIRED, latencyMs });
        const client = await connectClient(relayed);
        const upstreamObservation = relayed.upstream.observations[0] as StreamObservation;
        const sent = createCountedBytes(40_000);

        const startedAtMs = performance.now();
        client.socket.end(sent);
        await vi.waitFor(() => expect(upstreamObservation.endedAtMs).toBeDefined(), WAIT);
        const bytesBeforeUpstreamSawTheEnd = countBytes(upstreamObservation);
        relayed.upstream.sockets[0]?.end('answer after the end');
        await vi.waitFor(() => expect(client.observation.endedAtMs).toBeDefined(), WAIT);

        expect(bytesBeforeUpstreamSawTheEnd).toBe(sent.length);
        expect(Buffer.concat(upstreamObservation.chunks).equals(sent)).toBe(true);
        expect((upstreamObservation.endedAtMs ?? 0) - startedAtMs).toBeGreaterThanOrEqual(latencyMs);
        expect(Buffer.concat(client.observation.chunks).toString('utf8')).toBe('answer after the end');
    });

    it('ends the other side when one side closes, after the bytes that side sent before', async () => {
        const latencyMs = 100;
        const relayed = await openRelayedUpstream({ ...UNIMPAIRED, latencyMs });
        const client = await connectClient(relayed);
        const upstreamObservation = relayed.upstream.observations[0] as StreamObservation;
        const sent = createCountedBytes(40_000);

        const startedAtMs = performance.now();
        // Once the kernel has all of it, closing the socket cannot take any of it back.
        await new Promise<void>((resolve) => client.socket.write(sent, () => resolve()));
        client.socket.destroy();
        await vi.waitFor(() => expect(hasEnded(upstreamObservation)).toBe(true), WAIT);

        expect(Buffer.concat(upstreamObservation.chunks).equals(sent)).toBe(true);
        expect(performance.now() - startedAtMs).toBeGreaterThanOrEqual(latencyMs);
        expect(relayed.relay.getHeldBytes()).toBe(0);
    });

    it('closes the client when the upstream refuses the connection', async () => {
        const unused = createServer();
        const unusedPort = await listenOnLoopback(unused, 0);
        await new Promise<void>((resolve) => unused.close(() => resolve()));
        const relay = toRight(
            await NetworkImpairmentStreamRelay.openDefault({
                impairment: UNIMPAIRED,
                route: { listenHost: LOOPBACK_ADDRESS, listenPort: 0, upstreamHost: LOOPBACK_ADDRESS, upstreamPort: unusedPort }
            })
        );
        openRelays.push(relay);

        const socket = createConnection({ host: LOOPBACK_ADDRESS, port: relay.getListenPort() });
        openSockets.push(socket);
        const observation = observeStream(socket);
        await vi.waitFor(() => expect(observation.closed).toBe(true), WAIT);

        expect(countBytes(observation)).toBe(0);
    });

    it('frees its port and its timers and ends its connections when it closes, with bytes still held', async () => {
        const relayed = await openRelayedUpstream({ ...UNIMPAIRED, latencyMs: 60_000 });
        const client = await connectClient(relayed);
        const listenPort = relayed.relay.getListenPort();
        client.socket.write(createCountedBytes(20_000));
        await vi.waitFor(() => expect(relayed.relay.getHeldBytes()).toBe(20_000), WAIT);
        const armedTimerCountWhileHolding = relayed.timers.getArmedTimerCount();

        await relayed.relay.close();
        await vi.waitFor(() => {
            expect(hasEnded(client.observation)).toBe(true);
            expect(hasEnded(relayed.upstream.observations[0] as StreamObservation)).toBe(true);
        }, WAIT);
        const reboundPort = await listenOnLoopback(createServer(), listenPort);

        expect(armedTimerCountWhileHolding).toBeGreaterThan(0);
        expect(relayed.timers.getArmedTimerCount()).toBe(0);
        expect(relayed.relay.getHeldBytes()).toBe(0);
        expect(countBytes(relayed.upstream.observations[0] as StreamObservation)).toBe(0);
        expect(reboundPort).toBe(listenPort);
    });

    it('refuses an impairment a stream cannot apply as a value naming the issue, and keeps the one it had', async () => {
        const relayed = await openRelayedUpstream(UNIMPAIRED);
        answerEveryChunk(relayed.upstream);
        const client = await connectClient(relayed);
        const route = { listenHost: LOOPBACK_ADDRESS, listenPort: 0, upstreamHost: LOOPBACK_ADDRESS, upstreamPort: 1 };

        const atOpen = await NetworkImpairmentStreamRelay.openDefault({ impairment: { ...UNIMPAIRED, lossRatio: 0.1 }, route });
        const afterwards = relayed.relay.setImpairment({ ...UNIMPAIRED, lossRatio: 0.1, queueLimitMs: 200 });
        await measureRoundTripMs(client);

        expect(atOpen.left).toEqual({
            kind: 'impairment-refused',
            issues: ['lossRatio must be 0 on a stream link, which cannot lose a unit']
        });
        expect(afterwards.left).toEqual([
            'lossRatio must be 0 on a stream link, which cannot lose a unit',
            'queueLimitMs must be \'unbounded\' on a stream link, which holds its backlog'
        ]);
        expect(relayed.relay.getCounts().total.released.bytes).toBe(2);
    });

    it('answers why it could not listen when its port is taken', async () => {
        const relayed = await openRelayedUpstream(UNIMPAIRED);

        const second = await NetworkImpairmentStreamRelay.openDefault({
            impairment: UNIMPAIRED,
            route: {
                listenHost: LOOPBACK_ADDRESS,
                listenPort: relayed.relay.getListenPort(),
                upstreamHost: LOOPBACK_ADDRESS,
                upstreamPort: relayed.upstream.port
            }
        });

        expect(second.left?.kind).toBe('listen-failed');
        expect(second.left).toMatchObject({ cause: { code: 'EADDRINUSE' } });
    });
});
