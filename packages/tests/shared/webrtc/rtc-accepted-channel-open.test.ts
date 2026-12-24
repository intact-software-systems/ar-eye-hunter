import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel, type RtcDataChannelFlowControlPolicy, type RtcDataChannelPayload } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';
import { isOpenRtcChannelHealth } from '@shared/webrtc/rtc-data-channel-open-state.ts';

import {
    installNativeRtcRuntime,
    NativeRtcRuntime,
    SimulatedNativeRtcDataChannel,
    SimulatedNativeRtcPeerConnection
} from '../native-rtc-connection-fixture.ts';
import { DeterministicRtcOfferIds } from './deterministic-rtc-offer-ids.ts';
import { createAgreeingRtcSendClocks } from './rtc-send-clocks-fixture.ts';

const ACCEPTED_CHANNEL_SETTLE_MS = 1_000;
const HIGH_WATERMARK_BYTES = 32 * 1024;
const MICROTASKS_OF_ONE_TASK = 200;

let runtime: NativeRtcRuntime;
let peerConnection: QRtcPeerConnection;
let native: SimulatedNativeRtcPeerConnection;

beforeEach(() => {
    runtime = installNativeRtcRuntime();
    peerConnection = new QRtcPeerConnection({ send: async () => {} }, {
        sessionId: 'self',
        token: 'fixture-token',
        peerSessionId: 'peer-1',
        iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 60_000 },
        isPolite: false,
        connectionGeneration: 1
    }, new DeterministicRtcOfferIds());
    peerConnection.connect();
    native = runtime.createdConnections[0];
});

afterEach(() => {
    peerConnection.reset();
    runtime.dispose();
});

