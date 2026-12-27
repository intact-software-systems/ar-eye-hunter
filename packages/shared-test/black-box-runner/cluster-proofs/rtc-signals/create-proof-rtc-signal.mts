import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';

export namespace ProofRtcSignal {
    export interface Input {
        readonly senderSessionId: string;
        readonly recipientSessionId: string;
        /** The room the signal names: it is delivered only between two members of it (D1256). */
        readonly room: GroupRef;
        /** Tells one signal of a run from the next. */
        readonly index: number;
        readonly createdAtEpochMs: number;
        /** Makes the signal an offer with a description this long; absent, it is an ICE candidate. */
        readonly descriptionCharacters?: number;
    }
}

/**
 * One RTC signal as a browser sends it: the envelope its signaling transport builds, with the expiry its outbound
 * planner stamps before the frame leaves. The server refuses a signal that names no deadline, and one that names no
 * room (D1256).
 */
export function createProofRtcSignal(input: ProofRtcSignal.Input): ALMessage {
    const { senderSessionId, recipientSessionId, createdAtEpochMs } = input;
    const built = newALUnicastMessage({
        createdAtEpochMs,
        senderId: senderSessionId,
        route: newALEventRoute(AppTopics.rtcSignaling, recipientSessionId),
        toPeerId: recipientSessionId,
        typeId: AppTopics.rtcSignaling,
        resource: createSignal(input),
        options: { groupRef: input.room }
    });
    return toALOutboundMessage(built, normalizeALQosPolicy(built).effective);
}

function createSignal(input: ProofRtcSignal.Input): QRtcSignalingMessage {
    const { senderSessionId, recipientSessionId, index, descriptionCharacters } = input;
    const addressed = {
        channel: 'RtcSignal',
        type: 'Signal',
        fromId: senderSessionId,
        toId: recipientSessionId,
        sessionId: senderSessionId,
        token: 'cluster-proof',
        connectionGeneration: 1
    } as const;
    if (descriptionCharacters !== undefined) {
        return {
            ...addressed,
            signalType: 'Offer',
            offerId: `offer-${index}`,
            payload: { description: { type: 'offer', sdp: 'x'.repeat(descriptionCharacters) }, candidate: null }
        };
    }
    return {
        ...addressed,
        signalType: 'IceCandidate',
        payload: {
            description: null,
            candidate: {
                candidate: `candidate:${index} 1 udp 2122260223 192.0.2.1 ${50_000 + index} typ host`,
                sdpMid: '0',
                sdpMLineIndex: 0
            }
        }
    };
}
