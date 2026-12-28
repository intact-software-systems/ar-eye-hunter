import { createConnection, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { setImmediate as waitForNextTurn, setTimeout as waitForMs } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createNetworkImpairmentLink } from '@shared-test/network-impairment/create-network-impairment-link.ts';
import { computeNetworkImpairmentLinkSeed } from '@shared-test/network-impairment/network-impairment-relay-links.ts';
import { NetworkImpairmentStreamRelay } from '@shared-test/network-impairment/network-impairment-stream-relay.ts';
import type { NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';
import type { Either } from '@shared/resilience/Either.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { createManualTimers, type ManualTimers } from '../../shared/resilience/manual-timers.ts';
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

interface RelayedUpstream<RelayTimers extends Timers> {
    readonly relay: NetworkImpairmentStreamRelay;
    readonly timers: RelayTimers;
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
const SETTLED_TURNS = 5;
/** More than the socket buffers of any machine the suite runs on hold between two loopback sockets. */
const BACKPRESSURE_MAX_BYTES = 512 * 1024 * 1024;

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

function openRelayedUpstream(
    impairment: NetworkImpairment,
    maxHeldBytes = 262_144
): Promise<RelayedUpstream<CountingElapsedTimers>> {
    return openRelayedUpstreamOn(createCountingElapsedTimers(), impairment, maxHeldBytes);
}

/** The relay reads a clock that moves only when the test moves it; the sockets are real. */
function openRelayedUpstreamOnManualClock(impairment: NetworkImpairment): Promise<RelayedUpstream<ManualTimers>> {
    return openRelayedUpstreamOn(createManualTimers(0), impairment, 262_144);
}

async function openRelayedUpstreamOn<RelayTimers extends Timers>(
    timers: RelayTimers,
    impairment: NetworkImpairment,
    maxHeldBytes: number
): Promise<RelayedUpstream<RelayTimers>> {
    const upstream = await openUpstream();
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
function connectClient(relayed: RelayedUpstream<Timers>): Promise<Client> {
    return connectClientTo(relayed.upstream, relayed.relay.getListenPort());
}

/** A client connected to a port that reaches the upstream, once the upstream has accepted its connection. */
async function connectClientTo(upstream: Upstream, port: number): Promise<Client> {
    const acceptedCount = upstream.sockets.length + 1;
    const socket = createConnection({ host: LOOPBACK_ADDRESS, port, allowHalfOpen: true });
    socket.setNoDelay(true);
    openSockets.push(socket);
    const observation = observeStream(socket);
    await vi.waitFor(() => expect(upstream.sockets.length).toBe(acceptedCount), WAIT);
    return { socket, observation };
}

function answerEveryChunk(upstream: Upstream): void {
    upstream.server.on('connection', (socket) => socket.on('data', (chunk: Buffer) => socket.write(chunk)));
}

/** Bytes whose every four-byte word is its own index, so a byte lost, repeated or out of place changes them. */
function createCountedBytes(byteCount: number): Buffer {
    return createCountedBytesFrom(0, byteCount);
}

/** The part of such bytes that starts at the word `firstWord`. */
function createCountedBytesFrom(firstWord: number, byteCount: number): Buffer {
    const bytes = Buffer.alloc(byteCount);
    for (let offset = 0; offset + 4 <= byteCount; offset += 4) {
        bytes.writeUInt32BE(firstWord + offset / 4, offset);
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

async function measureRoundTripsMs(client: Client, count: number): Promise<readonly number[]> {
    const roundTripsMs: number[] = [];
    for (let measured = 0; measured < count; measured += 1) {
        roundTripsMs.push(await measureRoundTripMs(client));
    }
    return roundTripsMs;
}

/**
 * Writes chunk after chunk until the socket has kept bytes of its own through `SETTLED_TURNS` waits, in each of
 * which the event loop offered them to the kernel again: the kernel's buffers are then full, whatever their size,
 * because nothing reads them. Answers what was written. `maxBytes` ends a run on a machine whose buffers never fill.
 */
async function writeUntilBackpressure(socket: Socket, maxBytes: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let writtenBytes = 0;
    for (let settledTurns = 0; settledTurns < SETTLED_TURNS && writtenBytes < maxBytes;) {
        if (socket.writableLength === 0) {
            const chunk = createCountedBytesFrom(writtenBytes / 4, SOCKET_READ_BYTES);
            chunks.push(chunk);
            writtenBytes += chunk.length;
            socket.write(chunk);
            settledTurns = 0;
        }
        await waitForMs(10);
        settledTurns += socket.writableLength > 0 ? 1 : 0;
    }
    return Buffer.concat(chunks);
}

/** The times the stream link of a direction gives units of these sizes that all arrive at 0, asked of the schedule. */
function computeScheduledReleaseTimesMs(
    impairment: NetworkImpairment,
    sequenceName: string,
    unitSizes: readonly number[]
): readonly number[] {
    const link = toRight(createNetworkImpairmentLink({
        kind: 'stream',
        impairment: { ...impairment, seed: computeNetworkImpairmentLinkSeed(impairment.seed, sequenceName) }
    }));
    return unitSizes.map((sizeBytes) => {
        const decision = link.scheduleUnit({ sizeBytes, arrivalMs: 0 });
        return decision.kind === 'release' ? decision.releaseAtMs : Number.NaN;
    });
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

    it.each(['client', 'upstream'] as const)(
        'passes on a small write of the %s at once when the one before it has not been acknowledged yet',
        async (writer) => {
            // A socket that waits for the acknowledgement of one small write before it sends the next (Nagle's
            // algorithm) meets a receiver that delays that acknowledgement: 40 ms on Linux, 200 ms elsewhere. Chromium
            // and the API both switch the wait off, so a relay that keeps it adds a delay no real path of theirs has.
            const halfBytes = 20;
            const rounds = 15;
            const relayed = await openRelayedUpstream(UNIMPAIRED);
            /** Two halves a millisecond apart, of which the second waits for the first where the wait is on. */
            const writeTwoHalves = async (socket: Socket): Promise<void> => {
                socket.write(Buffer.alloc(halfBytes));
                await waitForMs(1);
                socket.write(Buffer.alloc(halfBytes));
            };
            relayed.upstream.server.on('connection', (socket) => {
                socket.setNoDelay(true);
                let pendingBytes = 0;
                socket.on('data', (chunk: Buffer) => {
                    pendingBytes += chunk.length;
                    if (writer === 'upstream' && chunk.includes('?')) {
                        void writeTwoHalves(socket);
                    }
                    else if (writer === 'client' && pendingBytes % (2 * halfBytes) === 0) {
                        socket.write('!');
                    }
                });
            });
            const throughRelay = await connectClient(relayed);
            const direct = await connectClientTo(relayed.upstream, relayed.upstream.port);
            /** From the first write until the client holds the answer to everything the two halves carried. */
            const measureExchangeMs = async (client: Client): Promise<number> => {
                const answeredBytes = countBytes(client.observation) + (writer === 'upstream' ? 2 * halfBytes : 1);
                const startedAtMs = performance.now();
                if (writer === 'upstream') {
                    client.socket.write('?');
                }
                else {
                    await writeTwoHalves(client.socket);
                }
                await waitForBytes(client.observation, answeredBytes);
                const exchangeMs = performance.now() - startedAtMs;
                if (writer === 'upstream') {
                    // Linux delays acknowledgements only on a socket that sends soon after it receives.
                    client.socket.write('.');
                }
                return exchangeMs;
            };

            const addedByRelayMs: number[] = [];
            for (let round = 0; round < rounds; round += 1) {
                const directMs = await measureExchangeMs(direct);
                addedByRelayMs.push(await measureExchangeMs(throughRelay) - directMs);
                // Past the delayed acknowledgement, so every round starts with nothing unacknowledged.
                await waitForMs(60);
            }

            // Each pair runs back to back, so a slow machine slows both: the median of what the relay adds is near
            // zero without the wait and 40 ms or more with it.
            expect(addedByRelayMs.toSorted((left, right) => left - right)[(rounds - 1) / 2]).toBeLessThan(20);
        }
    );

    it('delays a round trip by the latency each way, and no longer once the impairment is replaced', async () => {
        const latencyMs = 150;
        const relayed = await openRelayedUpstream({ ...UNIMPAIRED, latencyMs });
        answerEveryChunk(relayed.upstream);
        const client = await connectClient(relayed);

        const impairedRoundTripMs = await measureRoundTripMs(client);
        relayed.relay.setImpairment(UNIMPAIRED);
        const unimpairedRoundTripsMs = await measureRoundTripsMs(client, 5);

        // The relay never writes a byte before its time, so no round trip is shorter, whatever the machine does.
        expect(impairedRoundTripMs).toBeGreaterThanOrEqual(2 * latencyMs);
        // Under the latency the least would be twice it; the best of five on a stalling machine stays far below once.
        expect(Math.min(...unimpairedRoundTripsMs)).toBeLessThan(latencyMs);
    });

    it('gives every connection its direction\'s one sequence from the beginning, whatever its place among the connections', async () => {
        const impairment = { ...UNIMPAIRED, jitterMs: 50 };
        const chunkBytes = 100;
        const chunkCount = 24;
        const relayed = await openRelayedUpstreamOnManualClock(impairment);
        const clients = [await connectClient(relayed), await connectClient(relayed)];
        // A stream's bytes never overtake, so several chunks share the time of the latest before them.
        const releaseTimesMs = computeScheduledReleaseTimesMs(
            impairment,
            'client>upstream',
            Array.from({ length: chunkCount }, () => chunkBytes)
        );
        const distinctReleaseTimesMs = [...new Set(releaseTimesMs)];
        const dueBytesAtEachReleaseTime = distinctReleaseTimesMs
            .map((releaseAtMs) => chunkBytes * releaseTimesMs.filter((timeMs) => timeMs <= releaseAtMs).length);

        // The clock stands still, so each chunk is one unit that arrives at 0 and leaves at the seed's time.
        for (let chunk = 1; chunk <= chunkCount; chunk += 1) {
            clients.forEach((client) => client.socket.write(Buffer.alloc(chunkBytes, chunk)));
            await vi.waitFor(() => expect(relayed.relay.getCounts().total.offered.units).toBe(2 * chunk), WAIT);
        }
        const deliveredAtEachReleaseTime: number[][] = [];
        for (const [index, releaseAtMs] of distinctReleaseTimesMs.entries()) {
            await relayed.timers.advanceTo(releaseAtMs);
            const dueBytes = dueBytesAtEachReleaseTime[index] ?? 0;
            await Promise.all(relayed.upstream.observations.map((observation) => waitForBytes(observation, dueBytes)));
            deliveredAtEachReleaseTime.push(relayed.upstream.observations.map(countBytes));
        }

        expect(distinctReleaseTimesMs.length).toBeGreaterThan(1);
        expect(deliveredAtEachReleaseTime).toEqual(dueBytesAtEachReleaseTime.map((dueBytes) => [dueBytes, dueBytes]));
        expect([...relayed.relay.getCounts().byLinkName.keys()].toSorted()).toEqual([
            '1:client>upstream',
            '2:client>upstream'
        ]);
    });
    it('keeps bytes in order under jitter', async () => {
        const jitterMs = 40;
        const relayed = await openRelayedUpstreamOnManualClock({ ...UNIMPAIRED, jitterMs });
        const client = await connectClient(relayed);
        const upstreamObservation = relayed.upstream.observations[0] as StreamObservation;
        const sent = createCountedBytes(120_000);

        // The clock stands still, so every segment arrives at 0 and none leaves before the test moves the clock.
        client.socket.write(sent);
        await vi.waitFor(() => expect(relayed.relay.getCounts().total.offered.bytes).toBe(sent.length), WAIT);
        const heldBeforeAnyTime = relayed.relay.getHeldBytes();
        await relayed.timers.advance(jitterMs);
        await waitForBytes(upstreamObservation, sent.length);

        expect(heldBeforeAnyTime).toBe(sent.length);
        expect(Buffer.concat(upstreamObservation.chunks).equals(sent)).toBe(true);
    });
    it('writes a backlog held behind a cap at once, in order, when the cap is lifted', async () => {
        const bytesPerSecond = 1000;
        // Two hundred seconds of backlog: no test waits that long, so what arrives was let go by the replacement.
        const relayed = await openRelayedUpstream({ ...UNIMPAIRED, bytesPerSecond });
        const client = await connectClient(relayed);
        const upstreamObservation = relayed.upstream.observations[0] as StreamObservation;
        const sent = createCountedBytes(200_000);

        const startedAtMs = performance.now();
        client.socket.write(sent);
        await vi.waitFor(() => expect(relayed.relay.getCounts().total.offered.bytes).toBe(sent.length), WAIT);
        const deliveredUnderCap = countBytes(upstreamObservation);
        const elapsedSecondsUnderCap = (performance.now() - startedAtMs) / 1000;
        relayed.relay.setImpairment(UNIMPAIRED);
        await waitForBytes(upstreamObservation, sent.length);

        expect(deliveredUnderCap).toBeLessThanOrEqual(bytesPerSecond * elapsedSecondsUnderCap + SEGMENT_BYTES);
        expect(Buffer.concat(upstreamObservation.chunks).equals(sent)).toBe(true);
        expect(relayed.relay.getHeldBytes()).toBe(0);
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

    it('holds no more than its bound behind a cap, never passes bytes faster than the cap, and delivers all of them', async () => {
        const bytesPerSecond = 2_000_000;
        const maxHeldBytes = 65_536;
        const relayed = await openRelayedUpstream({ ...UNIMPAIRED, bytesPerSecond }, maxHeldBytes);
        const client = await connectClient(relayed);
        const upstreamObservation = relayed.upstream.observations[0] as StreamObservation;
        const sent = createCountedBytes(2_000_000);

        const startedAtMs = performance.now();
        client.socket.write(sent);
        let mostHeldBytes = 0;
        let mostBytesAheadOfCap = -Infinity;
        while (countBytes(upstreamObservation) < sent.length) {
            mostHeldBytes = Math.max(mostHeldBytes, relayed.relay.getHeldBytes());
            const deliveredBytes = countBytes(upstreamObservation);
            const capBytes = (bytesPerSecond * (performance.now() - startedAtMs)) / 1000;
            mostBytesAheadOfCap = Math.max(mostBytesAheadOfCap, deliveredBytes - capBytes);
            await waitForNextTurn();
        }
        const elapsedMs = performance.now() - startedAtMs;

        // Whatever the kernel's buffers hold, the relay reads no further once it holds its bound.
        expect(mostHeldBytes).toBeGreaterThanOrEqual(maxHeldBytes);
        expect(mostHeldBytes).toBeLessThan(maxHeldBytes + SOCKET_READ_BYTES);
        expect(mostBytesAheadOfCap).toBeLessThanOrEqual(SEGMENT_BYTES);
        expect(elapsedMs).toBeGreaterThanOrEqual(((sent.length - SEGMENT_BYTES) * 1000) / bytesPerSecond);
        expect(Buffer.concat(upstreamObservation.chunks).equals(sent)).toBe(true);
    }, 30_000);

    it('passes nothing while stalled and pushes back on the writer, then delivers every byte once the stall ends', async () => {
        const maxHeldBytes = 65_536;
        const relayed = await openRelayedUpstream(UNIMPAIRED, maxHeldBytes);
        const client = await connectClient(relayed);
        const upstreamObservation = relayed.upstream.observations[0] as StreamObservation;

        relayed.relay.stall();
        const sent = await writeUntilBackpressure(client.socket, BACKPRESSURE_MAX_BYTES);
        const senderBufferedBytesWhileStalled = client.socket.writableLength;
        const deliveredWhileStalled = countBytes(upstreamObservation);
        const heldWhileStalled = relayed.relay.getHeldBytes();
        const offeredWhileStalled = relayed.relay.getCounts().total.offered.bytes;
        relayed.relay.setImpairment(UNIMPAIRED);
        await vi.waitFor(() => expect(countBytes(upstreamObservation)).toBe(sent.length), { timeout: 20_000, interval: 5 });

        expect(senderBufferedBytesWhileStalled).toBeGreaterThan(0);
        expect(deliveredWhileStalled).toBe(0);
        expect(offeredWhileStalled).toBe(0);
        expect(heldWhileStalled).toBeGreaterThanOrEqual(maxHeldBytes);
        expect(heldWhileStalled).toBeLessThan(maxHeldBytes + SOCKET_READ_BYTES);
        expect(Buffer.concat(upstreamObservation.chunks).equals(sent)).toBe(true);
        await vi.waitFor(() => expect(client.socket.writableLength).toBe(0), WAIT);
    }, 60_000);

    it('holds the bytes of a connection accepted during a stall, and its end behind them, until the stall ends', async () => {
        const relayed = await openRelayedUpstream(UNIMPAIRED);
        relayed.relay.stall();
        const client = await connectClient(relayed);
        const upstreamObservation = relayed.upstream.observations[0] as StreamObservation;
        const sent = createCountedBytes(20_000);

        client.socket.end(sent);
        await vi.waitFor(() => expect(relayed.relay.getHeldBytes()).toBe(sent.length), WAIT);
        const stalled = { deliveredBytes: countBytes(upstreamObservation), ended: hasEnded(upstreamObservation) };
        relayed.relay.setImpairment(UNIMPAIRED);
        await vi.waitFor(() => expect(upstreamObservation.endedAtMs).toBeDefined(), WAIT);

        expect(stalled).toEqual({ deliveredBytes: 0, ended: false });
        expect(Buffer.concat(upstreamObservation.chunks).equals(sent)).toBe(true);
    });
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

    it('delivers what the upstream sent before it closed, then ends the client', async () => {
        const latencyMs = 100;
        const relayed = await openRelayedUpstream({ ...UNIMPAIRED, latencyMs });
        const client = await connectClient(relayed);
        const sent = createCountedBytes(40_000);

        const startedAtMs = performance.now();
        // Once the kernel has all of it, closing the socket cannot take any of it back.
        await new Promise<void>((resolve) => relayed.upstream.sockets[0]?.write(sent, () => resolve()));
        relayed.upstream.sockets[0]?.destroy();
        await vi.waitFor(() => expect(hasEnded(client.observation)).toBe(true), WAIT);

        const elapsedMs = performance.now() - startedAtMs;
        // The upstream's close reads as its end of the stream, so the connection is over once the client ends too.
        client.socket.end();

        expect(Buffer.concat(client.observation.chunks).equals(sent)).toBe(true);
        expect(elapsedMs).toBeGreaterThanOrEqual(latencyMs);
        await vi.waitFor(() => expect(relayed.relay.getCounts().byLinkName.size).toBe(0), WAIT);
        expect(relayed.relay.getHeldBytes()).toBe(0);
        expect(relayed.timers.getArmedTimerCount()).toBe(0);
    });

    it.each(['client', 'upstream'] as const)(
        'closes the other side when the %s resets the connection, and keeps nothing of it',
        async (resetting) => {
            const relayed = await openRelayedUpstream({ ...UNIMPAIRED, latencyMs: 60_000 });
            const client = await connectClient(relayed);
            const upstreamSocket = relayed.upstream.sockets[0] as Socket;
            const upstreamObservation = relayed.upstream.observations[0] as StreamObservation;
            client.socket.write(createCountedBytes(20_000));
            upstreamSocket.write(createCountedBytes(10_000));
            await vi.waitFor(() => expect(relayed.relay.getHeldBytes()).toBe(30_000), WAIT);

            (resetting === 'client' ? client.socket : upstreamSocket).resetAndDestroy();
            // What the other side had sent is held for a minute; replacing the impairment lets the end reach it.
            relayed.relay.setImpairment(UNIMPAIRED);
            await vi.waitFor(() => {
                expect(hasEnded(client.observation)).toBe(true);
                expect(hasEnded(upstreamObservation)).toBe(true);
                expect(relayed.relay.getCounts().byLinkName.size).toBe(0);
            }, WAIT);

            expect(relayed.relay.getHeldBytes()).toBe(0);
            expect(relayed.timers.getArmedTimerCount()).toBe(0);
        }
    );

    it('closes at once while the upstream has not answered a connection yet', async () => {
        const timers = createCountingElapsedTimers();
        // An address of the documentation range (RFC 5737): where the machine routes it, nothing answers and the
        // connection stays on its way; where the machine has no route to it, it is refused at once.
        const relay = toRight(
            await NetworkImpairmentStreamRelay.open({
                impairment: UNIMPAIRED,
                route: { listenHost: LOOPBACK_ADDRESS, listenPort: 0, upstreamHost: '192.0.2.1', upstreamPort: 9 },
                direction: { segmentBytes: SEGMENT_BYTES, maxHeldBytes: 262_144 },
                timers
            })
        );
        openRelays.push(relay);
        const listenPort = relay.getListenPort();
        const socket = createConnection({ host: LOOPBACK_ADDRESS, port: listenPort });
        openSockets.push(socket);
        const observation = observeStream(socket);
        await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
        socket.write('held while the upstream connects');
        await waitForNextTurn();

        await relay.close();
        await vi.waitFor(() => expect(observation.closed).toBe(true), WAIT);
        const reboundPort = await listenOnLoopback(createServer(), listenPort);

        expect(reboundPort).toBe(listenPort);
        expect(relay.getHeldBytes()).toBe(0);
        expect(timers.getArmedTimerCount()).toBe(0);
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