describe('a lane that accepted its channel', () => {
    it.each(
        [
            { burst: 'many distinct values', overflow: 'replace-by-key', count: 40, bytes: 1_000 },
            { burst: 'one large value', overflow: 'replace-by-key', count: 1, bytes: 40_000 },
            { burst: 'many distinct values', overflow: 'queue', count: 40, bytes: 1_000 },
            { burst: 'many distinct values', overflow: 'drop-old', count: 40, bytes: 1_000 },
            { burst: 'many distinct values', overflow: 'drop-new', count: 40, bytes: 1_000 }
        ] as const
    )('still sends after $burst waited for it on a $overflow lane', async ({ overflow, count, bytes }) => {
        const lane = createLane({ overflow, highWatermarkBytes: HIGH_WATERMARK_BYTES, lowWatermarkBytes: 8 * 1024, maxQueueItems: 64 });
        lane.connect(false);
        const waiting = Array.from({ length: count }, async (_value, index) => {
            await lane.waitUntilOpen(1_000);
            return lane.sendRaw('x'.repeat(bytes), { key: `value-${index}` });
        });
        const channel = await receiveChromiumChannel();
        await openChromiumChannel(lane, channel);
        await Promise.all(waiting);

        await vi.waitFor(() => expect(lane.readHealth()).toMatchObject({ bufferedAmount: 0, queuedItemCount: 0 }));
        expect(lane.sendRaw('later').status).toBe('sent');
    });

    it('reads as connecting, and refuses a direct send, until the task after the open event', async () => {
        const lane = createLane({});
        const opened: string[] = [];
        lane.onRtcCallbacksDo('observer', {
            onOpen: async () => {
                opened.push(lane.sendRaw('from-open').status);
            }
        });
        lane.connect(false);
        const channel = await receiveChromiumChannel();
        channel.readyState = 'open';

        expect(lane.readHealth()).toMatchObject({ state: 'Connecting', readyState: 'connecting' });
        expect(lane.sendRaw('too-early')).toMatchObject({ status: 'closed', reason: 'Data channel not open' });

        await openChromiumChannel(lane, channel);
        expect(lane.readHealth()).toMatchObject({ state: 'Open', readyState: 'open' });
        expect(opened).toEqual(['sent']);
        expect(channel.sent).toEqual(['from-open']);
    });

    it('answers a message that arrives before the task it opens in', async () => {
        const lane = createLane({});
        const answers: string[] = [];
        const opened: string[] = [];
        lane.onRtcCallbacksDo('observer', {
            onOpen: async () => {
                opened.push('open');
            }
        });
        lane.onRawMessageDo('observer', {
            onMessage: async () => {
                answers.push(lane.sendRaw('answer').status);
            }
        });
        lane.connect(false);
        const channel = await receiveChromiumChannel();
        const opening = channel.open();
        await channel.receive('question');
        await opening;
        await readTaskEnd();

        expect(answers).toEqual(['sent']);
        expect(opened).toEqual(['open']);
    });

    it('delivers messages in order while its open callbacks still run', async () => {
        const lane = createLane({});
        const received: RtcDataChannelPayload[] = [];
        const opening = Promise.withResolvers<void>();
        lane.onRtcCallbacksDo('observer', { onOpen: async () => await opening.promise });
        lane.onRawMessageDo('observer', {
            onMessage: async (data) => {
                received.push(data);
            }
        });
        lane.connect(false);
        const channel = await receiveChromiumChannel();
        void channel.open();
        void channel.receive('first');
        void channel.receive('second');
        await readTaskEnd();
        expect(received).toEqual(['first', 'second']);
        opening.resolve();
    });

    it('does not open when its channel is closing by the task it would open in', async () => {
        const lane = createLane({});
        const opened: string[] = [];
        lane.onRtcCallbacksDo('observer', {
            onOpen: async () => {
                opened.push('open');
            }
        });
        lane.connect(false);
        const channel = await receiveChromiumChannel();
        const opening = channel.open();
        channel.readyState = 'closing';
        await opening;
        await readTaskEnd();

        expect(opened).toEqual([]);
        expect(lane.readHealth().state).toBe('Connecting');
    });

    it('waits again when the peer replaces its open channel', async () => {
        const lane = createLane({});
        lane.connect(false);
        await openChromiumChannel(lane, await receiveChromiumChannel());
        const replacement = await receiveChromiumChannel();
        replacement.readyState = 'open';

        expect(lane.readHealth()).toMatchObject({ state: 'Connecting', readyState: 'connecting' });
        expect(lane.sendRaw('too-early').status).toBe('closed');

        await openChromiumChannel(lane, replacement);
        expect(lane.sendRaw('later').status).toBe('sent');
        expect(replacement.sent).toEqual(['later']);
    });

    it('does not open when its channel closes in the task that opened it', async () => {
        const lane = createLane({});
        const lifecycle: string[] = [];
        lane.onRtcCallbacksDo('observer', {
            onOpen: async () => {
                lifecycle.push('open');
            },
            onClose: async () => {
                lifecycle.push('close');
            }
        });
        lane.connect(false);
        const wait = lane.waitUntilOpen(1_000);
        const channel = await receiveChromiumChannel();
        const opening = openChromiumChannel(lane, channel);
        await channel.close();
        await opening;

        await expect(wait).resolves.toBe(false);
        expect(lifecycle).toEqual(['close']);
        expect(lane.readHealth()).toMatchObject({ state: 'Closed', readyState: undefined });
    });

    it('closes a channel that the browser reported open and then left connecting, so the peer can replace it', async () => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const lane = createLane({});
        const lifecycle: string[] = [];
        lane.onRtcCallbacksDo('observer', {
            onOpen: async () => {
                lifecycle.push('open');
            },
            onClose: async () => {
                lifecycle.push('close');
            }
        });
        lane.connect(false);
        const halfDead = await receiveChromiumChannel();
        await openChromiumChannel(lane, halfDead);
        expect(lane.isOpen()).toBe(true);
        halfDead.readyState = 'connecting';
        expect(lane.isOpen()).toBe(false);
        await halfDead.receive('a frame of the peer still arrives');
        expect(lifecycle).toEqual(['open']);

        await vi.advanceTimersByTimeAsync(ACCEPTED_CHANNEL_SETTLE_MS);
        expect(halfDead.readyState).toBe('closed');
        expect(lifecycle).toEqual(['open', 'close']);
        expect(lane.isReadyToConnect()).toBe(true);

        lane.connect(false);
        const replacement = await receiveChromiumChannel();
        await openChromiumChannel(lane, replacement);
        await vi.advanceTimersByTimeAsync(ACCEPTED_CHANNEL_SETTLE_MS);
        expect(lifecycle).toEqual(['open', 'close', 'open']);
        expect(lane.sendRaw('later').status).toBe('sent');
    });

    it('ends the lane itself when the browser reports no close for the half-open channel', async () => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const lane = createLane({});
        const lifecycle: string[] = [];
        lane.onRtcCallbacksDo('observer', {
            onClose: async () => {
                lifecycle.push('close');
            }
        });
        lane.connect(false);
        const halfDead = await receiveChromiumChannel();
        await openChromiumChannel(lane, halfDead);
        halfDead.readyState = 'connecting';
        let isCloseAsked = false;
        vi.spyOn(halfDead, 'close').mockImplementation(async () => {
            isCloseAsked = true;
        });

        await vi.advanceTimersByTimeAsync(ACCEPTED_CHANNEL_SETTLE_MS);
        expect(isCloseAsked).toBe(true);
        expect(lifecycle).toEqual(['close']);
        expect(lane.isReadyToConnect()).toBe(true);
    });

    it('leaves a channel alone that the peer replaced before the check', async () => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const lane = createLane({});
        lane.connect(false);
        const first = await receiveChromiumChannel();
        await openChromiumChannel(lane, first);
        await vi.advanceTimersByTimeAsync(ACCEPTED_CHANNEL_SETTLE_MS / 2);
        const replacement = await receiveChromiumChannel();
        await openChromiumChannel(lane, replacement);
        first.readyState = 'connecting';

        await vi.advanceTimersByTimeAsync(ACCEPTED_CHANNEL_SETTLE_MS / 2);
        expect(lane.sendRaw('later').status).toBe('sent');
        expect(replacement.sent).toEqual(['later']);
    });

    it('tells every reader that it is not open while its channel fell back, and ends a wait when it is open again', async () => {
        const lane = createLane({});
        const opened: string[] = [];
        lane.onRtcCallbacksDo('observer', {
            onOpen: async () => {
                opened.push('open');
            }
        });
        lane.connect(false);
        const channel = await receiveChromiumChannel();
        await openChromiumChannel(lane, channel);
        channel.readyState = 'connecting';

        expect(lane.readHealth()).toMatchObject({ state: 'Connecting', readyState: 'connecting' });
        expect(isOpenRtcChannelHealth(lane.readHealth())).toBe(false);
        const waiting = lane.waitUntilOpen(500);
        void channel.open();

        await expect(waiting).resolves.toBe(true);
        expect(lane.readHealth()).toMatchObject({ state: 'Open', readyState: 'open' });
        expect(opened).toEqual(['open']);
    });

    it('keeps a channel that is open again after it read as connecting', async () => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const lane = createLane({});
        lane.connect(false);
        const channel = await receiveChromiumChannel();
        await openChromiumChannel(lane, channel);
        channel.readyState = 'connecting';
        await vi.advanceTimersByTimeAsync(2);
        void channel.open();

        await vi.advanceTimersByTimeAsync(ACCEPTED_CHANNEL_SETTLE_MS);
        expect(lane.sendRaw('later').status).toBe('sent');
        expect(channel.sent).toEqual(['later']);
    });
});

