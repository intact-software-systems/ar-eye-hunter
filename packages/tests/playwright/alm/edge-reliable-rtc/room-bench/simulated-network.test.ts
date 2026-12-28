import { describe, expect, it } from 'vitest';

import { computeNetworkImpairmentLinkSeed } from '@shared-test/network-impairment/network-impairment-relay-links.ts';
import { UNIMPAIRED_NETWORK } from '@shared-test/network-impairment/network-impairment.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { SimulatedNetwork } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-network.ts';
import { SimulatedOrderedChannel } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-ordered-channel.ts';
import { VirtualClock } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/virtual-clock.ts';

interface Arrival {
    readonly text: string;
    readonly afterMs: number;
}

function openChannel(clock: VirtualClock, network: SimulatedNetwork, [from, to]: readonly [string, string] = ['a', 'b']) {
    const arrivals: Arrival[] = [];
    const sentAtMs = new Map<string, number>();
    const channel = new SimulatedOrderedChannel<string>({
        clock,
        network,
        linkName: `${from}>${to}`,
        answerLinkName: `${to}>${from}`,
        canReceive: () => true,
        deliver: (text) => arrivals.push({ text, afterMs: clock.nowMs() - sentAtMs.get(text)! }),
        onQueueDrained: () => undefined,
        onPacketArrived: () => undefined
    });
    const send = (text: string) => {
        sentAtMs.set(text, clock.nowMs());
        channel.send(text, Buffer.byteLength(text));
    };
    return { arrivals, channel, send };
}

async function sendEvery(intervalMs: number, count: number, room: { clock: VirtualClock; send: (text: string) => void; }) {
    const texts = Array.from({ length: count }, (_, index) => `${index}:`.padEnd(2_000, 'x'));
    for (const text of texts) {
        room.send(text);
        await room.clock.runUntil(room.clock.nowMs() + intervalMs);
    }
    return texts;
}

describe('a data channel on the simulated network', () => {
    it('brings every message in order on a network that loses 5 % of the packets, some of them late', async () => {
        const clock = new VirtualClock(0);
        const network = new SimulatedNetwork(clock);
        network.startCondition('poor', 7, 600_000);
        await clock.runUntil(1);
        const { arrivals, send } = openChannel(clock, network);

        const texts = await sendEvery(500, 200, { clock, send });
        await clock.runUntil(clock.nowMs() + 60_000);

        expect(arrivals.map(({ text }) => text)).toEqual(texts);
        const delays = arrivals.map(({ afterMs }) => afterMs).sort((left, right) => left - right);
        expect(delays[0]).toBeGreaterThanOrEqual(100);
        expect(delays.at(-1)).toBeGreaterThan(1_000);
    });

    it('brings a message at once on the good network', async () => {
        const clock = new VirtualClock(0);
        const { arrivals, send } = openChannel(clock, new SimulatedNetwork(clock));

        await sendEvery(10, 20, { clock, send });

        expect(arrivals).toHaveLength(20);
        expect(Math.max(...arrivals.map(({ afterMs }) => afterMs))).toBeLessThan(1);
    });

    it.each([['a', 'b'], ['b', 'a']] as const)('passes on in order what %s sends %s at one instant, with the measured round trips', async (from, to) => {
        const clock = new VirtualClock(0);
        const network = new SimulatedNetwork(clock);
        network.takeMeasuredRoundTrips(1);
        const { arrivals, send } = openChannel(clock, network, [from, to]);
        const texts = ['1', '2', '3', '4', '5'];

        texts.forEach(send);
        await clock.runUntil(1_000);

        expect(arrivals.map(({ text }) => text)).toEqual(texts);
    });

    it('fills its queue when more is sent than its window lets out', async () => {
        const clock = new VirtualClock(0);
        const network = new SimulatedNetwork(clock);
        network.startCondition('mobile-like', 7, 600_000);
        await clock.runUntil(1);
        const { channel, send } = openChannel(clock, network);

        send('x'.repeat(100_000));

        expect(channel.getQueuedBytes()).toBeGreaterThan(80_000);
        await clock.runUntil(clock.nowMs() + 60_000);
        expect(channel.getQueuedBytes()).toBe(0);
    });
});

