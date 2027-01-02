import { createSocket, type Socket as DatagramSocket } from 'node:dgram';
import { once } from 'node:events';
import { createConnection, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { setTimeout as waitForMs } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';
import { AlmLaneNetworkRelays } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import type { AlmLaneNetworkRelayParameters } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/decode-alm-lane-network-relay-parameters.ts';

import { createCountingElapsedTimers, type CountingElapsedTimers } from '../network-impairment/counting-elapsed-timers.ts';

const UNIMPAIRED: NetworkImpairment = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 20_261_224
};
interface Peer {
    readonly socket: DatagramSocket;
    /** The host candidate a page would gather for the socket. */
    readonly candidate: string;
    readonly received: string[];
}

interface OpenedRelays {
    readonly relays: AlmLaneNetworkRelays;
    readonly timers: CountingElapsedTimers;
    readonly wallClock: { epochMs: number; };
}

const LOOPBACK_ADDRESS = '127.0.0.1';
/** Longer than any test: a wait of this length ends only by a registration or a close. */
const WAIT_THAT_DOES_NOT_PASS_MS = 600_000;
const WAIT = { timeout: 4000, interval: 5 };

const openServers: Server[] = [];
const openSockets: (Socket | DatagramSocket)[] = [];
const relaysToClose: AlmLaneNetworkRelays[] = [];

