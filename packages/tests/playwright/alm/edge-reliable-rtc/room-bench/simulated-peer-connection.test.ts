import { describe, expect, it } from 'vitest';

import { UNIMPAIRED_NETWORK } from '@shared-test/network-impairment/network-impairment.ts';

import { SimulatedNetwork } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-network.ts';
import {
    SimulatedDataChannel,
    SimulatedPeerConnection,
    SimulatedPeerNetwork
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-peer-connection.ts';
import { SimulatedProcessor } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-processor.ts';
import { SimulatedRealm } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-realm.ts';
import { VirtualClock } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/virtual-clock.ts';

const CONNECTED_AT_MS = 100;
const SLOW_NETWORK = { datagram: { ...UNIMPAIRED_NETWORK, latencyMs: 200 }, stream: UNIMPAIRED_NETWORK };
const EVEN_NETWORK = { datagram: UNIMPAIRED_NETWORK, stream: UNIMPAIRED_NETWORK };

/** Two ends that have not agreed yet, and what the answering one hears, each with its time. */
function openTwoPages() {
    const clock = new VirtualClock(0);
    const network = new SimulatedNetwork(clock);
    const peers = new SimulatedPeerNetwork(network, { descriptionMs: 1, handshakeMs: 5, remoteCloseMs: 3 });
    const answererRealm = new SimulatedRealm('b', clock, 1);
    const open = (realm: SimulatedRealm) => new SimulatedPeerConnection(realm, peers, SimulatedDataChannel);
    const [caller, answerer] = [open(new SimulatedRealm('a', clock, 1)), open(answererRealm)];
    const heard: { readonly what: string; readonly atMs: number; }[] = [];
    const hear = (what: string) => heard.push({ what, atMs: clock.nowMs() });
    answerer.addEventListener('connectionstatechange', () => hear(answerer.connectionState));
    answerer.addEventListener('datachannel', (event) => {
        const channel = Reflect.get(event, 'channel') as SimulatedDataChannel;
        channel.addEventListener('message', (message) => hear((message as MessageEvent<string>).data));
        channel.addEventListener('close', () => hear(`${channel.label} closed`));
    });
    return { clock, network, caller, answerer, answererRealm, channel: caller.createDataChannel('lane'), heard };
}

async function connectTwoPages() {
    const room = openTwoPages();
    const { clock, caller, answerer, heard } = room;
    await clock.runUntilSettled(agree(caller, answerer), 1_000);
    await clock.runUntil(CONNECTED_AT_MS);
    heard.splice(0);
    return room;
}

async function agree(caller: SimulatedPeerConnection, answerer: SimulatedPeerConnection): Promise<void> {
    await caller.setLocalDescription();
    await answerer.setRemoteDescription(caller.localDescription!);
    await answerer.setLocalDescription();
    await caller.setRemoteDescription(answerer.localDescription!);
    await Promise.all([caller, answerer].map((end) => end.addIceCandidate({ candidate: 'candidate:1' })));
}

function getHeard(heard: readonly { readonly what: string; }[]): readonly string[] {
    return heard.map(({ what }) => what);
}

/** The times in these tests are what Chromium shows on the trial's relays. */
describe('two simulated peer connections', () => {
    it('open a channel and pass messages in order', async () => {
        const { clock, caller, answerer, channel, heard } = await connectTwoPages();

        channel.send('one');
        channel.send('two');
        await clock.runUntil(200);

        expect([caller.connectionState, answerer.connectionState]).toEqual(['connected', 'connected']);
        expect(getHeard(heard)).toEqual(['one', 'two']);
    });

    it('leave a message that arrives at a busy page waiting for its turn, and count the work on it', async () => {
        const { clock, answererRealm, channel, heard } = await connectTwoPages();
        let machineMs = 0;
        const processor = new SimulatedProcessor(clock, () => machineMs);
        answererRealm.startProcessor(processor);
        answererRealm.schedule(0, () => machineMs += 50);

        channel.send('one');
        channel.send('two');
        await clock.runUntil(CONNECTED_AT_MS + 40);
        expect(getHeard(heard)).toEqual([]);
        await clock.runUntil(200);

        expect(heard).toEqual([{ what: 'one', atMs: CONNECTED_AT_MS + 50 }, { what: 'two', atMs: CONNECTED_AT_MS + 50 }]);
        expect(processor.tasks).toHaveLength(3);
    });

    it('open a channel that is created once they are connected, and bring what is sent on it at once', async () => {
        const { clock, network, caller, heard } = await connectTwoPages();
        network.impair(SLOW_NETWORK);

        const late = caller.createDataChannel('late');
        late.addEventListener('open', () => late.send('hello'));
        await clock.runUntil(150);
        expect(late.readyState).toBe('open');
        await clock.runUntil(1_000);
        late.close();
        await clock.runUntil(2_000);

        expect(getHeard(heard)).toEqual(['hello', 'late closed']);
        expect(heard[0]!.atMs).toBeCloseTo(CONNECTED_AT_MS + 200, 0);
    });

    it('tell the other end of a close by its channel and transport, while its connection goes on to say connected', async () => {
        const { clock, caller, answerer, heard } = await connectTwoPages();

        caller.close();
        await clock.runUntil(200);

        expect(getHeard(heard)).toEqual(['lane closed']);
        expect(heard[0]!.atMs).toBeCloseTo(CONNECTED_AT_MS + 3, 0);
        expect(answerer.sctp).toEqual({ state: 'closed' });
        expect(answerer.connectionState).toBe('connected');
    });

    it('find a tab that vanished without a word only after the silence that a browser waits for', async () => {
        const { clock, caller, answerer, heard } = await connectTwoPages();

        caller.abandon();
        await clock.runUntil(5_000);
        expect(answerer.connectionState).toBe('connected');
        await clock.runUntil(9_000);

        expect(getHeard(heard)).toEqual(['disconnected']);
    });
});

describe('the end of a simulated peer connection', () => {
    it.each(['connection', 'channel'] as const)('lets what was sent just before the %s closed arrive first', async (closed) => {
        const { clock, network, caller, channel, heard } = await connectTwoPages();
        network.impair(SLOW_NETWORK);

        ['one', 'two', 'three'].forEach((text) => channel.send(text));
        (closed === 'connection' ? caller : channel).close();
        await clock.runUntil(1_000);

        expect(getHeard(heard)).toEqual(['one', 'two', 'three', 'lane closed']);
    });

    it('is told once: lost in a stall, the other end finds only silence', async () => {
        const { clock, network, caller, answerer, channel, heard } = await connectTwoPages();
        network.stall();

        channel.send('lost');
        caller.close();
        await clock.runUntil(2_000);
        network.impair(EVEN_NETWORK);
        await clock.runUntil(5_000);
        expect(getHeard(heard)).toEqual([]);
        expect(answerer.sctp).toEqual({ state: 'connected' });
        await clock.runUntil(20_000);

        expect(getHeard(heard)).toEqual(['disconnected', 'failed']);
    });

    it('leaves a channel that closed alone in its living connection, which repeats what a stall lost', async () => {
        const { clock, network, answerer, channel, heard } = await connectTwoPages();
        network.stall();

        channel.send('late');
        channel.close();
        expect(channel.readyState).toBe('closing');
        await clock.runUntil(2_000);
        network.impair(EVEN_NETWORK);
        await clock.runUntil(20_000);

        expect(getHeard(heard)).toEqual(['late', 'lane closed']);
        expect(channel.readyState).toBe('closed');
        expect(answerer.connectionState).toBe('connected');
    });

    it('brings nothing to an end that closed', async () => {
        const { clock, network, answerer, channel, heard } = await connectTwoPages();
        network.impair(SLOW_NETWORK);

        channel.send('too late');
        answerer.close();
        await clock.runUntil(1_000);

        expect(getHeard(heard)).toEqual(['lane closed']);
        expect(channel.readyState).toBe('closed');
    });
});

describe('a peer that closes while the two connect', () => {
    it('is silent to an end that it answered before', async () => {
        const { clock, network, caller, answerer, heard } = openTwoPages();
        network.impair(SLOW_NETWORK);
        await clock.runUntilSettled(agree(caller, answerer), 1_000);
        await clock.runUntil(900);
        caller.close();
        await clock.runUntil(30_000);

        expect(getHeard(heard)).toEqual(['connecting', 'disconnected', 'failed']);
        const [, disconnected, failed] = heard;
        expect(disconnected!.atMs).toBeGreaterThan(6_000);
        expect(disconnected!.atMs).toBeLessThan(9_000);
        expect(failed!.atMs - disconnected!.atMs).toBeCloseTo(10_000, -3);
    });

    it('never answers an end that starts to check only then, and that end fails after 15 s', async () => {
        const { clock, caller, answerer, heard } = openTwoPages();
        const agreed = async () => {
            await caller.setLocalDescription();
            const offer = caller.localDescription!;
            caller.close();
            await answerer.setRemoteDescription(offer);
            await answerer.setLocalDescription();
            await answerer.addIceCandidate({ candidate: 'candidate:1' });
        };
        await clock.runUntilSettled(agreed(), 1_000);
        await clock.runUntil(30_000);

        expect(getHeard(heard)).toEqual(['connecting', 'failed']);
        expect(heard[1]!.atMs - heard[0]!.atMs).toBeCloseTo(15_000, -2);
    });
});
