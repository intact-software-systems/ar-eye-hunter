import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel, type RtcDataChannelHealth } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcMediaChannel } from '@shared/webrtc/qrtc-media-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';
import { DeterministicRtcOfferIds } from '../../shared/webrtc/deterministic-rtc-offer-ids.ts';
import { createAgreeingRtcSendClocks } from '../../shared/webrtc/rtc-send-clocks-fixture.ts';

export interface BrowserRtcPeerTestInput {
    readonly peerId: string;
    readonly status?: Partial<QRtcPeerConnection.Status>;
    readonly channels: readonly (readonly [string, Partial<QRtcDataChannel>])[];
}

/** Facade tests replace selected public operations on fully constructed RTC owners. */
export function createBrowserRtcPeerTestDouble(input: BrowserRtcPeerTestInput): WebRtcConnectionService.Peer {
    const connection = new QRtcPeerConnection({ send: async () => undefined }, {
        sessionId: 'session-1',
        peerSessionId: input.peerId,
        token: 'fixture-token',
        isPolite: false,
        connectionGeneration: 1,
        iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 }
    }, new DeterministicRtcOfferIds());
    Object.assign(connection.status, input.status);
    const channels = new Map(input.channels.map(([laneId, overrides]) =>
        [
            laneId,
            Object.assign(
                new QRtcDataChannel(connection, {
                    faultPort: createPassThroughTransportFaultPort(),
                    clocks: createAgreeingRtcSendClocks(),
                    peerId: input.peerId,
                    dataChannelName: laneId
                }),
                overrides
            )
        ] as const
    ));
    const channel = channels.get('reliable') ?? channels.values().next().value ??
        new QRtcDataChannel(connection, {
            faultPort: createPassThroughTransportFaultPort(),
            clocks: createAgreeingRtcSendClocks(),
            peerId: input.peerId,
            dataChannelName: 'reliable'
        });
    return { peerId: input.peerId, connection, channel, channels, media: new QRtcMediaChannel(connection, { peerId: input.peerId }) };
}

export interface BrowserRtcChannelHealthInput {
    readonly peerId: string;
    readonly label: string;
    readonly state: string;
    readonly readyState: RTCDataChannelState;
}

/** Keep diagnostics fixtures aligned with the native channel's public health contract. */
export function createBrowserRtcChannelHealth(input: BrowserRtcChannelHealthInput): RtcDataChannelHealth {
    const peer = createBrowserRtcPeerTestDouble({ peerId: input.peerId, channels: [] });
    return {
        ...peer.channel.readHealth(),
        label: input.label,
        state: input.state,
        readyState: input.readyState,
        role: 'Initiator',
        binaryType: 'arraybuffer',
        bufferedAmountLowThreshold: 0
    };
}
