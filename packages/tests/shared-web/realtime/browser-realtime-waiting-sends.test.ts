import { BrowserRealtimeSendRuntime } from '@shared-web/browser/realtime/browser-realtime-send-runtime.ts';
import { BrowserRealtimeWaitingSends } from '@shared-web/browser/realtime/browser-realtime-waiting-sends.ts';
import type {
    RtcDataChannelFlowControlPolicy,
    RtcDataChannelSendOptions,
    RtcDataChannelSendResult
} from '@shared/webrtc/qrtc-data-channel.ts';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { SimulatedNativeRtcDataChannel } from '../../shared/native-rtc-connection-fixture.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createNativeRealtimeConnection } from './native-realtime-lane-fixture.ts';

const PEER_ID = 'peer-1';
const LANE_ID = 'motion';

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
    vi.useRealTimers();
});

describe('realtime sends that wait for their lane to open', () => {
    it('sends only the newest value of each key and tells the replaced sends they were dropped', async () => {
        const lane = createWaitingLane({ overflow: 'replace-by-key' });
        const sends = [
            lane.send({ x: 1 }, { key: 'alice' }),
            lane.send({ x: 2 }, { key: 'bob' }),
            lane.send({ x: 3 }, { key: 'alice' }),
            lane.send({ x: 4 }, { key: 'alice' })
        ];
        await lane.open();

        const replaced = {
            status: 'dropped',
            reason: 'Replaced by a newer value of its key before the lane opened',
            key: 'alice',
            bufferedAmount: 0
        };
        expect(await sends[0]).toEqual(replaced);
        expect(await sends[2]).toEqual(replaced);
        expect(await sends[1]).toMatchObject({ status: 'sent', key: 'bob' });
        expect(await sends[3]).toMatchObject({ status: 'sent', key: 'alice' });
        expect(lane.readSent()).toEqual(['{"x":2}', '{"x":4}']);
    });

    it('sends the older value when the newer one of its key gave up waiting', async () => {
        const lane = createWaitingLane({ overflow: 'replace-by-key' });
        const patient = lane.send({ x: 1 }, { key: 'alice' });
        const impatient = await lane.send({ x: 2 }, { key: 'alice', openTimeoutMs: 1 });
        expect(impatient).toMatchObject({ status: 'closed' });
        await lane.open();
        expect(await patient).toMatchObject({ status: 'sent' });
        expect(lane.readSent()).toEqual(['{"x":1}']);
    });

    it.each(['queue', 'drop-old', 'drop-new'] as const)('keeps every waiting value of a %s lane, in order', async (overflow) => {
        const lane = createWaitingLane({ overflow });
        const sends = [1, 2, 3].map(async (x) => await lane.send({ x }, { key: 'alice' }));
        await lane.open();
        expect((await Promise.all(sends)).map((result) => result?.status)).toEqual(['sent', 'sent', 'sent']);
        expect(lane.readSent()).toEqual(['{"x":1}', '{"x":2}', '{"x":3}']);
    });

    it('keeps every waiting value that names no key', async () => {
        const lane = createWaitingLane({ overflow: 'replace-by-key' });
        const sends = [1, 2].map(async (x) => await lane.send({ x }, {}));
        await lane.open();
        await Promise.all(sends);
        expect(lane.readSent()).toEqual(['{"x":1}', '{"x":2}']);
    });

    it('expires a value that outlived its max age while it waited', async () => {
        const lane = createWaitingLane({ overflow: 'queue' });
        const stale = lane.send({ x: 1 }, { key: 'stale', maxAgeMs: 250 });
        advanceClock(200);
        const fresh = lane.send({ x: 2 }, { key: 'fresh', maxAgeMs: 250 });
        advanceClock(51);
        await lane.open();
        expect(await stale).toEqual({
            status: 'expired',
            reason: 'Expired before the lane opened',
            key: 'stale',
            bufferedAmount: 0
        });
        expect(await fresh).toMatchObject({ status: 'sent' });
        expect(lane.readSent()).toEqual(['{"x":2}']);
    });

    it('counts the wait into the max age of a value the open lane then queues', async () => {
        const lane = createWaitingLane({ overflow: 'queue', highWatermarkBytes: 10, lowWatermarkBytes: 2 });
        const send = lane.send({ x: 1 }, { maxAgeMs: 250 });
        advanceClock(200);
        await lane.open(10);
        expect(await send).toMatchObject({ status: 'queued' });

        advanceClock(100);
        lane.readNative().bufferedAmount = 0;
        await lane.readNative().drain();
        expect(lane.readSent()).toEqual([]);
    });
});

interface WaitingLane {
    readonly send: (
        data: { readonly x: number; },
        options: RtcDataChannelSendOptions & { readonly openTimeoutMs?: number; }
    ) => Promise<RtcDataChannelSendResult | undefined>;
    readonly open: (bufferedAmount?: number) => Promise<void>;
    readonly readNative: () => SimulatedNativeRtcDataChannel;
    readonly readSent: () => SimulatedNativeRtcDataChannel['sent'];
}

/** The send runtime over the real connection service; its first send starts the peer, whose lane stays closed until `open`. */
function createWaitingLane(flowControl: RtcDataChannelFlowControlPolicy): WaitingLane {
    const connection = createNativeRealtimeConnection(LANE_ID, flowControl);
    const connected = createDefaultApiMiddlewareTestDouble();
    const context = { ...connected, middleware: { ...connected.middleware, webRtcConnectionService: connection.service } };
    const runtime = new BrowserRealtimeSendRuntime({
        connect: async () => context,
        readSession: () => context.session,
        readDefaultRoom: () => undefined,
        readCurrentRoomRef: () => undefined,
        resolveRoomTransportTarget: () => {
            throw new Error('These sends name their peer, not a room');
        },
        resolveRoomRef: () => undefined,
        resolveLaneId: () => LANE_ID,
        resolveOpenTimeoutMs: (openTimeoutMs) => openTimeoutMs ?? 5_000,
        waitingSends: new BrowserRealtimeWaitingSends(),
        onJson: () => () => {}
    });
    const readNative = () => {
        const native = connection.nativePeer(PEER_ID).channels.find((channel) => channel.label === LANE_ID);
        if (!native) {
            throw new Error('The first send starts the lane');
        }
        return native;
    };
    return {
        send: async (data, options) => (await runtime.sendJson({ ...options, peerIds: [PEER_ID], data }))[0]?.result,
        open: async (bufferedAmount = 0) => {
            await new Promise((resolve) => setImmediate(resolve));
            const native = readNative();
            native.bufferedAmount = bufferedAmount;
            await native.open();
        },
        readNative,
        readSent: () => readNative().sent
    };
}

function advanceClock(elapsedMs: number): void {
    vi.setSystemTime(Date.now() + elapsedMs);
}