it('opens a lane that created its channel in the open event itself', async () => {
    const lane = createLane({});
    lane.connect(true);
    void native.channels[0].open();
    expect(lane.readHealth()).toMatchObject({ state: 'Open', readyState: 'open' });
    expect(lane.sendRaw('at-open').status).toBe('sent');
});

function createLane(flowControl: RtcDataChannelFlowControlPolicy): QRtcDataChannel {
    return new QRtcDataChannel(peerConnection, {
        faultPort: createPassThroughTransportFaultPort(),
        clocks: createAgreeingRtcSendClocks(),
        peerId: 'peer-1',
        dataChannelName: 'lane',
        flowControl
    });
}

/**
 * A remotely created channel as Chromium 159 was measured to run it (D1162): bytes sent inside the task of its `open`
 * event leave, but are never taken off `bufferedAmount` until a later send; a send in any later task is reported.
 */
class ChromiumAcceptedChannel extends SimulatedNativeRtcDataChannel {
    private reportsSends = false;

    startReporting(): void {
        this.reportsSends = true;
    }

    override send(data: string | Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>): void {
        super.send(data);
        this.bufferedAmount += typeof data === 'string' ? data.length : 0;
        if (this.reportsSends) {
            setTimeout(() => {
                this.bufferedAmount = 0;
                void this.drain();
            }, 0);
        }
    }
}

async function receiveChromiumChannel(): Promise<ChromiumAcceptedChannel> {
    const channel = new ChromiumAcceptedChannel('lane');
    native.createDataChannel = () => {
        native.channels.push(channel);
        return channel;
    };
    await native.receiveDataChannel('lane');
    return channel;
}

/** Runs the open event with every microtask it starts, which is its whole task, and only then starts the reports. */
async function openChromiumChannel(lane: QRtcDataChannel, channel: ChromiumAcceptedChannel): Promise<void> {
    void channel.open();
    for (let turn = 0; turn < MICROTASKS_OF_ONE_TASK; turn++) {
        await Promise.resolve();
    }
    channel.startReporting();
    await lane.waitUntilOpen(1_000);
}

async function readTaskEnd(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
}
