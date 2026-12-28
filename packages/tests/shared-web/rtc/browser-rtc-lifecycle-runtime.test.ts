import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { BrowserRtcLifecycleRuntime } from '@shared-web/browser/rtc/browser-rtc-lifecycle-runtime.ts';
import { BrowserRtcStatusRuntime } from '@shared-web/browser/rtc/browser-rtc-status-runtime.ts';
import { selectRtcRoomPeers } from '@shared-web/browser/rtc/rtc-room-transport-status.ts';
import { DEFAULT_RTC_DATA_CHANNEL_LANE_ID } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';

import { createNativeRtcConnectionFixture, installNativeRtcRuntime, type NativeRtcRuntime } from '../../shared/native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../../shared/ungated-test-peer-admission.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const PEER = 'a-peer';

let nativeRuntime: NativeRtcRuntime;

beforeEach(() => {
    vi.useFakeTimers();
    nativeRuntime = installNativeRtcRuntime();
});

afterEach(() => {
    nativeRuntime.dispose();
    vi.useRealTimers();
});

it('tells its listeners at once that a failed link is connected, also when its lane opened first', async () => {
    const connection = createNativeRtcConnectionFixture(
        {
            sessionId: 'z-self',
            token: 'test-token',
            iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 600_000 },
            dataChannelName: DEFAULT_RTC_DATA_CHANNEL_LANE_ID,
            rtcSignalingTopicId: 'rtc'
        },
        nativeRuntime,
        { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
    );
    const testDouble = createDefaultApiMiddlewareTestDouble();
    const middleware = { ...testDouble, middleware: { ...testDouble.middleware, webRtcConnectionService: connection.service } };
    const status = new BrowserRtcStatusRuntime({ readMiddleware: () => middleware, readSession: () => middleware.session });
    const lifecycle = new BrowserRtcLifecycleRuntime({
        readMiddleware: () => middleware,
        readStatus: (options) => status.read(options)
    });
    let toldFailedPeerIds: readonly string[] | undefined;
    lifecycle.onStatus((told) => {
        toldFailedPeerIds = selectRtcRoomPeers(told, [PEER], DEFAULT_RTC_DATA_CHANNEL_LANE_ID).failedPeerIds;
    }, { emitCurrent: false });
    connection.service.ensurePeerConnectionStarted(PEER);
    const native = connection.nativePeer(PEER);
    native.connectionState = 'failed';
    native.onconnectionstatechange?.call(native, new Event('connectionstatechange'));
    native.connectionState = 'connecting';
    await Promise.all(native.channels.map((channel) => channel.open()));
    expect(toldFailedPeerIds).toEqual([PEER]);

    native.setConnected();

    expect(toldFailedPeerIds).toEqual([]);
});
