import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';

import { installNativeRtcRuntime, type NativeRtcRuntime } from '../native-rtc-connection-fixture.ts';
import { DeterministicRtcOfferIds } from './deterministic-rtc-offer-ids.ts';

const SERVER_START_EPOCH_MS = Date.parse('2026-01-01T00:00:00Z');
const LIFETIME_MS = 5_000;

let runtime: NativeRtcRuntime;
let channel: QRtcDataChannel;
let peer: QRtcPeerConnection;
let isServerClockCalibrated: boolean;
let onServerClockRead: () => void;

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(SERVER_START_EPOCH_MS);
    runtime = installNativeRtcRuntime();
    isServerClockCalibrated = true;
    onServerClockRead = () => {};
});

afterEach(async () => {
    channel.reset();
    peer.reset();
    await Promise.resolve();
    runtime.dispose();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('RTC send deadline clock', () => {
    it.each([-60_000, -LIFETIME_MS, 0, LIFETIME_MS, 60_000])(
        'judges a deadline by the server clock when the device clock is %i ms ahead of it',
        async (deviceAheadMs) => {
            const { native, readServerEpochMs } = await openChannel();
            moveDeviceClock(deviceAheadMs);

            const live = channel.sendRaw('live', { expiresAtEpochMs: readServerEpochMs() + 1 });
            const elapsed = channel.sendRaw('elapsed', { expiresAtEpochMs: readServerEpochMs() });

            expect(live.status).toBe('sent');
            expect(elapsed.status).toBe('expired');
            expect(native.sent).toEqual(['live']);
        }
    );

    it.each([-60_000, 60_000])(
        'keeps a waiting send until its server deadline when the device clock jumps %i ms',
        async (jumpMs) => {
            const { native, readServerEpochMs } = await openChannel();
            const outcomes: string[] = [];
            native.bufferedAmount = 10;
            channel.sendRaw('waiting', {
                expiresAtEpochMs: readServerEpochMs() + LIFETIME_MS,
                onSettled: ({ status }) => {
                    outcomes.push(status);
                }
            });

            moveDeviceClock(jumpMs);
            await vi.advanceTimersByTimeAsync(LIFETIME_MS - 1);
            expect(outcomes).toEqual([]);
            await vi.advanceTimersByTimeAsync(1);

            expect(outcomes).toEqual(['expired']);
            expect(channel.readHealth().queuedItemCount).toBe(0);
        }
    );

    it('submits a waiting send that is still inside its server deadline after the device clock jumped ahead', async () => {
        const { native, readServerEpochMs } = await openChannel();
        native.bufferedAmount = 10;
        channel.sendRaw('waiting', { expiresAtEpochMs: readServerEpochMs() + LIFETIME_MS });

        moveDeviceClock(60_000);
        native.bufferedAmount = 0;
        await native.drain();

        expect(native.sent).toEqual(['waiting']);
    });

    it('measures the age of a waiting send on the device clock its creation was read from', async () => {
        const { native } = await openChannel();
        moveDeviceClock(60_000);
        const outcomes: string[] = [];
        native.bufferedAmount = 10;
        channel.sendRaw('replaceable', {
            maxAgeMs: 100,
            onSettled: ({ status }) => {
                outcomes.push(status);
            }
        });

        await vi.advanceTimersByTimeAsync(100);
        expect(outcomes).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);

        expect(outcomes).toEqual(['expired']);
    });

    it('refuses a send with a deadline as closed, not expired, while no server time is held', async () => {
        const { native, readServerEpochMs } = await openChannel();
        const expiresAtEpochMs = readServerEpochMs() + LIFETIME_MS;
        isServerClockCalibrated = false;

        expect(channel.sendRaw('deadline', { expiresAtEpochMs })).toMatchObject({
            status: 'closed',
            reason: 'Server time is unavailable to judge the send deadline'
        });
        expect(channel.sendRaw('no deadline', { maxAgeMs: 100 }).status).toBe('sent');
        expect(native.sent).toEqual(['no deadline']);
    });

    it('closes a waiting send with a deadline when the server time is lost, and keeps one without', async () => {
        const { native, readServerEpochMs } = await openChannel();
        const outcomes: string[] = [];
        native.bufferedAmount = 10;
        channel.sendRaw('deadline', {
            expiresAtEpochMs: readServerEpochMs() + LIFETIME_MS,
            onSettled: ({ status }) => {
                outcomes.push(status);
            }
        });
        channel.sendRaw('no deadline');

        isServerClockCalibrated = false;
        native.bufferedAmount = 0;
        await native.drain();

        expect(outcomes).toEqual(['closed']);
        expect(native.sent).toEqual(['no deadline']);
        expect(channel.readHealth().counters.droppedStale).toBe(0);
    });

    it('closes a waiting send once at its deadline when the server time was lost meanwhile, and arms nothing more', async () => {
        const { native, readServerEpochMs } = await openChannel();
        const outcomes: string[] = [];
        const idleTimerCount = vi.getTimerCount();
        native.bufferedAmount = 10;
        channel.sendRaw('waiting', {
            expiresAtEpochMs: readServerEpochMs() + LIFETIME_MS,
            onSettled: ({ status }) => {
                outcomes.push(status);
            }
        });
        expect(vi.getTimerCount()).toBe(idleTimerCount + 1);

        isServerClockCalibrated = false;
        await vi.advanceTimersByTimeAsync(LIFETIME_MS - 1);
        expect(outcomes).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);

        expect(outcomes).toEqual(['closed']);
        expect(vi.getTimerCount()).toBe(idleTimerCount);
    });

    it.each([
        { limit: 'maxAgeMs', invalid: { maxAgeMs: Number.NaN } },
        { limit: 'creation time', invalid: { maxAgeMs: 100, now: () => Number.NaN } },
        { limit: 'deadline', invalid: { expiresAtEpochMs: Number.NaN } }
    ])('ends a waiting send by its timer while one whose $limit is not a number waits beside it', async ({ invalid }) => {
        const { native, readServerEpochMs } = await openChannel();
        const outcomes: string[] = [];
        native.bufferedAmount = 10;
        channel.sendRaw('invalid', invalid);
        channel.sendRaw('waiting', {
            expiresAtEpochMs: readServerEpochMs() + LIFETIME_MS,
            onSettled: ({ status }) => {
                outcomes.push(status);
            }
        });

        await vi.advanceTimersByTimeAsync(LIFETIME_MS);

        expect(outcomes).toEqual(['expired']);
        expect(channel.readHealth().counters.droppedStale).toBe(1);
    });

    // Reading a server clock that has ended can close the connection, and its channels, before the read returns.
    it('settles a send once when reading the server time closes the channel', async () => {
        const { native, readServerEpochMs } = await openChannel();
        const outcomes: string[] = [];
        const idleTimerCount = vi.getTimerCount();
        const expiresAtEpochMs = readServerEpochMs() + LIFETIME_MS;
        onServerClockRead = () => channel.reset();

        const result = channel.sendRaw('closing', {
            expiresAtEpochMs,
            onSettled: ({ status }) => {
                outcomes.push(status);
            }
        });
        await vi.advanceTimersByTimeAsync(LIFETIME_MS);

        expect(result.status).toBe('closed');
        expect(outcomes).toEqual(['closed']);
        expect(native.sent).toEqual([]);
        expect(vi.getTimerCount()).toBe(idleTimerCount);
    });

    it.each(['timer', 'drain'] as const)(
        'settles a waiting send once when reading the server time at its %s closes the channel',
        async (trigger) => {
            const { native, readServerEpochMs } = await openChannel();
            const outcomes: string[] = [];
            const idleTimerCount = vi.getTimerCount();
            native.bufferedAmount = 10;
            channel.sendRaw('waiting', {
                expiresAtEpochMs: readServerEpochMs() + LIFETIME_MS,
                onSettled: ({ status }) => {
                    outcomes.push(status);
                }
            });
            onServerClockRead = () => channel.reset();

            if (trigger === 'drain') {
                native.bufferedAmount = 0;
                await native.drain();
            }
            await vi.advanceTimersByTimeAsync(LIFETIME_MS);

            expect(outcomes).toEqual(['closed']);
            expect(native.sent).toEqual([]);
            expect(vi.getTimerCount()).toBe(idleTimerCount);
        }
    );
});

