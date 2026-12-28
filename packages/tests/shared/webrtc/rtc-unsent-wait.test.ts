import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';

import { installNativeRtcRuntime, type NativeRtcRuntime } from '../native-rtc-connection-fixture.ts';
import { DeterministicRtcOfferIds } from './deterministic-rtc-offer-ids.ts';
import { createAgreeingRtcSendClocks } from './rtc-send-clocks-fixture.ts';

let runtime: NativeRtcRuntime;
let peer: QRtcPeerConnection;
let channel: QRtcDataChannel;

describe('how long a data channel\'s unsent bytes have waited', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        runtime = installNativeRtcRuntime();
    });

    afterEach(async () => {
        channel.reset();
        peer.reset();
        await Promise.resolve();
        runtime.dispose();
        vi.useRealTimers();
    });

    it('is nothing on a channel that was handed nothing', async () => {
        await openChannel();
        expect(channel.readUnsentWaitMs()).toBe(0);
    });

    it('grows from the hand-over while none of those bytes leave', async () => {
        const link = await openChannel();
        link.handOver(5_000);
        vi.advanceTimersByTime(400);
        link.handOver(5_000);
        vi.advanceTimersByTime(600);
        expect(channel.readUnsentWaitMs()).toBe(1_000);
    });

    it('starts anew once the marked bytes left, however many wait behind them', async () => {
        const link = await openChannel();
        link.handOver(5_000);
        vi.advanceTimersByTime(300);
        link.handOver(60_000);
        vi.advanceTimersByTime(700);
        link.drain(5_000);
        expect(channel.readUnsentWaitMs()).toBe(0);
        vi.advanceTimersByTime(250);
        expect(channel.readUnsentWaitMs()).toBe(250);
    });

    it('is nothing after a burst that left at once, and counts a later backlog from its own start', async () => {
        const link = await openChannel();
        link.handOver(70_000);
        vi.advanceTimersByTime(100);
        link.drain(70_000);
        vi.advanceTimersByTime(5_000);
        expect(channel.readUnsentWaitMs()).toBe(0);
        link.handOver(5_000);
        vi.advanceTimersByTime(200);
        expect(channel.readUnsentWaitMs()).toBe(200);
    });
});

/** An open channel whose native end holds what it is handed until the test drains it. */
async function openChannel(): Promise<Readonly<{ handOver(bytes: number): void; drain(bytes: number): void; }>> {
    peer = new QRtcPeerConnection({ send: async () => {} }, {
        sessionId: 'self',
        peerSessionId: 'peer',
        token: 'fixture-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 60_000 },
        isPolite: false,
        connectionGeneration: 1
    }, new DeterministicRtcOfferIds());
    peer.connect();
    channel = new QRtcDataChannel(peer, {
        faultPort: createPassThroughTransportFaultPort(),
        clocks: createAgreeingRtcSendClocks(),
        peerId: 'peer',
        dataChannelName: 'alm'
    });
    channel.connect(true);
    const native = runtime.createdConnections.at(-1)!.channels[0]!;
    await native.open();
    vi.spyOn(native, 'send').mockImplementation((data) => {
        native.bufferedAmount += String(data).length;
    });
    return {
        handOver: (bytes) => void channel.sendRaw('x'.repeat(bytes)),
        drain: (bytes) => {
            native.bufferedAmount -= bytes;
        }
    };
}
