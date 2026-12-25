import { createSocket, type Socket as DatagramSocket } from 'node:dgram';
import { once } from 'node:events';
import { createConnection, createServer, type AddressInfo, type Server, type Socket } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { AlmLaneNetworkRelays } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import { AlmSevereImpairmentRun } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/alm-severe-impairment-run.ts';
import { computeAlmSevereImpairmentTimeline } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';
import type { AlmSevereCondition } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';

import { createManualTimers } from '../../shared/resilience/manual-timers.ts';
import { createCountingElapsedTimers } from '../network-impairment/counting-elapsed-timers.ts';
import { toAlmSevereTestCondition } from './alm-severe-test-conditions.ts';

const LOOPBACK_ADDRESS = '127.0.0.1';
const WAIT = { timeout: 4000, interval: 5 };
const BAD_PHASE_MS = 100;
const UNIMPAIRED = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 0
} as const;

const openServers: Server[] = [];
const openStreams: Socket[] = [];
const openDatagramSockets: DatagramSocket[] = [];
const relaysToClose: AlmLaneNetworkRelays[] = [];

afterEach(async () => {
    openStreams.splice(0).forEach((socket) => socket.destroy());
    openDatagramSockets.splice(0).forEach((socket) => socket.close());
    await Promise.all(relaysToClose.splice(0).map((relays) => relays.close()));
    await Promise.all(openServers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

/** "Poor" made short, with one stall from 60 to 80 ms, and with no loss, so that every packet has one fate. */
function toShortCondition(): AlmSevereCondition {
    const chosen = { origin: 'chosen', source: 'this test' } as const;
    return {
        ...toAlmSevereTestCondition('poor'),
        delayMs: { ...chosen, value: { shortest: 1, longest: 2 } },
        lossRatio: { ...chosen, value: 0 },
        stalls: { ...chosen, value: { shortestMs: 20, longestMs: 20, shortestSpacingMs: 60, longestSpacingMs: 60 } }
    };
}

async function listenOnFreePort(server: Server): Promise<number> {
    openServers.push(server);
    server.listen(0, LOOPBACK_ADDRESS);
    await once(server, 'listening');
    return (server.address() as AddressInfo).port;
}

/** A port nothing listens on now, for the stream relay. */
async function readFreePort(): Promise<number> {
    const server = createServer();
    const port = await listenOnFreePort(server);
    await new Promise((resolve) => server.close(resolve));
    return port;
}

async function openRelays(relayListenPort: number): Promise<AlmLaneNetworkRelays> {
    const opened = await AlmLaneNetworkRelays.open({
        parameters: {
            relayListenPort,
            apiListenPort: await listenOnFreePort(createServer((socket) => socket.pipe(socket))),
            stream: UNIMPAIRED,
            datagram: UNIMPAIRED
        },
        timers: createCountingElapsedTimers(),
        nowEpochMs: () => Date.now(),
        registrationWaitMs: 600_000,
        streamDirection: { segmentBytes: 1460, maxHeldBytes: 262_144 }
    });
    if (opened.right === undefined) {
        throw new Error(`The relays did not open: ${JSON.stringify(opened.left)}`);
    }
    relaysToClose.push(opened.right);
    return opened.right;
}

/** A page's UDP port, registered under `pageLabel`; `port` is where a peer sends to reach it through the relay. */
async function openPeer(
    relays: AlmLaneNetworkRelays,
    pageLabel: string
): Promise<Readonly<{ socket: DatagramSocket; port: number; received: string[]; }>> {
    const socket = createSocket('udp4');
    openDatagramSockets.push(socket);
    const received: string[] = [];
    socket.on('message', (packet) => received.push(packet.toString()));
    socket.bind(0, LOOPBACK_ADDRESS);
    await once(socket, 'listening');
    const candidate = `candidate:1 1 udp 2113937151 ${LOOPBACK_ADDRESS} ${socket.address().port} typ host generation 0`;
    relays.getPeerEndpoints().registerLocalCandidate({ pageLabel, candidate });
    const standIn = await relays.getPeerEndpoints().toStandInCandidate(candidate);
    return { socket, port: Number(standIn?.split(' ')[5]), received };
}

/** A connection to the API that gathers what the API's echo sends back. */
function openEchoStream(port: number): Readonly<{ socket: Socket; readReceived: () => string; }> {
    const socket = createConnection({ host: LOOPBACK_ADDRESS, port });
    openStreams.push(socket);
    let received = '';
    socket.on('data', (chunk: Buffer) => received += chunk.toString());
    return { socket, readReceived: () => received };
}

describe('a severe-environment timeline on the lane\'s own relays', () => {
    /** The sockets and the relays run in real time; the test moves the timeline on, so no machine is too slow for it. */
    it('stops both carriers in its stall, passes them on after it, and ends unimpaired', async () => {
        const relayListenPort = await readFreePort();
        const relays = await openRelays(relayListenPort);
        const stream = openEchoStream(relayListenPort);
        const sender = await openPeer(relays, 'sender');
        const receiver = await openPeer(relays, 'receiver');
        const sendBoth = (text: string): void => {
            stream.socket.write(text);
            sender.socket.send(text, receiver.port, LOOPBACK_ADDRESS);
        };
        const timers = createManualTimers(0);
        const timeline = computeAlmSevereImpairmentTimeline({
            condition: toShortCondition(),
            runSeed: 101,
            badPhaseMs: BAD_PHASE_MS
        });

        const run = AlmSevereImpairmentRun.start({ timeline, relays, timers });
        sendBoth('[impaired]');
        await vi.waitFor(() => expect([stream.readReceived(), receiver.received]).toEqual(['[impaired]', ['[impaired]']]), WAIT);
        await timers.advanceTo(60);
        sendBoth('[stalled]');
        await vi.waitFor(() => expect(relays.getTraffic().datagram.stallDropped).toEqual({ units: 1, bytes: 9 }), WAIT);
        const receivedInTheStall = [stream.readReceived(), [...receiver.received]];
        await timers.advanceTo(80);
        await vi.waitFor(() => expect(stream.readReceived()).toBe('[impaired][stalled]'), WAIT);
        await timers.advanceTo(BAD_PHASE_MS);
        sendBoth('[restored]');
        await vi.waitFor(() => expect(receiver.received).toEqual(['[impaired]', '[restored]']), WAIT);
        await vi.waitFor(() => expect(stream.readReceived()).toBe('[impaired][stalled][restored]'), WAIT);
        const { kind, applied } = await run.finished;

        expect(receivedInTheStall).toEqual(['[impaired]', ['[impaired]']]);
        expect(kind).toBe('completed');
        expect(applied.map(({ change }) => [change.kind, change.offsetMs])).toEqual([
            ['impair', 0],
            ['stall', 60],
            ['resume', 80],
            ['restore', BAD_PHASE_MS]
        ]);
        expect(applied[2]?.trafficBefore).toMatchObject({
            stream: { applied: 'stalled', total: { released: { units: 2, bytes: 20 } } },
            datagram: { applied: 'stalled', stallDropped: { units: 1, bytes: 9 }, total: { released: { units: 1, bytes: 10 } } }
        });
        expect(relays.getTraffic()).toMatchObject({ stream: { applied: UNIMPAIRED }, datagram: { applied: UNIMPAIRED } });
    });
});
