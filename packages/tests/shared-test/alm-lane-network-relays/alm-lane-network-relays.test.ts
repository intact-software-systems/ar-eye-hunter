import { createSocket, type Socket as DatagramSocket } from 'node:dgram';
import { once } from 'node:events';
import { createConnection, createServer, type AddressInfo, type Server, type Socket } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';
import { AlmLaneNetworkRelays } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import type { AlmLaneNetworkRelayParameters } from '@shared-test/rallar-bb-test/conformance/alm/lane-network-relays/decode-alm-lane-network-relay-parameters.ts';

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

const LOOPBACK_ADDRESS = '127.0.0.1';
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
    return {
        relayListenPort: await readFreePort(),
        apiListenPort: await startEchoApi(),
        stream: UNIMPAIRED,
        datagram: UNIMPAIRED
    };
}

async function openRelays(parameters: AlmLaneNetworkRelayParameters): Promise<AlmLaneNetworkRelays> {
    const opened = await AlmLaneNetworkRelays.open(parameters);
    if (opened.right === undefined) {
        throw new Error(`The relays did not open: ${JSON.stringify(opened.left)}`);
    }
    relaysToClose.push(opened.right);
    return opened.right;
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
        const relays = await openRelays(parameters);

        expect(await readEcho(parameters.relayListenPort, 'GET /api/config')).toBe('GET /api/config');

        const { stream, datagram } = relays.getTraffic();
        expect(stream.total.released).toEqual({ units: 2, bytes: 30 });
        expect(stream.byLinkName).toEqual({
            '1:client>upstream': expect.objectContaining({ released: { units: 1, bytes: 15 } }),
            '1:upstream>client': expect.objectContaining({ released: { units: 1, bytes: 15 } })
        });
        expect(datagram.total.released).toEqual({ units: 0, bytes: 0 });
    });

    it('carries a packet between two registered ports under the names their pages gave them', async () => {
        const relays = await openRelays(await toParameters());
        const endpoints = relays.getPeerEndpoints();
        const sender = await bindPeer();
        const receiver = await bindPeer();
        endpoints.registerLocalCandidate({ pageLabel: 'sender', peerConnectionId: 'a', candidate: sender.candidate });
        endpoints.registerLocalCandidate({ pageLabel: 'receiver', peerConnectionId: 'b', candidate: receiver.candidate });
        const receiverStandIn = await endpoints.toStandInCandidate(receiver.candidate);
        const receiverStandInPort = Number(receiverStandIn?.split(' ')[5]);

        sender.socket.send('offer', receiverStandInPort, LOOPBACK_ADDRESS);
        await vi.waitFor(() => expect(receiver.received).toEqual(['offer']), WAIT);

        const traffic = relays.getTraffic();
        expect(sender.received).toEqual([]);
        expect(receiverStandInPort).not.toBe(receiver.socket.address().port);
        expect(traffic.standInEndpointNames).toEqual(['sender/pc1/c1', 'receiver/pc1/c1']);
        expect(traffic.standInFailures).toEqual([]);
        expect(traffic.datagram.total.released).toEqual({ units: 1, bytes: 5 });
        expect(Object.keys(traffic.datagram.byLinkName)).toEqual(['sender/pc1/c1>receiver/pc1/c1']);
    });

    it('records the impairment of each relay with its traffic', async () => {
        const parameters = {
            ...(await toParameters()),
            stream: { ...UNIMPAIRED, latencyMs: 20 },
            datagram: { ...UNIMPAIRED, lossRatio: 0.5 }
        };
        const relays = await openRelays(parameters);

        expect(relays.getTraffic().parameters).toEqual(parameters);
    });

    it('frees the advertised port when it closes, so the next family can open its own relays', async () => {
        const parameters = await toParameters();
        const first = await openRelays(parameters);
        await readEcho(parameters.relayListenPort, 'first');

        await first.close();
        const second = await openRelays(parameters);

        expect(await readEcho(parameters.relayListenPort, 'second')).toBe('second');
        expect(second.getTraffic().stream.total.released).toEqual({ units: 2, bytes: 12 });
    });

    it('opens neither relay while the advertised port is taken, and says which port', async () => {
        const taken = await startEchoApi();

        const opened = await AlmLaneNetworkRelays.open({ ...(await toParameters()), relayListenPort: taken });

        expect(opened.left).toEqual({
            relay: 'stream',
            reason: expect.stringMatching(new RegExp(`^port ${taken} did not open: .*EADDRINUSE`))
        });
    });

    it('refuses an impairment its stream cannot apply as a value', async () => {
        const parameters = { ...(await toParameters()), stream: { ...UNIMPAIRED, lossRatio: 0.1 } };

        expect((await AlmLaneNetworkRelays.open(parameters)).left).toEqual({
            relay: 'stream',
            reason: 'lossRatio must be 0 on a stream link, which cannot lose a unit'
        });
    });
});
