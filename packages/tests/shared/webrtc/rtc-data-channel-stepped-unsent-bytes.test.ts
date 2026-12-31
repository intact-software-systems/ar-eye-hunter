import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';

import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel, type RtcDataChannelFlowControlPolicy } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';

import {
    installNativeRtcRuntime,
    type NativeRtcRuntime,
    type SimulatedNativeRtcDataChannel
} from '../native-rtc-connection-fixture.ts';
import { DeterministicRtcOfferIds } from './deterministic-rtc-offer-ids.ts';
import { createAgreeingRtcSendClocks } from './rtc-send-clocks-fixture.ts';

const KIB = 1_024;
/** Chromium tells a page of a drop after more than this, or at zero (`kMinBufferedAmountDiffToTriggerCallback`). */
const TOLD_AFTER_BYTES = 100 * KIB;

/** A native channel whose page is told of its unsent bytes as Chromium tells it. */
class SteppedChannel {
    private readonly native: SimulatedNativeRtcDataChannel;
    private unsentBytes: number;

    constructor(native: SimulatedNativeRtcDataChannel, unsentBytes: number) {
        this.native = native;
        this.unsentBytes = unsentBytes;
        native.bufferedAmount = unsentBytes;
    }

    async sendOn(bytes: number): Promise<void> {
        this.unsentBytes -= bytes;
        const told = this.native.bufferedAmount;
        if (this.unsentBytes === 0 || told - this.unsentBytes > TOLD_AFTER_BYTES) {
            this.native.bufferedAmount = this.unsentBytes;
            if (told > this.native.bufferedAmountLowThreshold && this.unsentBytes <= this.native.bufferedAmountLowThreshold) {
                await this.native.drain();
            }
        }
    }
}

let nativeRuntime: NativeRtcRuntime;

beforeEach(() => {
    nativeRuntime = installNativeRtcRuntime();
    onTestFinished(() => nativeRuntime.dispose());
});

async function openChannel(flowControl: RtcDataChannelFlowControlPolicy) {
    const peer = new QRtcPeerConnection(
        { send: async () => {} },
        {
            sessionId: 'self',
            peerSessionId: 'peer',
            token: 'fixture-token',
            iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 60_000 },
            isPolite: false,
            connectionGeneration: 1
        },
        new DeterministicRtcOfferIds()
    );
    onTestFinished(() => {
        peer.reset();
    });
    peer.connect();
    const channel = new QRtcDataChannel(peer, {
        faultPort: createPassThroughTransportFaultPort(),
        clocks: createAgreeingRtcSendClocks(),
        peerId: 'peer',
        dataChannelName: 'lane',
        flowControl
    });
    onTestFinished(() => channel.reset());
    channel.connect(true);
    const native = nativeRuntime.createdConnections[0]!.channels[0]!;
    await native.open();
    return { channel, native };
}

describe('a channel of Chromium, which tells its unsent bytes in steps', () => {
    // Fails today: the limit of 64 KiB is under one step, so the page is told 64 KiB until nothing is left.
    it.fails('takes a frame on the reliable lane once 60 of its 64 KiB have left', async () => {
        const { channel, native } = await openChannel({});
        const stepped = new SteppedChannel(native, 64 * KIB);

        await stepped.sendOn(60 * KIB);

        expect(channel.sendJson({ value: 1 }).status).toBe('sent');
    });

    // Fails today: the low mark of 16 KiB is passed unseen, so what waits leaves only when nothing is left.
    it.fails('lets the newest waiting value leave at the low mark of the realtime lane', async () => {
        const { channel, native } = await openChannel({
            highWatermarkBytes: 64 * KIB,
            lowWatermarkBytes: 16 * KIB,
            overflow: 'replace-by-key'
        });
        const stepped = new SteppedChannel(native, 64 * KIB);
        channel.sendJson({ value: 1 }, { key: 'pose' });

        await stepped.sendOn(50 * KIB);

        expect(native.sent).toHaveLength(1);
    });

    it('takes a frame again after one step when its limit lies above it', async () => {
        const { channel, native } = await openChannel({ highWatermarkBytes: 256 * KIB, lowWatermarkBytes: 64 * KIB });
        const stepped = new SteppedChannel(native, 256 * KIB);
        const refused = channel.sendJson({ value: 1 }).status;

        await stepped.sendOn(TOLD_AFTER_BYTES + 1);

        expect([refused, channel.sendJson({ value: 2 }).status]).toEqual(['dropped', 'sent']);
    });

    it('takes a frame larger than its limit as soon as nothing is left, and the next one after that', async () => {
        const { channel, native } = await openChannel({ highWatermarkBytes: 16 * KIB, lowWatermarkBytes: 4 * KIB });
        const largeFrame = { value: 'x'.repeat(60 * KIB) };
        const first = channel.sendJson(largeFrame).status;
        const stepped = new SteppedChannel(native, 60 * KIB);
        const whileFirstLeaves = channel.sendJson(largeFrame).status;

        await stepped.sendOn(60 * KIB);

        expect([first, whileFirstLeaves, channel.sendJson(largeFrame).status]).toEqual(['sent', 'dropped', 'sent']);
    });
});
