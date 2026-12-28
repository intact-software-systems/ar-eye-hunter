import { createSocket, type Socket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { setImmediate as waitForNextTurn } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createNetworkImpairmentLink } from '@shared-test/network-impairment/create-network-impairment-link.ts';
import { NetworkImpairmentDatagramRelay } from '@shared-test/network-impairment/network-impairment-datagram-relay.ts';
import { computeNetworkImpairmentLinkSeed } from '@shared-test/network-impairment/network-impairment-relay-links.ts';
import type { NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';
import type { Either } from '@shared/resilience/Either.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { createManualTimers, type ManualTimers } from '../../shared/resilience/manual-timers.ts';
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

/** Two owned peers that each know only the other's stand-in port. */
interface RelayedPair<RelayTimers extends Timers> {
    readonly relay: NetworkImpairmentDatagramRelay;
    readonly timers: RelayTimers;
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
const ALICE = { realHost: LOOPBACK_ADDRESS, ownerLabel: 'alice' };
const BOB = { realHost: LOOPBACK_ADDRESS, ownerLabel: 'bob' };
/** Longer than any test: a wait of this length ends only when the port is named. */
const WAIT_THAT_DOES_NOT_PASS_MS = 600_000;
/** An IPv4 address of this machine other than the loopback address, when it has one. */
const INTERFACE_ADDRESS = Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .find((address) => address.family === 'IPv4' && !address.internal)?.address;
/** Few enough that a receiving socket's buffer holds them all while the sender keeps the turn. */
const PACKETS_PER_TURN = 20;
const WAIT = { timeout: 4000, interval: 2 };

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

function openRelayedPair(
    impairment: NetworkImpairment,
    ownerWaitMs = WAIT_THAT_DOES_NOT_PASS_MS
): Promise<RelayedPair<CountingElapsedTimers>> {
    return openRelayedPairOn(createCountingElapsedTimers(), impairment, ownerWaitMs);
}

/** The relay reads a clock that moves only when the test moves it; the sockets are real. */
function openRelayedPairOnManualClock(impairment: NetworkImpairment): Promise<RelayedPair<ManualTimers>> {
    return openRelayedPairOn(createManualTimers(0), impairment, WAIT_THAT_DOES_NOT_PASS_MS);
}

async function openRelayedPairOn<RelayTimers extends Timers>(
    timers: RelayTimers,
    impairment: NetworkImpairment,
    ownerWaitMs: number
): Promise<RelayedPair<RelayTimers>> {
    const relay = toRight(NetworkImpairmentDatagramRelay.create({ impairment, timers, ownerWaitMs }));
    openRelays.push(relay);
    const alice = await openPeer();
    const bob = await openPeer();
    return {
        relay,
        timers,
        alice,
        bob,
        aliceStandInPort: toRight(await relay.openStandIn({ ...ALICE, realPort: alice.port })).standInPort,
        bobStandInPort: toRight(await relay.openStandIn({ ...BOB, realPort: bob.port })).standInPort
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
async function measureRoundTripMs(pair: RelayedPair<Timers>): Promise<number> {
    const answeredCount = pair.alice.received.length + 1;
    const startedAtMs = performance.now();
    sendText(pair.alice, pair.bobStandInPort, 'ping');
    await waitForReceivedCount(pair.alice, answeredCount);
    return performance.now() - startedAtMs;
}

async function measureRoundTripsMs(pair: RelayedPair<Timers>, count: number): Promise<readonly number[]> {
    const roundTripsMs: number[] = [];
    for (let measured = 0; measured < count; measured += 1) {
        roundTripsMs.push(await measureRoundTripMs(pair));
    }
    return roundTripsMs;
}

function toNumbersBelow(count: number): readonly number[] {
    return Array.from({ length: count }, (_unused, number) => number);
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
        impairment: { ...impairment, seed: computeNetworkImpairmentLinkSeed(impairment.seed, 'alice>bob#1') }
    }));
    return toNumbersBelow(count)
        .filter((number) => link.scheduleUnit({ sizeBytes: String(number).length, arrivalMs: number }).kind === 'drop');
}

async function relayNumberedPackets(
    impairment: NetworkImpairment,
    count: number
): Promise<RelayedPair<CountingElapsedTimers>> {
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

        expect(toNumbers(pair.bob.received)).toEqual(toNumbersBelow(60));
        expect(toNumbers(pair.alice.received)).toEqual(toNumbersBelow(40));
        expect(new Set(pair.bob.received.map((packet) => packet.fromPort))).toEqual(new Set([pair.aliceStandInPort]));
        expect(new Set(pair.alice.received.map((packet) => packet.fromPort))).toEqual(new Set([pair.bobStandInPort]));
        expect(new Set([pair.alice.port, pair.bob.port, pair.aliceStandInPort, pair.bobStandInPort]).size).toBe(4);
        expect(pair.relay.getCounts().byLinkName.get('alice>bob#1')?.released.units).toBe(60);
        expect(pair.relay.getCounts().byLinkName.get('bob>alice#1')?.released.units).toBe(40);
    });

    it('names a link by the owners of its two ports and by which of their connections it belongs to', async () => {
        const pair = await openRelayedPair(UNIMPAIRED);
        const aliceSecond = await openPeer();
        const carol = await openPeer();
        const aliceSecondStandIn = toRight(await pair.relay.openStandIn({ ...ALICE, realPort: aliceSecond.port }));
        const carolStandIn = toRight(await pair.relay.openStandIn({ ...ALICE, realPort: carol.port, ownerLabel: 'carol' }));

        // One packet at a time, each awaited: the order connections first carry a packet is what numbers them.
        for (
            const [from, toPort] of [
                [carol, pair.bobStandInPort],
                [pair.alice, pair.bobStandInPort],
                [pair.bob, aliceSecondStandIn.standInPort],
                [pair.bob, pair.aliceStandInPort],
                [aliceSecond, pair.aliceStandInPort],
                [pair.alice, aliceSecondStandIn.standInPort],
                [pair.bob, carolStandIn.standInPort]
            ] as const
        ) {
            const offeredUnits = pair.relay.getCounts().total.offered.units + 1;
            sendText(from, toPort, 'packet');
            await vi.waitFor(() => expect(pair.relay.getCounts().total.offered.units).toBe(offeredUnits), WAIT);
        }

        expect([...pair.relay.getCounts().byLinkName.keys()]).toEqual([
            'carol>bob#1',
            'alice>bob#1',
            'bob>alice#2',
            'bob>alice#1',
            'alice>alice#1',
            'alice>alice#1:back',
            'bob>carol#1'
        ]);
        expect(aliceSecondStandIn.ownerLabel).toBe('alice');
    });

    it('holds the packets of a port without an owner, offered to no link, until the port is named', async () => {
        const pair = await openRelayedPair(UNIMPAIRED);
        const carol = await openPeer();
        answerEveryPacket(pair.bob);

        // As a browser does: its first packets leave before its page can have named the port.
        await sendNumberedPackets(carol, pair.bobStandInPort, 3);
        await vi.waitFor(() => expect(pair.relay.getOwnerAwaitingPacketCount()).toBe(3), WAIT);
        const offeredBeforeNaming = pair.relay.getCounts().total.offered.units;
        const receivedBeforeNaming = [...pair.bob.received];
        const carolStandIn = toRight(await pair.relay.openStandIn({ ...ALICE, realPort: carol.port, ownerLabel: 'carol' }));
        await waitForReceivedCount(carol, 3);

        expect(offeredBeforeNaming).toBe(0);
        expect(receivedBeforeNaming).toEqual([]);
        expect(pair.bob.received).toEqual(['0', '1', '2'].map((text) => ({ text, fromPort: carolStandIn.standInPort })));
        expect(toNumbers(carol.received)).toEqual([0, 1, 2]);
        expect([...pair.relay.getCounts().byLinkName.keys()]).toEqual(['carol>bob#1', 'bob>carol#1']);
        expect(pair.relay.getOwnerAwaitingPacketCount()).toBe(0);
        expect(pair.timers.getArmedTimerCount()).toBe(0);
    });

    it('names a port nobody named within the wait first-seen, and gives it a stand-in the receiver can answer to', async () => {
        const pair = await openRelayedPair(UNIMPAIRED, 30);
        const stranger = await openPeer();
        answerEveryPacket(pair.bob);

        sendText(stranger, pair.bobStandInPort, 'hello');
        await waitForReceivedCount(stranger, 1);
        const named = toRight(await pair.relay.openStandIn({ ...ALICE, realPort: stranger.port, ownerLabel: 'too-late' }));

        expect(stranger.received).toEqual([{ text: 'hello', fromPort: pair.bobStandInPort }]);
        expect(pair.bob.received).toEqual([{ text: 'hello', fromPort: named.standInPort }]);
        expect(named.ownerLabel).toBe('first-seen-1');
        expect([...pair.relay.getCounts().byLinkName.keys()]).toEqual(['first-seen-1>bob#1', 'bob>first-seen-1#1']);
        // The counts forget their links when the impairment is replaced; that a port was never named is not forgotten.
        pair.relay.setImpairment(UNIMPAIRED);
        expect(pair.relay.getFirstSeenOwnerLabels()).toEqual(['first-seen-1']);
    });

    it('delays a round trip by the latency each way, and no longer once the impairment is replaced', async () => {
        const latencyMs = 150;
        const pair = await openRelayedPair({ ...UNIMPAIRED, latencyMs });
        answerEveryPacket(pair.bob);

        const impairedRoundTripMs = await measureRoundTripMs(pair);
        pair.relay.setImpairment(UNIMPAIRED);
        const unimpairedRoundTripsMs = await measureRoundTripsMs(pair, 5);

        // The relay never passes a packet on before its time, so no round trip is shorter, whatever the machine does.
        expect(impairedRoundTripMs).toBeGreaterThanOrEqual(2 * latencyMs);
        // Under the latency the least would be twice it; the best of five on a stalling machine stays far below once.
        expect(Math.min(...unimpairedRoundTripsMs)).toBeLessThan(latencyMs);
    });

    it('passes a backlog held behind a cap on at once, in order, when the cap is lifted', async () => {
        const packet = 'x'.repeat(1000);
        const packetCount = 30;
        // Thirty seconds of backlog: no test waits that long, so what arrives was let go by the replacement.
        const pair = await openRelayedPair({ ...UNIMPAIRED, bytesPerSecond: 1000 });

        for (let number = 0; number < packetCount; number += 1) {
            sendText(pair.alice, pair.bobStandInPort, `${number}:${packet}`);
            await waitForNextTurn();
        }
        await vi.waitFor(() => expect(pair.relay.getCounts().total.offered.units).toBe(packetCount), WAIT);
        const heldUnderCap = pair.relay.getHeldPacketCount();
        pair.relay.setImpairment(UNIMPAIRED);
        await waitForReceivedCount(pair.bob, packetCount);

        expect(heldUnderCap).toBeGreaterThanOrEqual(packetCount - 1);
        expect(pair.bob.received.map((received) => Number(received.text.split(':')[0]))).toEqual(toNumbersBelow(packetCount));
        expect(pair.relay.getHeldPacketCount()).toBe(0);
        expect(pair.relay.getCounts().total.released.units).toBe(heldUnderCap);
    });

    it('drops every packet while stalled, those it held too, counts them apart from loss, and passes again afterwards', async () => {
        const pair = await openRelayedPair({ ...UNIMPAIRED, latencyMs: 600_000 });

        await sendNumberedPackets(pair.alice, pair.bobStandInPort, 4);
        await vi.waitFor(() => expect(pair.relay.getHeldPacketCount()).toBe(4), WAIT);
        pair.relay.stall();
        const heldOnceStalled = pair.relay.getHeldPacketCount();
        await sendNumberedPackets(pair.alice, pair.bobStandInPort, 6);
        await vi.waitFor(() => expect(pair.relay.getCounts().stallDropped.units).toBe(10), WAIT);
        const stalledCounts = pair.relay.getCounts();
        const receivedWhileStalled = [...pair.bob.received];
        pair.relay.setImpairment(UNIMPAIRED);
        await sendNumberedPackets(pair.alice, pair.bobStandInPort, 3);
        await waitForReceivedCount(pair.bob, 3);

        expect(heldOnceStalled).toBe(0);
        expect(stalledCounts.stallDropped).toEqual({ units: 10, bytes: 10 });
        expect(stalledCounts.total.offered.units).toBe(4);
        expect(stalledCounts.total.lost.units + stalledCounts.total.queueDropped.units).toBe(0);
        expect(receivedWhileStalled).toEqual([]);
        expect(toNumbers(pair.bob.received)).toEqual([0, 1, 2]);
        expect(pair.relay.getCounts().stallDropped).toEqual({ units: 0, bytes: 0 });
        expect(pair.relay.getCounts().total.released.units).toBe(3);
    });

    it('drops the packets that wait for an owner when a stall begins, and offers none of them once named', async () => {
        const pair = await openRelayedPair(UNIMPAIRED);
        const stranger = await openPeer();

        await sendNumberedPackets(stranger, pair.bobStandInPort, 3);
        await vi.waitFor(() => expect(pair.relay.getOwnerAwaitingPacketCount()).toBe(3), WAIT);
        pair.relay.stall();
        const awaitingOnceStalled = pair.relay.getOwnerAwaitingPacketCount();
        const { stallDropped } = pair.relay.getCounts();
        pair.relay.setImpairment(UNIMPAIRED);
        await pair.relay.openStandIn({ realHost: LOOPBACK_ADDRESS, realPort: stranger.port, ownerLabel: 'carol' });

        expect(awaitingOnceStalled).toBe(0);
        expect(stallDropped).toEqual({ units: 3, bytes: 3 });
        expect(pair.relay.getCounts().total.offered.units).toBe(0);
    });

    it('lets jitter reorder a burst without losing or changing a packet', async () => {
        const jitterMs = 60;
        const pair = await openRelayedPairOnManualClock({ ...UNIMPAIRED, jitterMs });

        // The clock stands still while the burst arrives, so the order the packets leave in is the seed's alone.
        await sendNumberedPackets(pair.alice, pair.bobStandInPort, PACKETS_PER_TURN);
        await vi.waitFor(() => expect(pair.relay.getHeldPacketCount()).toBe(PACKETS_PER_TURN), WAIT);
        await pair.timers.advance(jitterMs);
        await waitForReceivedCount(pair.bob, PACKETS_PER_TURN);

        expect(toNumbers(pair.bob.received)).not.toEqual(toNumbersBelow(PACKETS_PER_TURN));
        expect(toNumbers(pair.bob.received).toSorted((left, right) => left - right)).toEqual(toNumbersBelow(PACKETS_PER_TURN));
    });

    it('loses exactly the packets the seed selects, the same ones in every run and others for another seed', async () => {
        const impairment = { ...UNIMPAIRED, lossRatio: 0.3 };
        const packetCount = 120;
        const scheduledLoss = computeScheduledLossNumbers(impairment, packetCount);
        const scheduledArrival = toNumbersBelow(packetCount).filter((number) => !scheduledLoss.includes(number));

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
        // On a clock that stands still the burst arrives at one instant. Each packet takes a little over 10 ms of
        // the link, so the sixth waits a little over 50 ms and the seventh more than the 55 allowed.
        const pair = await openRelayedPairOnManualClock({ ...UNIMPAIRED, bytesPerSecond: 100_000, queueLimitMs: 55 });

        for (let number = 0; number < packetCount; number += 1) {
            sendText(pair.alice, pair.bobStandInPort, `${number}:${packet}`);
        }
        await vi.waitFor(() => expect(pair.relay.getCounts().total.offered.units).toBe(packetCount), WAIT);
        await pair.timers.advance(1000);
        await waitForReceivedCount(pair.bob, 6);
        const counts = pair.relay.getCounts().total;

        expect(pair.bob.received.map((received) => Number(received.text.split(':')[0]))).toEqual([0, 1, 2, 3, 4, 5]);
        expect(counts.released.units).toBe(6);
        expect(counts.queueDropped.units).toBe(packetCount - 6);
        expect(counts.lost.units).toBe(0);
    });

    it('frees every stand-in port and timer when it closes, with packets still held and a port still unnamed', async () => {
        const pair = await openRelayedPair({ ...UNIMPAIRED, latencyMs: 60_000 });
        const stranger = await openPeer();
        await sendNumberedPackets(pair.alice, pair.bobStandInPort, 5);
        sendText(stranger, pair.bobStandInPort, 'unnamed');
        await vi.waitFor(() => {
            expect(pair.relay.getHeldPacketCount()).toBe(5);
            expect(pair.relay.getOwnerAwaitingPacketCount()).toBe(1);
        }, WAIT);
        const armedTimerCountWhileHolding = pair.timers.getArmedTimerCount();

        await pair.relay.close();
        const afterClose = await pair.relay.openStandIn({ ...ALICE, realPort: pair.alice.port });
        await bindLoopbackSocket(pair.aliceStandInPort);
        await bindLoopbackSocket(pair.bobStandInPort);

        expect(armedTimerCountWhileHolding).toBe(2);
        expect(pair.timers.getArmedTimerCount()).toBe(0);
        expect(pair.relay.getHeldPacketCount()).toBe(0);
        expect(pair.relay.getOwnerAwaitingPacketCount()).toBe(0);
        expect(pair.bob.received).toEqual([]);
        expect(afterClose.left).toEqual({ kind: 'relay-closed' });
    });

    it('answers the stand-in and the owner it already holds for a port, whatever owner the port is given again', async () => {
        const pair = await openRelayedPair(UNIMPAIRED);

        const again = await pair.relay.openStandIn({ ...ALICE, realPort: pair.alice.port });
        const otherOwner = await pair.relay.openStandIn({ ...BOB, realPort: pair.alice.port });

        expect(again.right).toEqual({ standInPort: pair.aliceStandInPort, ownerLabel: 'alice' });
        expect(otherOwner.right).toEqual({ standInPort: pair.aliceStandInPort, ownerLabel: 'alice' });
    });

    it.skipIf(INTERFACE_ADDRESS === undefined)(
        'passes packets both ways to and from an endpoint bound to an interface address, which the loopback address does not reach',
        async () => {
            const interfaceAddress = INTERFACE_ADDRESS ?? '';
            const relay = toRight(NetworkImpairmentDatagramRelay.createDefault(UNIMPAIRED));
            openRelays.push(relay);
            const alice = await openPeer();
            const bob = await openPeerAt(interfaceAddress);
            const aliceStandIn = toRight(await relay.openStandIn({ ...ALICE, realPort: alice.port }));
            const bobStandIn = toRight(
                await relay.openStandIn({ realHost: interfaceAddress, realPort: bob.port, ownerLabel: 'bob' })
            );
            answerEveryPacket(bob);

            sendText(alice, bob.port, 'to the loopback address');
            sendText(alice, bobStandIn.standInPort, 'to the stand-in');
            await waitForReceivedCount(alice, 1);

            expect(bob.received).toEqual([{ text: 'to the stand-in', fromPort: aliceStandIn.standInPort }]);
            expect(alice.received).toEqual([{ text: 'to the stand-in', fromPort: bobStandIn.standInPort }]);
            expect([...relay.getCounts().byLinkName.keys()]).toEqual(['alice>bob#1', 'bob>alice#1']);
        }
    );

    it('refuses to stand in for an endpoint whose address is not an IPv4 address', async () => {
        const pair = await openRelayedPair(UNIMPAIRED);
        const carol = await openPeer();

        const named = await pair.relay.openStandIn({ realHost: 'carol.local', realPort: carol.port, ownerLabel: 'carol' });
        const sixth = await pair.relay.openStandIn({ realHost: '::1', realPort: carol.port, ownerLabel: 'carol' });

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
    return toNumbersBelow(count)
        .filter((number) => !without.includes(number))
        .reduce((bytes, number) => bytes + String(number).length, 0);
}
