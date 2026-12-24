import { createSocket, type Socket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { setImmediate as waitForNextTurn } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createNetworkImpairmentLink } from '@shared-test/network-impairment/create-network-impairment-link.ts';
import { NetworkImpairmentDatagramRelay } from '@shared-test/network-impairment/network-impairment-datagram-relay.ts';
import { computeNetworkImpairmentLinkSeed } from '@shared-test/network-impairment/network-impairment-relay-links.ts';
import type { NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';
import type { Either } from '@shared/resilience/Either.ts';

import { createCountingElapsedTimers, type CountingElapsedTimers } from './counting-elapsed-timers.ts';

interface ReceivedPacket {
    readonly text: string;
    readonly fromPort: number;
}

/** A plain UDP socket on the loopback address, as a browser's ICE host candidate is to the relay. */
interface Peer {
    readonly socket: Socket;
    readonly port: number;
    readonly received: ReceivedPacket[];
}

/** Two named peers that each know only the other's stand-in port. */
interface RelayedPair {
    readonly relay: NetworkImpairmentDatagramRelay;
    readonly timers: CountingElapsedTimers;
    readonly alice: Peer;
    readonly bob: Peer;
    readonly aliceStandInPort: number;
    readonly bobStandInPort: number;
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
const ALICE = { realHost: LOOPBACK_ADDRESS, endpointName: 'alice' };
const BOB = { realHost: LOOPBACK_ADDRESS, endpointName: 'bob' };
/** An IPv4 address of this machine other than the loopback address, when it has one. */
const INTERFACE_ADDRESS = Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .find((address) => address.family === 'IPv4' && !address.internal)?.address;
/** Few enough that a receiving socket's buffer holds them all while the sender keeps the turn. */
const PACKETS_PER_TURN = 20;

const openSockets: Socket[] = [];
const openRelays: NetworkImpairmentDatagramRelay[] = [];

function toRight<Left, Right>(either: Either<Left, Right>): Right {
    return either.fold(
        (left) => {
            throw new Error(`Expected a right, got the left ${JSON.stringify(left)}`);
        },
        (right) => right
    );
}

async function bindSocket(port: number, address: string): Promise<Socket> {
    const socket = createSocket('udp4');
    openSockets.push(socket);
    await new Promise<void>((resolve, reject) => {
        socket.once('error', reject);
        socket.bind(port, address, resolve);
    });
    return socket;
}

function bindLoopbackSocket(port: number): Promise<Socket> {
    return bindSocket(port, LOOPBACK_ADDRESS);
}

function openPeer(): Promise<Peer> {
    return openPeerAt(LOOPBACK_ADDRESS);
}

async function openPeerAt(address: string): Promise<Peer> {
    const socket = await bindSocket(0, address);
    const received: ReceivedPacket[] = [];
    socket.on('message', (packet, sender) => received.push({ text: packet.toString('utf8'), fromPort: sender.port }));
    return { socket, port: socket.address().port, received };
}

async function openRelayedPair(impairment: NetworkImpairment): Promise<RelayedPair> {
    const timers = createCountingElapsedTimers();
    const relay = toRight(NetworkImpairmentDatagramRelay.create({ impairment, timers }));
    openRelays.push(relay);
    const alice = await openPeer();
    const bob = await openPeer();
    return {
        relay,
        timers,
        alice,
        bob,
        aliceStandInPort: toRight(await relay.openStandIn({ ...ALICE, realPort: alice.port })),
        bobStandInPort: toRight(await relay.openStandIn({ ...BOB, realPort: bob.port }))
    };
}

function sendText(from: Peer, toPort: number, text: string): void {
    from.socket.send(text, toPort, LOOPBACK_ADDRESS);
}

/** Sends the numbers below `count` as text, in order, a few each turn so that no socket buffer overflows. */
async function sendNumberedPackets(from: Peer, toPort: number, count: number): Promise<void> {
    for (let number = 0; number < count; number += 1) {
        sendText(from, toPort, String(number));
        if (number % PACKETS_PER_TURN === PACKETS_PER_TURN - 1) {
            await waitForNextTurn();
        }
    }
}

async function waitForReceivedCount(peer: Peer, count: number): Promise<void> {
    await vi.waitFor(() => expect(peer.received.length).toBeGreaterThanOrEqual(count), { timeout: 4000, interval: 2 });
}

function toNumbers(received: readonly ReceivedPacket[]): readonly number[] {
    return received.map((packet) => Number(packet.text));
}

/** The elapsed milliseconds of one packet from alice to bob's stand-in and bob's answer back, on the test's clock. */
async function measureRoundTripMs(pair: RelayedPair): Promise<number> {
    const answeredCount = pair.alice.received.length + 1;
    const startedAtMs = performance.now();
    sendText(pair.alice, pair.bobStandInPort, 'ping');
    await waitForReceivedCount(pair.alice, answeredCount);
    return performance.now() - startedAtMs;
}

function answerEveryPacket(peer: Peer): void {
    peer.socket.on('message', (packet, sender) => peer.socket.send(packet, sender.port, LOOPBACK_ADDRESS));
}

/**
 * Which numbered packets from alice to bob the seed loses. The schedule is asked directly, through none of the
 * relay's sockets, timers or link bookkeeping: what the relay adds, and what this checks, is that it offers each
 * packet once, in order, to the link of that name and does to the real packet what the schedule decided.
 */
function computeScheduledLossNumbers(impairment: NetworkImpairment, count: number): readonly number[] {
    const link = toRight(createNetworkImpairmentLink({
        kind: 'datagram',
        impairment: { ...impairment, seed: computeNetworkImpairmentLinkSeed(impairment.seed, 'alice>bob') }
    }));
    return Array.from({ length: count }, (_unused, number) => number)
        .filter((number) => link.scheduleUnit({ sizeBytes: String(number).length, arrivalMs: number }).kind === 'drop');
}

async function relayNumberedPackets(impairment: NetworkImpairment, count: number): Promise<RelayedPair> {
    const pair = await openRelayedPair(impairment);
    await sendNumberedPackets(pair.alice, pair.bobStandInPort, count);
    await vi.waitFor(() => {
        expect(pair.relay.getCounts().total.offered.units).toBe(count);
        expect(pair.relay.getHeldPacketCount()).toBe(0);
        expect(pair.bob.received.length).toBe(pair.relay.getCounts().total.released.units);
    }, { timeout: 4000, interval: 2 });
    return pair;
}

afterEach(async () => {
    await Promise.all(openRelays.splice(0).map((relay) => relay.close()));
    await Promise.all(openSockets.splice(0).map((socket) => new Promise<void>((resolve) => socket.close(() => resolve()))));
});

describe('network impairment datagram relay', () => {
    it('passes every packet both ways between peers that know only each other\'s stand-in port', async () => {
        const pair = await openRelayedPair(UNIMPAIRED);

        await sendNumberedPackets(pair.alice, pair.bobStandInPort, 60);
        await sendNumberedPackets(pair.bob, pair.aliceStandInPort, 40);
        await waitForReceivedCount(pair.bob, 60);
        await waitForReceivedCount(pair.alice, 40);

        expect(toNumbers(pair.bob.received)).toEqual(Array.from({ length: 60 }, (_unused, number) => number));
        expect(toNumbers(pair.alice.received)).toEqual(Array.from({ length: 40 }, (_unused, number) => number));
        expect(new Set(pair.bob.received.map((packet) => packet.fromPort))).toEqual(new Set([pair.aliceStandInPort]));
        expect(new Set(pair.alice.received.map((packet) => packet.fromPort))).toEqual(new Set([pair.bobStandInPort]));
        expect(new Set([pair.alice.port, pair.bob.port, pair.aliceStandInPort, pair.bobStandInPort]).size).toBe(4);
        expect(pair.relay.getCounts().byLinkName.get('alice>bob')?.released.units).toBe(60);
        expect(pair.relay.getCounts().byLinkName.get('bob>alice')?.released.units).toBe(40);
    });

    it('gives a port it first sees as a sender a stand-in the receiver can answer to', async () => {
        const pair = await openRelayedPair(UNIMPAIRED);
        const stranger = await openPeer();
        answerEveryPacket(pair.bob);

        sendText(stranger, pair.bobStandInPort, 'hello');
        await waitForReceivedCount(stranger, 1);

        expect(stranger.received).toEqual([{ text: 'hello', fromPort: pair.bobStandInPort }]);
        expect(pair.bob.received).toHaveLength(1);
        expect([pair.aliceStandInPort, pair.bobStandInPort, stranger.port]).not.toContain(pair.bob.received[0]?.fromPort);
        expect([...pair.relay.getCounts().byLinkName.keys()]).toEqual(['first-seen-1>bob', 'bob>first-seen-1']);
    });

    it('delays a round trip by the latency each way, and no longer once the impairment is replaced', async () => {
        const latencyMs = 150;
        const pair = await openRelayedPair({ ...UNIMPAIRED, latencyMs });
        answerEveryPacket(pair.bob);

        const impairedRoundTripMs = await measureRoundTripMs(pair);
        pair.relay.setImpairment(UNIMPAIRED);
        const unimpairedRoundTripsMs = [
            await measureRoundTripMs(pair),
            await measureRoundTripMs(pair),
            await measureRoundTripMs(pair)
        ];

        expect(impairedRoundTripMs).toBeGreaterThanOrEqual(2 * latencyMs);
        // The best of three, so that one stall of a loaded machine does not read as a latency still applied.
        expect(Math.min(...unimpairedRoundTripsMs)).toBeLessThan(latencyMs / 2);
    });

    it('passes on a packet held under a replaced impairment at the time it was given', async () => {
        // Long enough that the packet is still held when the test, however late it looks, replaces the impairment.
        const latencyMs = 400;
        const pair = await openRelayedPair({ ...UNIMPAIRED, latencyMs });

        const sentAtMs = performance.now();
        sendText(pair.alice, pair.bobStandInPort, 'held');
        await vi.waitFor(() => expect(pair.relay.getHeldPacketCount()).toBe(1), { timeout: 4000, interval: 1 });
        pair.relay.setImpairment(UNIMPAIRED);
        sendText(pair.alice, pair.bobStandInPort, 'after');
        await waitForReceivedCount(pair.bob, 2);

        expect(pair.bob.received.map((packet) => packet.text)).toEqual(['after', 'held']);
        expect(performance.now() - sentAtMs).toBeGreaterThanOrEqual(latencyMs);
    });

    it('lets jitter reorder a burst without losing or changing a packet', async () => {
        const pair = await relayNumberedPackets({ ...UNIMPAIRED, jitterMs: 60 }, PACKETS_PER_TURN);
        const sentOrder = Array.from({ length: PACKETS_PER_TURN }, (_unused, number) => number);

        expect(toNumbers(pair.bob.received)).not.toEqual(sentOrder);
        expect(toNumbers(pair.bob.received).toSorted((left, right) => left - right)).toEqual(sentOrder);
    });

    it('loses exactly the packets the seed selects, the same ones in every run and others for another seed', async () => {
        const impairment = { ...UNIMPAIRED, lossRatio: 0.3 };
        const packetCount = 120;
        const scheduledLoss = computeScheduledLossNumbers(impairment, packetCount);
        const scheduledArrival = Array.from({ length: packetCount }, (_unused, number) => number)
            .filter((number) => !scheduledLoss.includes(number));

        const first = await relayNumberedPackets(impairment, packetCount);
        const second = await relayNumberedPackets(impairment, packetCount);
        const otherSeed = await relayNumberedPackets({ ...impairment, seed: 5 }, packetCount);

        expect(scheduledLoss.length).toBeGreaterThan(0);
        expect(toNumbers(first.bob.received)).toEqual(scheduledArrival);
        expect(toNumbers(second.bob.received)).toEqual(scheduledArrival);
        expect(toNumbers(otherSeed.bob.received)).not.toEqual(scheduledArrival);
        expect(first.relay.getCounts().total).toEqual({
            offered: { units: packetCount, bytes: computeNumberedPacketBytes(packetCount, []) },
            released: { units: scheduledArrival.length, bytes: computeNumberedPacketBytes(packetCount, scheduledLoss) },
            lost: { units: scheduledLoss.length, bytes: computeNumberedPacketBytes(packetCount, scheduledArrival) },
            queueDropped: { units: 0, bytes: 0 }
        });
    });

    it('meters a burst at the bandwidth cap and delivers all of it', async () => {
        const bytesPerSecond = 100_000;
        const packet = 'x'.repeat(1000);
        const packetCount = 20;
        const pair = await openRelayedPair({ ...UNIMPAIRED, bytesPerSecond });

        const startedAtMs = performance.now();
        for (let sent = 0; sent < packetCount; sent += 1) {
            sendText(pair.alice, pair.bobStandInPort, packet);
        }
        await waitForReceivedCount(pair.bob, packetCount);
        const elapsedMs = performance.now() - startedAtMs;

        // The last byte cannot leave a path of this rate sooner, whatever the machine does.
        expect(elapsedMs).toBeGreaterThanOrEqual(((packetCount - 1) * packet.length * 1000) / bytesPerSecond);
        expect(pair.bob.received.every((received) => received.text === packet)).toBe(true);
        expect(pair.bob.received).toHaveLength(packetCount);
    });

    it('drops the tail of a burst that would wait behind the cap beyond the queue limit, and counts it', async () => {
        const packet = 'x'.repeat(1000);
        const packetCount = 20;
        // Each packet takes a little over 10 ms, so the sixth still starts within 55 ms of arriving, however the
        // burst is spread, and the seventh does not when it arrives with the first.
        const pair = await openRelayedPair({ ...UNIMPAIRED, bytesPerSecond: 100_000, queueLimitMs: 55 });

        for (let number = 0; number < packetCount; number += 1) {
            sendText(pair.alice, pair.bobStandInPort, `${number}:${packet}`);
        }
        await vi.waitFor(() => {
            expect(pair.relay.getCounts().total.offered.units).toBe(packetCount);
            expect(pair.bob.received.length).toBe(pair.relay.getCounts().total.released.units);
        }, { timeout: 4000, interval: 2 });
        const counts = pair.relay.getCounts().total;
        const receivedNumbers = pair.bob.received.map((received) => Number(received.text.split(':')[0]));

        expect(receivedNumbers.slice(0, 6)).toEqual([0, 1, 2, 3, 4, 5]);
        expect(counts.queueDropped.units).toBeGreaterThan(0);
        expect(counts.queueDropped.units + counts.released.units).toBe(packetCount);
        expect(counts.lost.units).toBe(0);
        expect(receivedNumbers).toEqual(receivedNumbers.toSorted((left, right) => left - right));
    });

    it('frees every stand-in port and timer when it closes, with packets still held', async () => {
        const pair = await openRelayedPair({ ...UNIMPAIRED, latencyMs: 60_000 });
        await sendNumberedPackets(pair.alice, pair.bobStandInPort, 5);
        await vi.waitFor(() => expect(pair.relay.getHeldPacketCount()).toBe(5), { timeout: 4000, interval: 1 });
        const armedTimerCountWhileHolding = pair.timers.getArmedTimerCount();

        await pair.relay.close();
        const afterClose = await pair.relay.openStandIn({ ...ALICE, realPort: pair.alice.port });
        await bindLoopbackSocket(pair.aliceStandInPort);
        await bindLoopbackSocket(pair.bobStandInPort);

        expect(armedTimerCountWhileHolding).toBeGreaterThan(0);
        expect(pair.timers.getArmedTimerCount()).toBe(0);
        expect(pair.relay.getHeldPacketCount()).toBe(0);
        expect(pair.bob.received).toEqual([]);
        expect(afterClose.left).toEqual({ kind: 'relay-closed' });
    });

    it('answers the same stand-in port for a port it already stands in for, and refuses a name twice', async () => {
        const pair = await openRelayedPair(UNIMPAIRED);
        const carol = await openPeer();

        const again = await pair.relay.openStandIn({ ...ALICE, realPort: pair.alice.port });
        const sameName = await pair.relay.openStandIn({ ...BOB, realPort: carol.port });

        expect(again.right).toBe(pair.aliceStandInPort);
        expect(sameName.left).toEqual({ kind: 'endpoint-name-in-use', endpointName: 'bob', realPort: pair.bob.port });
    });

    it.skipIf(INTERFACE_ADDRESS === undefined)(
        'passes packets both ways to and from an endpoint bound to an interface address, which the loopback address does not reach',
        async () => {
            const interfaceAddress = INTERFACE_ADDRESS ?? '';
            const relay = toRight(NetworkImpairmentDatagramRelay.createDefault(UNIMPAIRED));
            openRelays.push(relay);
            const alice = await openPeer();
            const bob = await openPeerAt(interfaceAddress);
            const aliceStandInPort = toRight(await relay.openStandIn({ ...ALICE, realPort: alice.port }));
            const bobStandInPort = toRight(
                await relay.openStandIn({ realHost: interfaceAddress, realPort: bob.port, endpointName: 'bob' })
            );
            answerEveryPacket(bob);

            sendText(alice, bob.port, 'to the loopback address');
            sendText(alice, bobStandInPort, 'to the stand-in');
            await waitForReceivedCount(alice, 1);

            expect(bob.received).toEqual([{ text: 'to the stand-in', fromPort: aliceStandInPort }]);
            expect(alice.received).toEqual([{ text: 'to the stand-in', fromPort: bobStandInPort }]);
            expect([...relay.getCounts().byLinkName.keys()]).toEqual(['alice>bob', 'bob>alice']);
        }
    );

    it('refuses to stand in for an endpoint whose address is not an IPv4 address', async () => {
        const pair = await openRelayedPair(UNIMPAIRED);
        const carol = await openPeer();

        const named = await pair.relay.openStandIn({ realHost: 'carol.local', realPort: carol.port, endpointName: 'carol' });
        const sixth = await pair.relay.openStandIn({ realHost: '::1', realPort: carol.port, endpointName: 'carol' });

        expect(named.left).toEqual({ kind: 'real-host-not-ipv4', realHost: 'carol.local' });
        expect(sixth.left).toEqual({ kind: 'real-host-not-ipv4', realHost: '::1' });
    });

    it('refuses an impairment that cannot be applied, at creation and afterwards, naming every issue', async () => {
        const pair = await openRelayedPair(UNIMPAIRED);

        const atCreation = NetworkImpairmentDatagramRelay.createDefault({ ...UNIMPAIRED, lossRatio: 1 });
        const afterwards = pair.relay.setImpairment({ ...UNIMPAIRED, latencyMs: -5, bytesPerSecond: 0 });
        await sendNumberedPackets(pair.alice, pair.bobStandInPort, 3);
        await waitForReceivedCount(pair.bob, 3);

        expect(atCreation.left).toEqual(['lossRatio must be a number from 0 to below 1']);
        expect(afterwards.left).toEqual([
            'latencyMs must be a number of milliseconds, 0 or more',
            'bytesPerSecond must be a number above 0 or \'uncapped\''
        ]);
        expect(toNumbers(pair.bob.received)).toEqual([0, 1, 2]);
    });
});

/** The bytes of the numbers below `count` as text, without those listed. */
function computeNumberedPacketBytes(count: number, without: readonly number[]): number {
    return Array.from({ length: count }, (_unused, number) => number)
        .filter((number) => !without.includes(number))
        .reduce((bytes, number) => bytes + String(number).length, 0);
}
