import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { QRtcDataChannel, RtcDataChannelFlowControlPolicy } from '@shared/webrtc/qrtc-data-channel.ts';
import { onTestFinished } from 'vitest';
import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    type NativeRtcConnectionFixture,
    type SimulatedNativeRtcDataChannel
} from '../../shared/native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../../shared/ungated-test-peer-admission.ts';

export interface NativeRealtimeLaneFixture {
    readonly peer: WebRtcConnectionService.Peer;
    readonly channel: QRtcDataChannel;
    readonly native: SimulatedNativeRtcDataChannel;
}

interface NativeRealtimeLaneOptions {
    readonly open?: boolean;
    readonly flowControl?: RtcDataChannelFlowControlPolicy;
}

interface ExistingRealtimeConnectionOptions {
    readonly open?: boolean;
    readonly connection: NativeRtcConnectionFixture;
}

export function createNativeRealtimeConnection(
    laneId: string,
    flowControl?: RtcDataChannelFlowControlPolicy
): NativeRtcConnectionFixture {
    const runtime = installNativeRtcRuntime();
    const fixture = createNativeRtcConnectionFixture(
        {
            sessionId: 'session-1',
            token: 'fixture-token',

            iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 60_000 },
            dataChannelName: 'reliable',
            dataChannelLanes: [{ id: laneId, label: laneId, flowControl }],
            rtcSignalingTopicId: 'rtc'
        },
        runtime,
        { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
    );
    onTestFinished(() => {
        fixture.dispose();
        runtime.dispose();
    });
    return fixture;
}

/** Builds actual peer/channel owners and drives their native lane state. */
export async function createNativeRealtimeLaneFixture(
    peerId: string,
    laneId: string,
    options: NativeRealtimeLaneOptions | ExistingRealtimeConnectionOptions = {}
): Promise<NativeRealtimeLaneFixture> {
    const fixture = 'connection' in options ? options.connection : createNativeRealtimeConnection(laneId, options.flowControl);
    fixture.service.ensurePeerConnectionStarted(peerId, true);
    const peer = fixture.service.readPeer(peerId);
    const channel = peer?.channels.get(laneId);
    const native = fixture.nativePeer(peerId).channels.find((candidate) => candidate.label === laneId);
    if (!peer || !channel || !native) {
        throw new Error(`Native RTC lane ${peerId}/${laneId} was not created`);
    }
    if (options.open !== false) {
        await native.open();
    }
    return { peer, channel, native };
}