describe('a stall of the simulated network', () => {
    it('loses datagrams, and holds the bytes of a stream until it ends, in order', async () => {
        const clock = new VirtualClock(0);
        const network = new SimulatedNetwork(clock);
        network.startCondition('poor', 7, 600_000);
        const { toServer } = network.openTcpConnection();
        const streamed: number[] = [];
        const datagrams = new Set<number>();
        const count = 600;
        for (let index = 0; index < count; index += 1) {
            toServer.write(100, () => streamed.push(index));
            network.sendDatagram({ linkName: 'a>b', sizeBytes: 100, arrive: () => datagrams.add(index) });
            await clock.runUntil(clock.nowMs() + 100);
        }
        await clock.runUntil(clock.nowMs() + 10_000);

        expect(streamed).toEqual(Array.from({ length: count }, (_, index) => index));
        // 5 % on the way and, in the stalls of a minute, at least one of a second.
        expect(datagrams.size).toBeLessThan(count * 0.95);
        expect(datagrams.size).toBeGreaterThan(count * 0.4);
    });
});

describe('the TCP connections of one page', () => {
    const jittered = { ...UNIMPAIRED_NETWORK, latencyMs: 100, jitterMs: 300, seed: 3 };

    it('do not hold each other back, and each follows the sequence that the trial\'s relay gives its direction', async () => {
        const clock = new VirtualClock(0);
        const network = new SimulatedNetwork(clock);
        network.impair({ datagram: UNIMPAIRED_NETWORK, stream: jittered });
        const [large, small] = [network.openTcpConnection(), network.openTcpConnection()];
        const arrivedAtMs: number[] = [];

        large.toServer.write(60_000, () => undefined);
        small.toServer.write(100, () => arrivedAtMs.push(clock.nowMs()));
        small.toPage.write(100, () => arrivedAtMs.push(clock.nowMs()));
        await clock.runUntil(1_000);

        const expected = ['client>upstream', 'upstream>client'].map((sequenceName) => {
            const draw = createSeededRandom(computeNetworkImpairmentLinkSeed(jittered.seed, sequenceName));
            // A unit's first draw decides its loss, which a stream has none of.
            draw();
            return 100 + 300 * draw();
        });
        expect(arrivedAtMs.toSorted((left, right) => left - right)).toEqual(
            expected.toSorted((left, right) => left - right).map((atMs) => expect.closeTo(atMs, 0))
        );
    });

    it('bring to the server what was written before the page closed one, even through a stall, and nothing back', async () => {
        const clock = new VirtualClock(0);
        const network = new SimulatedNetwork(clock);
        const connection = network.openTcpConnection();
        const arrived: string[] = [];
        network.stall();

        connection.toServer.write(100, () => arrived.push('request'));
        connection.toPage.write(100, () => arrived.push('answer'));
        connection.close();
        connection.toServer.write(100, () => arrived.push('too late'));
        await clock.runUntil(1_000);
        network.impair({ datagram: UNIMPAIRED_NETWORK, stream: UNIMPAIRED_NETWORK });
        await clock.runUntil(2_000);

        expect(arrived).toEqual(['request']);
    });
});

/** One ping after another over a link of two pages, each answered when it arrives. */
async function measureRoundTrips(clock: VirtualClock, network: SimulatedNetwork, count: number) {
    const roundTripsMs: number[] = [];
    for (let index = 0; index < count; index++) {
        const sentAtMs = clock.nowMs();
        network.sendDatagram({
            linkName: 'p1/1>p2/1',
            sizeBytes: 100,
            arrive: () =>
                network.sendDatagram({
                    linkName: 'p2/1>p1/1',
                    sizeBytes: 100,
                    arrive: () => roundTripsMs.push(clock.nowMs() - sentAtMs)
                })
        });
        await clock.runUntil(sentAtMs + 1_000);
    }
    return roundTripsMs.sort((left, right) => left - right);
}

describe('the round trips between two pages', () => {
    it('are those of the browser runs once taken: 1.9 ms at the median, 1 at least and 18.7 at most', async () => {
        const clock = new VirtualClock(0);
        const network = new SimulatedNetwork(clock);
        network.takeMeasuredRoundTrips(1);

        const roundTripsMs = await measureRoundTrips(clock, network, 1_000);

        expect(roundTripsMs).toHaveLength(1_000);
        expect(roundTripsMs[0]).toBeCloseTo(1, 1);
        expect(roundTripsMs[500]).toBeCloseTo(1.9, 0);
        expect(roundTripsMs[900]).toBeGreaterThan(5);
        expect(roundTripsMs.at(-1)).toBeCloseTo(18.7, 1);
    });

    it('let no datagram overtake another', async () => {
        const clock = new VirtualClock(0);
        const network = new SimulatedNetwork(clock);
        network.takeMeasuredRoundTrips(1);
        const arrived: number[] = [];

        const sent = Array.from({ length: 200 }, (_, index) => index);
        sent.forEach((index) =>
            clock.schedule(index / 10, () => network.sendDatagram({ linkName: 'p1/1>p2/1', sizeBytes: 100, arrive: () => arrived.push(index) }))
        );
        await clock.runUntil(1_000);

        expect(arrived).toEqual(sent);
    });
});
