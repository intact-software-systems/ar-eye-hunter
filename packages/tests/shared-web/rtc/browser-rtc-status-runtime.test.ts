import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { BrowserRtcStatusRuntime } from '@shared-web/browser/rtc/browser-rtc-status-runtime.ts';
import { DEFAULT_RTC_DATA_CHANNEL_LANE_ID } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcSignalingChannel, QRtcSignalingMsgType, QRtcSignalingType, type QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';

import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    type NativeRtcConnectionFixture,
    type NativeRtcRuntime
} from '../../shared/native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../../shared/ungated-test-peer-admission.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const PEER = 'a-peer';

let nativeRuntime: NativeRtcRuntime;
let connection: NativeRtcConnectionFixture;
let status: BrowserRtcStatusRuntime;

beforeEach(async () => {
    nativeRuntime = installNativeRtcRuntime();
    connection = createNativeRtcConnectionFixture(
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
    await connection.service.connectSignaler();
    const testDouble = createDefaultApiMiddlewareTestDouble();
    const middleware = { ...testDouble, middleware: { ...testDouble.middleware, webRtcConnectionService: connection.service } };
    status = new BrowserRtcStatusRuntime({ readMiddleware: () => middleware, readSession: () => middleware.session });
});

afterEach(() => {
    connection.dispose();
    nativeRuntime.dispose();
});

it('names whether a peer takes trickled candidates once the peer has described itself', async () => {
    connection.service.ensurePeerConnectionStarted(PEER);
    expect(readCanTrickle()).toBeNull();

    await connection.receive(offerOfPeer());

    expect(readCanTrickle()).toBe(true);
});

it('forgets it for a connection that starts again', async () => {
    await connection.receive(offerOfPeer());
    const peer = connection.service.readPeer(PEER);

    peer?.connection.reset();
    expect(readCanTrickle()).toBeUndefined();
    peer?.connection.connect();

    expect(readCanTrickle()).toBeNull();
});

it('names nothing for a connection that was reset while its peer was still being described', async () => {
    connection.service.ensurePeerConnectionStarted(PEER);
    const native = connection.nativePeer(PEER);
    const described = Promise.withResolvers<void>();
    const describe = native.setRemoteDescription.bind(native);
    vi.spyOn(native, 'setRemoteDescription').mockImplementation(async (description) => {
        await describe(description);
        await described.promise;
    });
    const received = connection.receive(offerOfPeer());
    await vi.waitFor(() => expect(native.remoteDescription).not.toBeNull());

    connection.service.readPeer(PEER)?.connection.reset();
    described.resolve();
    await received;

    expect(readCanTrickle()).toBeUndefined();
});

it('asks again after a description of its own, because the answer can change with that one too', async () => {
    connection.service.ensurePeerConnectionStarted(PEER);
    const native = connection.nativePeer(PEER);
    vi.spyOn(native, 'canTrickleIceCandidates', 'get').mockReturnValue(true);

    await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));

    expect(native.localDescription).not.toBeNull();
    expect(readCanTrickle()).toBe(true);
});

it('does not ask the browser again at each status read, because each such question waits for another thread', async () => {
    await connection.receive(offerOfPeer());
    const asked = vi.spyOn(connection.nativePeer(PEER), 'canTrickleIceCandidates', 'get');

    for (let read = 0; read < 10; read++) {
        expect(readCanTrickle()).toBe(true);
    }

    expect(asked).not.toHaveBeenCalled();
});

function readCanTrickle(): boolean | null | undefined {
    return status.peer(PEER)?.connection.canTrickleIceCandidates;
}

function offerOfPeer(): QRtcSignalingMessage {
    return {
        channel: QRtcSignalingChannel.RtcSignal,
        type: QRtcSignalingMsgType.Signal,
        fromId: PEER,
        toId: 'z-self',
        sessionId: PEER,
        token: 'test-token',
        signalType: QRtcSignalingType.Offer,
        offerId: 'offer-1',
        connectionGeneration: 1,
        payload: { description: { type: 'offer', sdp: 'peer-offer' }, candidate: null }
    };
}
