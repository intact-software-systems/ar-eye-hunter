import { describe, expect, it } from 'vitest';

import { SimulatedNetwork } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-network.ts';
import { SimulatedOrderedChannel } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-ordered-channel.ts';
import { VirtualClock } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/virtual-clock.ts';

interface Arrival {
    readonly text: string;
    readonly afterMs: number;
}

function openChannel(clock: VirtualClock, network: SimulatedNetwork) {
    const arrivals: Arrival[] = [];
    const sentAtMs = new Map<string, number>();
    const channel = new SimulatedOrderedChannel({
        clock,
        network,
        linkName: 'a>b',
        answerLinkName: 'b>a',
        deliver: (text) => arrivals.push({ text, afterMs: clock.nowMs() - sentAtMs.get(text)! }),
        onQueueDrained: () => undefined,
        onPacketArrived: () => undefined
    });
    const send = (text: string) => {
        sentAtMs.set(text, clock.nowMs());
        channel.send(text);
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
        const stream = network.openStream('a>server');
        const streamed: number[] = [];
        const datagrams = new Set<number>();
        const count = 600;
        for (let index = 0; index < count; index += 1) {
            stream.write(100, () => streamed.push(index));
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
