import { ALMessage } from '../al-contracts/al-contract.ts';
import type { RtcSignalingDiagnostics } from './rtc-signaling-diagnostics.ts';

export const QRtcSignalingType = {
    Offer: 'Offer',
    Answer: 'Answer',
    IceCandidate: 'IceCandidate'
} as const;

export type QRtcSignalingType = (typeof QRtcSignalingType)[keyof typeof QRtcSignalingType];

export const QRtcSignalingChannel = {
    RtcSignal: 'RtcSignal'
} as const;

export type QRtcSignalingChannel = (typeof QRtcSignalingChannel)[keyof typeof QRtcSignalingChannel];

export const QRtcSignalingMsgType = {
    Signal: 'Signal'
} as const;

export type QRtcSignalingMsgType = (typeof QRtcSignalingMsgType)[keyof typeof QRtcSignalingMsgType];

/**
 * Every signal carries `connectionGeneration`, the generation of the sending peer connection instance: it rises with
 * each new instance a runtime opens to one peer, so a receiver can tell a signal of a superseded remote connection, or
 * of one whose description it has not applied yet, from one of the newest remote connection it applied.
 */
export type QRtcSignal =
    | {
        readonly signalType: 'Offer';
        readonly offerId: string;
        /** On a copy of an offer that got no answer. The connection it belongs to can be older than the receiving page. */
        readonly repeated?: true;
        readonly connectionGeneration: number;
        readonly payload: {
            readonly description: { readonly type: 'offer'; readonly sdp: string; };
            readonly candidate: null;
        };
    }
    | {
        readonly signalType: 'Answer';
        readonly offerId: string;
        readonly connectionGeneration: number;
        readonly payload: {
            readonly description: { readonly type: 'answer'; readonly sdp: string; };
            readonly candidate: null;
        };
    }
    | QRtcIceCandidateSignal;

export interface QRtcIceCandidateSignal {
    readonly signalType: 'IceCandidate';
    readonly connectionGeneration: number;
    readonly payload: { readonly description: null; readonly candidate: RTCIceCandidateInit; };
}

export type QRtcSignalingMessage = QRtcSignal & {
    channel: typeof QRtcSignalingChannel.RtcSignal;
    type: typeof QRtcSignalingMsgType.Signal;
    fromId: string;
    toId: string;
    sessionId: string;
    token: string;
};

export interface QRtcSignalingTransportCallbacks {
    onOpen: (sessionId: string, token: string) => Promise<void>;
    onError: (sessionId: string, token: string, message: string) => Promise<void>;
    onClose: (sessionId: string, token: string) => Promise<void>;
    onMessage: (sessionId: string, token: string, data: ALMessage) => Promise<void | 'retry'>;
}

export interface QRtcSignalingTransportInput {
    /** Absent when the connection does not capture signaling. */
    readonly signalingDiagnostics?: RtcSignalingDiagnostics;
    readonly callbacks: QRtcSignalingTransportCallbacks;
    readonly sessionId: string;
    readonly token: string;
}

export interface QRtcSignalingSender {
    send(payload: QRtcSignalingMessage): Promise<void>;
}

export interface QRtcSignalingTransport extends QRtcSignalingSender {
    connect(input: QRtcSignalingTransportInput): Promise<void>;
}