afterEach(async () => {
    for (const socket of openSockets.splice(0)) {
        if ('destroy' in socket) {
            socket.destroy();
        }
        else {
            socket.close();
        }
    }
    await Promise.all(relaysToClose.splice(0).map((relays) => relays.close()));
    await Promise.all(openServers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

/** A server that sends back what it is sent, standing where the lane's API would. */
async function startEchoApi(): Promise<number> {
    const server = createServer((socket) => socket.pipe(socket));
    openServers.push(server);
    server.listen(0, LOOPBACK_ADDRESS);
    await once(server, 'listening');
    return (server.address() as AddressInfo).port;
}

/** A port nothing listens on now, as the lane's advertised API port is before the relay opens. */
async function readFreePort(): Promise<number> {
    const server = createServer();
    server.listen(0, LOOPBACK_ADDRESS);
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    await new Promise((resolve) => server.close(resolve));
    return port;
}

async function toParameters(): Promise<AlmLaneNetworkRelayParameters> {
    // The API listens first: after the free port is let go, the system could give that same port to the API.
    const apiListenPort = await startEchoApi();
    return {
        relayListenPort: await readFreePort(),
        apiListenPort,
        stream: UNIMPAIRED,
        datagram: UNIMPAIRED
    };
}

/** The relays on real timers that count the armed ones, and a wall clock the test sets. */
async function openRelays(parameters: AlmLaneNetworkRelayParameters): Promise<OpenedRelays> {
    const timers = createCountingElapsedTimers();
    const wallClock = { epochMs: 1_800_000_000_000 };
    const opened = await AlmLaneNetworkRelays.open({
        parameters,
        timers,
        nowEpochMs: () => wallClock.epochMs,
        registrationWaitMs: WAIT_THAT_DOES_NOT_PASS_MS,
        streamDirection: { segmentBytes: 1460, maxHeldBytes: 262_144 }
    });
    const relays = opened.fold(
        (failure) => {
            throw new Error(`The relays did not open: ${JSON.stringify(failure)}`);
        },
        (right) => right
    );
    relaysToClose.push(relays);
    return { relays, timers, wallClock };
}

/** What the API's echo of `text` reads as on a connection to `port`. */
async function readEcho(port: number, text: string): Promise<string> {
    const socket = createConnection({ host: LOOPBACK_ADDRESS, port });
    openSockets.push(socket);
    let received = '';
    socket.on('data', (chunk: Buffer) => received += chunk.toString());
    socket.write(text);
    await vi.waitFor(() => expect(received).toHaveLength(text.length), WAIT);
    return received;
}

/** A plain UDP socket on the loopback address, as a page's ICE host candidate is to the relay. */
async function bindPeer(): Promise<Peer> {
    const socket = createSocket('udp4');
    openSockets.push(socket);
    const received: string[] = [];
    socket.on('message', (packet) => received.push(packet.toString()));
    socket.bind(0, LOOPBACK_ADDRESS);
    await once(socket, 'listening');
    return { socket, candidate: toHostCandidate(socket.address().port), received };
}

function toHostCandidate(port: number): string {
    return `candidate:1 1 udp 2113937151 ${LOOPBACK_ADDRESS} ${port} typ host generation 0`;
}

describe('the relays of an ALM lane family run', () => {
    it('stands on the advertised port and passes each connection on to the port the API listens on', async () => {
        const parameters = await toParameters();
        const { relays } = await openRelays(parameters);

        expect(await readEcho(parameters.relayListenPort, 'GET /api/config')).toBe('GET /api/config');

        const { stream, datagram } = relays.getTraffic();
        expect(stream.applied).toEqual(UNIMPAIRED);
        expect(stream.total.released).toEqual({ units: 2, bytes: 30 });
        expect(stream.byLinkName).toEqual({
            '1:client>upstream': expect.objectContaining({ released: { units: 1, bytes: 15 } }),
            '1:upstream>client': expect.objectContaining({ released: { units: 1, bytes: 15 } })
        });
        expect(datagram.total.released).toEqual({ units: 0, bytes: 0 });
    });

    it('carries a packet between two registered ports under the labels of their pages', async () => {
        const { relays } = await openRelays(await toParameters());
        const endpoints = relays.getPeerEndpoints();
        const sender = await bindPeer();
        const receiver = await bindPeer();
        endpoints.registerLocalCandidate({ pageLabel: 'sender', candidate: sender.candidate });
        endpoints.registerLocalCandidate({ pageLabel: 'receiver', candidate: receiver.candidate });
        const receiverStandInPort = await readStandInPort(relays, receiver);

        sender.socket.send('offer', receiverStandInPort, LOOPBACK_ADDRESS);
        await vi.waitFor(() => expect(receiver.received).toEqual(['offer']), WAIT);

        const traffic = relays.getTraffic();
        expect(sender.received).toEqual([]);
        expect(receiverStandInPort).not.toBe(receiver.socket.address().port);
        expect(traffic.standInOwnerLabels).toEqual(['sender', 'receiver']);
        expect(traffic.standInFailures).toEqual([]);
        expect(traffic.datagram.total.released).toEqual({ units: 1, bytes: 5 });
        expect(traffic.datagram.stallDropped).toEqual({ units: 0, bytes: 0 });
        expect(Object.keys(traffic.datagram.byLinkName)).toEqual(['sender>receiver#1']);
    });

    it('records the impairment of each relay with its traffic', async () => {
        const parameters = {
            ...(await toParameters()),
            stream: { ...UNIMPAIRED, latencyMs: 20 },
            datagram: { ...UNIMPAIRED, lossRatio: 0.5 }
        };
        const { relays } = await openRelays(parameters);

        const traffic = relays.getTraffic();

        expect(traffic.parameters).toEqual(parameters);
        expect(traffic.stream.applied).toEqual(parameters.stream);
        expect(traffic.datagram.applied).toEqual(parameters.datagram);
    });

    it('replaces one relay\'s impairment while the run goes on, and answers when and what that relay had carried', async () => {
        const parameters = await toParameters();
        const { relays, wallClock } = await openRelays(parameters);
        await readEcho(parameters.relayListenPort, 'before');
        const delayed = { ...UNIMPAIRED, latencyMs: 30 };

        wallClock.epochMs = 1_800_000_000_250;
        const change = relays.setImpairment('stream', delayed);
        const refused = relays.setImpairment('stream', { ...UNIMPAIRED, lossRatio: 0.5 });
        const startedAtMs = performance.now();
        await readEcho(parameters.relayListenPort, 'after');
        const elapsedMs = performance.now() - startedAtMs;

        expect(change.right?.changedAtEpochMs).toBe(1_800_000_000_250);
        expect(change.right?.trafficBefore.stream).toMatchObject({ applied: UNIMPAIRED, total: { released: { units: 2, bytes: 12 } } });
        expect(refused.left).toEqual(['lossRatio must be 0 on a stream link, which cannot lose a unit']);
        expect(elapsedMs).toBeGreaterThanOrEqual(60);
        expect(relays.getTraffic().stream).toMatchObject({ applied: delayed, total: { released: { units: 2, bytes: 10 } } });
        expect(relays.getTraffic().datagram.applied).toEqual(UNIMPAIRED);
    });

    it('stalls the datagram relay, counts what the stall drops, and passes packets again once its impairment is set', async () => {
        const { relays, wallClock } = await openRelays(await toParameters());
        const endpoints = relays.getPeerEndpoints();
        const sender = await bindPeer();
        const receiver = await bindPeer();
        endpoints.registerLocalCandidate({ pageLabel: 'sender', candidate: sender.candidate });
        endpoints.registerLocalCandidate({ pageLabel: 'receiver', candidate: receiver.candidate });
        const receiverStandInPort = await readStandInPort(relays, receiver);
        sender.socket.send('before', receiverStandInPort, LOOPBACK_ADDRESS);
        await vi.waitFor(() => expect(receiver.received).toEqual(['before']), WAIT);

        wallClock.epochMs = 1_800_000_001_000;
        const stalled = relays.stall('datagram');
        sender.socket.send('stalled', receiverStandInPort, LOOPBACK_ADDRESS);
        await vi.waitFor(() => expect(relays.getTraffic().datagram.stallDropped).toEqual({ units: 1, bytes: 7 }), WAIT);
        const trafficWhileStalled = relays.getTraffic();
        wallClock.epochMs = 1_800_000_002_000;
        const restored = relays.setImpairment('datagram', UNIMPAIRED);
        sender.socket.send('after', receiverStandInPort, LOOPBACK_ADDRESS);
        await vi.waitFor(() => expect(receiver.received).toEqual(['before', 'after']), WAIT);

        expect(stalled.changedAtEpochMs).toBe(1_800_000_001_000);
        expect(stalled.trafficBefore.datagram).toMatchObject({ applied: UNIMPAIRED, total: { released: { units: 1, bytes: 6 } } });
        expect(trafficWhileStalled.datagram.applied).toBe('stalled');
        expect(trafficWhileStalled.stream.applied).toEqual(UNIMPAIRED);
        expect(restored.right?.changedAtEpochMs).toBe(1_800_000_002_000);
        expect(restored.right?.trafficBefore.datagram).toMatchObject({ applied: 'stalled', stallDropped: { units: 1, bytes: 7 } });
        expect(relays.getTraffic().datagram).toMatchObject({
            applied: UNIMPAIRED,
            stallDropped: { units: 0, bytes: 0 },
            total: { released: { units: 1, bytes: 5 } }
        });
    });

    it('stalls the stream relay until its impairment is set, then passes on what it held', async () => {
        const parameters = await toParameters();
        const { relays } = await openRelays(parameters);

        relays.stall('stream');
        const appliedWhileStalled = relays.getTraffic().stream.applied;
        const echo = readEcho(parameters.relayListenPort, 'held');
        // The relay's own test proves a stall passes nothing; here a wait shows only that the lane reached it.
        await waitForMs(50);
        const offeredWhileStalled = relays.getTraffic().stream.total.offered.bytes;
        relays.setImpairment('stream', UNIMPAIRED);

        expect(appliedWhileStalled).toBe('stalled');
        expect(offeredWhileStalled).toBe(0);
        expect(await echo).toBe('held');
        expect(relays.getTraffic().stream.applied).toEqual(UNIMPAIRED);
    });

    it('frees the advertised port when it closes, so the next family can open its own relays', async () => {
        const parameters = await toParameters();
        const first = await openRelays(parameters);
        await readEcho(parameters.relayListenPort, 'first');

        await first.relays.close();
        const second = await openRelays(parameters);

        expect(await readEcho(parameters.relayListenPort, 'second')).toBe('second');
        expect(second.relays.getTraffic().stream.total.released).toEqual({ units: 2, bytes: 12 });
    });

    it('ends every wait for a page\'s registration when it closes, and leaves no timer armed', async () => {
        const { relays, timers } = await openRelays(await toParameters());
        const registered = await bindPeer();
        const stranger = await bindPeer();
        relays.getPeerEndpoints().registerLocalCandidate({ pageLabel: 'receiver', candidate: registered.candidate });
        const registeredStandInPort = await readStandInPort(relays, registered);
        const waitingCandidate = relays.getPeerEndpoints().toStandInCandidate(toHostCandidate(50_001));
        stranger.socket.send('from a port nobody named', registeredStandInPort, LOOPBACK_ADDRESS);
        await vi.waitFor(() => expect(timers.getArmedTimerCount()).toBe(2), WAIT);

        await relays.close();

        expect(await waitingCandidate).toBeUndefined();
        expect(timers.getArmedTimerCount()).toBe(0);
        expect(registered.received).toEqual([]);
    });

    it('opens neither relay while the advertised port is taken, and says which port', async () => {
        const taken = await startEchoApi();

        const opened = await AlmLaneNetworkRelays.openDefault({ ...(await toParameters()), relayListenPort: taken });

        expect(opened.left).toEqual({
            relay: 'stream',
            reason: expect.stringMatching(new RegExp(`^port ${taken} did not open: .*EADDRINUSE`))
        });
    });

    it('refuses an impairment its stream cannot apply as a value', async () => {
        const parameters = { ...(await toParameters()), stream: { ...UNIMPAIRED, lossRatio: 0.1 } };

        expect((await AlmLaneNetworkRelays.openDefault(parameters)).left).toEqual({
            relay: 'stream',
            reason: 'lossRatio must be 0 on a stream link, which cannot lose a unit'
        });
    });
});

/** The stand-in port a page that is handed the peer's candidate would send to. */
async function readStandInPort(relays: AlmLaneNetworkRelays, peer: Peer): Promise<number> {
    return Number((await relays.getPeerEndpoints().toStandInCandidate(peer.candidate))?.split(' ')[5]);
}
