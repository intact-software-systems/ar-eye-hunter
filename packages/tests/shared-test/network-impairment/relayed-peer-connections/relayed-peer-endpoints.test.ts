import { createSocket, type Socket } from 'node:dgram';
import { setImmediate as waitForNextTurn } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { NetworkImpairmentDatagramRelay } from '@shared-test/network-impairment/network-impairment-datagram-relay.ts';
import type { NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';
import { RelayedPeerEndpoints } from '@shared-test/network-impairment/relayed-peer-connections/relayed-peer-endpoints.ts';

import { createCountingElapsedTimers, type CountingElapsedTimers } from '../counting-elapsed-timers.ts';

interface RelayedEndpoints {
    readonly relay: NetworkImpairmentDatagramRelay;
    readonly timers: CountingElapsedTimers;
    readonly endpoints: RelayedPeerEndpoints;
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
/** Longer than any test: a wait of this length ends only by a registration. */
const WAIT_THAT_DOES_NOT_PASS_MS = 600_000;
const WAIT = { timeout: 4000, interval: 2 };

const openRelays: NetworkImpairmentDatagramRelay[] = [];
const openSockets: Socket[] = [];

function openRelayedEndpoints(registrationWaitMs: number): RelayedEndpoints {
    const timers = createCountingElapsedTimers();
    const relay = NetworkImpairmentDatagramRelay.create({ impairment: UNIMPAIRED, timers }).right;
    if (relay === undefined) {
        throw new Error('The unimpaired relay was refused.');
    }
    openRelays.push(relay);
    return { relay, timers, endpoints: new RelayedPeerEndpoints({ relay, timers, registrationWaitMs }) };
}

/** A UDP host candidate as a browser hides it behind an mDNS name; only its port tells one from another. */
function toMdnsHostCandidate(port: number): string {
    return `candidate:1 1 udp 2113937151 7f0e7a5c-3b4f-4f0c-9a47-1d6a3c0f5e21.local ${port} typ host generation 0 ufrag ZcAI`;
}

function toStandInHostCandidate(standInPort: number | undefined): string {
    return `candidate:1 1 udp 2113937151 127.0.0.1 ${standInPort} typ host generation 0 ufrag ZcAI`;
}

function findStandInPort(endpoints: RelayedPeerEndpoints, endpointName: string): number | undefined {
    return endpoints.getStandIns().find((standIn) => standIn.endpointName === endpointName)?.standInPort;
}

async function bindLoopbackSocket(): Promise<Socket> {
    const socket = createSocket('udp4');
    openSockets.push(socket);
    await new Promise<void>((resolve) => socket.bind(0, LOOPBACK_ADDRESS, resolve));
    return socket;
}

afterEach(async () => {
    await Promise.all(openRelays.splice(0).map((relay) => relay.close()));
    await Promise.all(openSockets.splice(0).map((socket) => new Promise<void>((resolve) => socket.close(() => resolve()))));
});

describe('relayed peer endpoints', () => {
    it('names each gathered UDP host port by page label, peer connection and candidate, in the order they appear', async () => {
        const { endpoints } = openRelayedEndpoints(WAIT_THAT_DOES_NOT_PASS_MS);
        const register = (pageLabel: string, peerConnectionId: string, candidate: string): void =>
            endpoints.registerLocalCandidate({ pageLabel, peerConnectionId, candidate });

        register('alice', 'document-1/1', toMdnsHostCandidate(50_001));
        register('alice', 'document-1/1', 'candidate:2 1 tcp 1518280447 192.0.2.2 9 typ host tcptype active');
        register('alice', 'document-1/1', 'candidate:3 1 udp 2122260223 192.0.2.2 50002 typ host generation 0');
        register('alice', 'document-1/1', toMdnsHostCandidate(50_001));
        register('alice', 'document-1/2', toMdnsHostCandidate(50_003));
        register('bob', 'document-1/1', toMdnsHostCandidate(50_004));
        register('alice', 'document-2/1', toMdnsHostCandidate(50_005));
        register('alice', 'document-1/2', toMdnsHostCandidate(50_006));
        await vi.waitFor(() => expect(endpoints.getStandIns()).toHaveLength(6), WAIT);

        expect(endpoints.getStandIns().map(({ endpointName, realHost, realPort }) => ({ endpointName, realHost, realPort })))
            .toEqual([
                { endpointName: 'alice/pc1/c1', realHost: LOOPBACK_ADDRESS, realPort: 50_001 },
                { endpointName: 'alice/pc1/c2', realHost: '192.0.2.2', realPort: 50_002 },
                { endpointName: 'alice/pc2/c1', realHost: LOOPBACK_ADDRESS, realPort: 50_003 },
                { endpointName: 'bob/pc1/c1', realHost: LOOPBACK_ADDRESS, realPort: 50_004 },
                { endpointName: 'alice/pc3/c1', realHost: LOOPBACK_ADDRESS, realPort: 50_005 },
                { endpointName: 'alice/pc2/c2', realHost: LOOPBACK_ADDRESS, realPort: 50_006 }
            ]);
        expect(endpoints.getStandInFailures()).toEqual([]);
    });

    it('answers a remote candidate with a stand-in that carries packets to the registered port under its name', async () => {
        const { relay, endpoints } = openRelayedEndpoints(WAIT_THAT_DOES_NOT_PASS_MS);
        const alice = await bindLoopbackSocket();
        const bob = await bindLoopbackSocket();
        const receivedByBob: string[] = [];
        bob.on('message', (packet) => receivedByBob.push(packet.toString('utf8')));
        endpoints.registerLocalCandidate({ pageLabel: 'alice', peerConnectionId: 'a', candidate: toMdnsHostCandidate(alice.address().port) });
        endpoints.registerLocalCandidate({ pageLabel: 'bob', peerConnectionId: 'b', candidate: toMdnsHostCandidate(bob.address().port) });

        const standInCandidate = await endpoints.toStandInCandidate(toMdnsHostCandidate(bob.address().port));
        const bobStandInPort = findStandInPort(endpoints, 'bob/pc1/c1');
        alice.send('through the stand-in', bobStandInPort, LOOPBACK_ADDRESS);
        await vi.waitFor(() => expect(receivedByBob).toEqual(['through the stand-in']), WAIT);

        expect(standInCandidate).toBe(toStandInHostCandidate(bobStandInPort));
        expect(bobStandInPort).not.toBe(bob.address().port);
        expect([...relay.getCounts().byLinkName.keys()]).toEqual(['alice/pc1/c1>bob/pc1/c1']);
    });

    it('answers no candidate, and opens no stand-in, for a remote candidate that cannot be relayed', async () => {
        const { endpoints } = openRelayedEndpoints(WAIT_THAT_DOES_NOT_PASS_MS);

        const answers = await Promise.all([
            endpoints.toStandInCandidate('candidate:2 1 tcp 1518280447 192.0.2.2 9 typ host tcptype active'),
            endpoints.toStandInCandidate('candidate:3 1 udp 1677729535 203.0.113.7 46154 typ srflx raddr 192.0.2.2 rport 39102'),
            endpoints.toStandInCandidate('candidate:4 1 udp 2122197247 2001:db8::1 51472 typ host generation 0')
        ]);

        expect(answers).toEqual([undefined, undefined, undefined]);
        expect(endpoints.getStandIns()).toEqual([]);
    });

    it('holds a remote candidate that arrives before its registration until the registration names its port', async () => {
        const { timers, endpoints } = openRelayedEndpoints(WAIT_THAT_DOES_NOT_PASS_MS);
        let answered = false;

        const answer = endpoints.toStandInCandidate(toMdnsHostCandidate(50_001));
        const sameAnswer = endpoints.toStandInCandidate(toMdnsHostCandidate(50_001));
        void answer.then(() => {
            answered = true;
        });
        await waitForNextTurn();
        const answeredBeforeRegistration = answered;
        const armedTimerCountWhileWaiting = timers.getArmedTimerCount();
        endpoints.registerLocalCandidate({ pageLabel: 'bob', peerConnectionId: 'b', candidate: toMdnsHostCandidate(50_001) });

        expect(answeredBeforeRegistration).toBe(false);
        expect(armedTimerCountWhileWaiting).toBe(1);
        expect(await answer).toBe(toStandInHostCandidate(findStandInPort(endpoints, 'bob/pc1/c1')));
        expect(await sameAnswer).toBe(await answer);
        expect(endpoints.getStandIns().map((standIn) => standIn.endpointName)).toEqual(['bob/pc1/c1']);
        expect(timers.getArmedTimerCount()).toBe(0);
    });

    it('names a remote port that no page registers in time by the order such ports were first asked for', async () => {
        const { endpoints } = openRelayedEndpoints(20);

        const [second, first] = await Promise.all([
            endpoints.toStandInCandidate(toMdnsHostCandidate(50_002)),
            endpoints.toStandInCandidate('candidate:9 1 udp 2122260223 192.0.2.2 50001 typ host generation 0')
        ]);
        endpoints.registerLocalCandidate({ pageLabel: 'bob', peerConnectionId: 'b', candidate: toMdnsHostCandidate(50_002) });
        endpoints.registerLocalCandidate({ pageLabel: 'bob', peerConnectionId: 'b', candidate: toMdnsHostCandidate(50_003) });
        await vi.waitFor(() => expect(endpoints.getStandIns()).toHaveLength(3), WAIT);

        expect(endpoints.getStandIns().map(({ endpointName, realHost, realPort }) => ({ endpointName, realHost, realPort })))
            .toEqual([
                { endpointName: 'unregistered-1', realHost: LOOPBACK_ADDRESS, realPort: 50_002 },
                { endpointName: 'unregistered-2', realHost: '192.0.2.2', realPort: 50_001 },
                { endpointName: 'bob/pc1/c1', realHost: LOOPBACK_ADDRESS, realPort: 50_003 }
            ]);
        expect(second).toBe(toStandInHostCandidate(findStandInPort(endpoints, 'unregistered-1')));
        expect(first).toBe(
            `candidate:9 1 udp 2122260223 127.0.0.1 ${findStandInPort(endpoints, 'unregistered-2')} typ host generation 0`
        );
    });

    it('rewrites a session description with the stand-in of each registered candidate and removes the others', async () => {
        const { endpoints } = openRelayedEndpoints(WAIT_THAT_DOES_NOT_PASS_MS);
        endpoints.registerLocalCandidate({ pageLabel: 'bob', peerConnectionId: 'b', candidate: toMdnsHostCandidate(50_001) });
        const sdp = [
            'v=0',
            'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
            `a=${toMdnsHostCandidate(50_001)}`,
            'a=candidate:2 1 tcp 1518280447 192.0.2.2 9 typ host tcptype active',
            'a=end-of-candidates',
            'a=mid:0',
            ''
        ].join('\r\n');

        const standInSdp = await endpoints.toStandInSdp(sdp);

        expect(standInSdp).toBe(
            [
                'v=0',
                'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
                `a=${toStandInHostCandidate(findStandInPort(endpoints, 'bob/pc1/c1'))}`,
                'a=end-of-candidates',
                'a=mid:0',
                ''
            ].join('\r\n')
        );
    });

    it('removes a candidate whose stand-in could not be opened, and says why', async () => {
        const { relay, endpoints } = openRelayedEndpoints(WAIT_THAT_DOES_NOT_PASS_MS);
        await relay.close();
        endpoints.registerLocalCandidate({ pageLabel: 'bob', peerConnectionId: 'b', candidate: toMdnsHostCandidate(50_001) });

        const answer = await endpoints.toStandInCandidate(toMdnsHostCandidate(50_001));
        const standInSdp = await endpoints.toStandInSdp(`v=0\r\na=${toMdnsHostCandidate(50_001)}\r\na=mid:0\r\n`);

        expect(answer).toBeUndefined();
        expect(standInSdp).toBe('v=0\r\na=mid:0\r\n');
        expect(endpoints.getStandIns()).toEqual([]);
        expect(endpoints.getStandInFailures()).toEqual([{ kind: 'relay-closed' }]);
    });

    it('answers each request of a page as the page reads it', async () => {
        const { endpoints } = openRelayedEndpoints(WAIT_THAT_DOES_NOT_PASS_MS);

        const registered = await endpoints.answerPageRequest('bob', {
            kind: 'local-candidate',
            peerConnectionId: 'b',
            candidate: toMdnsHostCandidate(50_001)
        });
        const relayed = await endpoints.answerPageRequest('alice', { kind: 'remote-candidate', candidate: toMdnsHostCandidate(50_001) });
        const removed = await endpoints.answerPageRequest('alice', {
            kind: 'remote-candidate',
            candidate: 'candidate:2 1 tcp 1518280447 192.0.2.2 9 typ host tcptype active'
        });
        const described = await endpoints.answerPageRequest('alice', {
            kind: 'remote-description',
            sdp: `v=0\r\na=${toMdnsHostCandidate(50_001)}\r\n`
        });
        const bobStandInPort = findStandInPort(endpoints, 'bob/pc1/c1');

        expect(registered).toBeNull();
        expect(relayed).toBe(toStandInHostCandidate(bobStandInPort));
        expect(removed).toBeNull();
        expect(described).toBe(`v=0\r\na=${toStandInHostCandidate(bobStandInPort)}\r\n`);
    });
});