/** Moves the device's wall clock only: timers and the server's time go on as before. */
function moveDeviceClock(byMs: number): void {
    vi.setSystemTime(Date.now() + byMs);
}

async function openChannel() {
    const startedAtMonotonicMs = performance.now();
    const readServerEpochMs = () => SERVER_START_EPOCH_MS + performance.now() - startedAtMonotonicMs;
    peer = new QRtcPeerConnection({ send: async () => {} }, {
        sessionId: 'self',
        peerSessionId: 'peer',
        token: 'fixture-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: SERVER_START_EPOCH_MS + 60_000 },
        isPolite: false,
        connectionGeneration: 1
    }, new DeterministicRtcOfferIds());
    peer.connect();
    channel = new QRtcDataChannel(peer, {
        faultPort: createPassThroughTransportFaultPort(),
        clocks: {
            readServerExpiryEpochMs: () => {
                onServerClockRead();
                return isServerClockCalibrated ? readServerEpochMs() : undefined;
            },
            readDeviceEpochMs: () => Date.now()
        },
        peerId: 'peer',
        dataChannelName: 'alm',
        flowControl: { highWatermarkBytes: 10, lowWatermarkBytes: 1, overflow: 'queue', maxQueueItems: 4 }
    });
    channel.connect(true);
    const native = runtime.createdConnections.at(-1)!.channels[0];
    await native.open();
    return { native, readServerEpochMs };
}
