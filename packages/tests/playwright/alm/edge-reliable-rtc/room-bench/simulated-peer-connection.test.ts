import { describe, expect, it } from 'vitest';

import { SimulatedNetwork } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-network.ts';
import {
    SimulatedDataChannel,
    SimulatedPeerConnection,
    SimulatedPeerNetwork
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-peer-connection.ts';
import { SimulatedRealm } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-realm.ts';
import { VirtualClock } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/virtual-clock.ts';

async function connectTwoPages() {
    const clock = new VirtualClock(0);
    const peers = new SimulatedPeerNetwork(new SimulatedNetwork(clock), { descriptionMs: 1, handshakeMs: 5, remoteCloseMs: 3 });
    const open = (name: string) => new SimulatedPeerConnection(new SimulatedRealm(name, clock, 1), peers, SimulatedDataChannel);
    const [caller, answerer] = [open('a'), open('b')];
    const heard: string[] = [];
    answerer.addEventListener('datachannel', (event) => {
        const channel = Reflect.get(event, 'channel') as SimulatedDataChannel;
        channel.addEventListener('message', (message) => heard.push((message as MessageEvent<string>).data));
        channel.addEventListener('close', () => heard.push(`closed after ${clock.nowMs() - closedAtMs} ms`));
    });
    const channel = caller.createDataChannel('lane');
    let closedAtMs = 0;
    await clock.runUntilSettled(
        (async () => {
            await caller.setLocalDescription();
            await answerer.setRemoteDescription(caller.localDescription!);
            await answerer.setLocalDescription();
            await caller.setRemoteDescription(answerer.localDescription!);
            await Promise.all([caller, answerer].map((end) => end.addIceCandidate({ candidate: 'candidate:1' })));
        })(),
        1_000
    );
    await clock.runUntil(100);
    const markClosing = () => {
        closedAtMs = clock.nowMs();
    };
    return { clock, caller, answerer, channel, heard, markClosing };
}

describe('two simulated peer connections', () => {
    it('open a channel and pass messages in order', async () => {
        const { clock, caller, answerer, channel, heard } = await connectTwoPages();

        channel.send('one');
        channel.send('two');
        await clock.runUntil(200);

        expect([caller.connectionState, answerer.connectionState]).toEqual(['connected', 'connected']);
        expect(heard).toEqual(['one', 'two']);
    });

    it('tell the other end of a close by its channel and transport, while its connection goes on to say connected', async () => {
        const { clock, caller, answerer, heard, markClosing } = await connectTwoPages();

        markClosing();
        caller.close();
        await clock.runUntil(200);

        expect(heard).toEqual([expect.stringMatching(/^closed after 3\.\d+ ms$/)]);
        expect(answerer.sctp).toEqual({ state: 'closed' });
        expect(answerer.connectionState).toBe('connected');
    });

    it('find a tab that vanished without a word only after the silence that a browser waits for', async () => {
        const { clock, caller, answerer, heard } = await connectTwoPages();

        caller.abandon();
        await clock.runUntil(5_000);
        expect(answerer.connectionState).toBe('connected');
        await clock.runUntil(9_000);

        expect(answerer.connectionState).toBe('disconnected');
        expect(heard).toEqual([]);
    });
});
