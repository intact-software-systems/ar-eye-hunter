import type { GroupRef } from '@shared/api/group-types.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';

export namespace SessionOwnershipSignalBatch {
    /**
     * `handover` signals leave while the session's route may still be changing owner, so a correct server may drop
     * them; `settled` signals leave after the handover completed or its bound passed, and must arrive; `revoked`
     * signals leave after the recipient session's logout was reported, and may reach only a
     * peer's socket, before its logout frame.
     */
    export type Phase = 'handover' | 'settled' | 'revoked';

    export interface Input {
        readonly phase: Phase;
        readonly signalCount: number;
        readonly sender: SessionOwnershipProofSocket;
        readonly senderSessionId: string;
        readonly recipientSessionId: string;
        /** The room each signal names: its sender and its recipient are live in it (D1256). */
        readonly room: GroupRef;
    }

    /** What every socket of the recipient session took of one batch. */
    export interface Observation {
        readonly phase: Phase;
        readonly signalsSent: number;
        /** Signals the sender's own server refused with a NACK. */
        readonly signalsRefused: number;
        readonly deliveries: readonly SessionOwnershipProofSocket.Delivery[];
        /** Signals that arrived on more than one of the session's sockets. */
        readonly signalsOnSeveralSockets: number;
    }
}

/** One run of RTC signals a sender relays to one recipient session, each under a message id of its own. */
export class SessionOwnershipSignalBatch {
    readonly #input: SessionOwnershipSignalBatch.Input;
    readonly #messageIds: ReadonlySet<string>;

    private constructor(input: SessionOwnershipSignalBatch.Input, messageIds: ReadonlySet<string>) {
        this.#input = input;
        this.#messageIds = messageIds;
    }

    static send(input: SessionOwnershipSignalBatch.Input): SessionOwnershipSignalBatch {
        const messageIds = new Set<string>();
        for (let index = 0; index < input.signalCount; index += 1) {
            messageIds.add(input.sender.sendSignal(toIceCandidateSignal(input, index), input.room).id.msgId);
        }
        return new SessionOwnershipSignalBatch(input, messageIds);
    }

    /** Whether the socket took every signal of the batch at least once. */
    isWholeOn(socket: SessionOwnershipProofSocket): boolean {
        return socket.toDelivery(this.#messageIds).distinctSignals === this.#messageIds.size;
    }

    /** The batch's signals the sender's server refused: such a batch observes nothing about its recipient. */
    getRefusedMessageIds(): readonly string[] {
        return this.#input.sender.getRefusedMessageIds().filter((messageId) => this.#messageIds.has(messageId));
    }

    toObservation(recipientSockets: readonly SessionOwnershipProofSocket[]): SessionOwnershipSignalBatch.Observation {
        const socketsBySignal = new Map<string, number>();
        for (const socket of recipientSockets) {
            for (const messageId of this.#messageIds) {
                if (socket.toDelivery(new Set([messageId])).signalFrames > 0) {
                    socketsBySignal.set(messageId, (socketsBySignal.get(messageId) ?? 0) + 1);
                }
            }
        }
        return {
            phase: this.#input.phase,
            signalsSent: this.#messageIds.size,
            signalsRefused: this.getRefusedMessageIds().length,
            deliveries: recipientSockets.map((socket) => socket.toDelivery(this.#messageIds)),
            signalsOnSeveralSockets: [...socketsBySignal.values()].filter((sockets) => sockets > 1).length
        };
    }
}

/** The signal a browser sends for one gathered candidate; the relay reads only its identities. */
function toIceCandidateSignal(input: SessionOwnershipSignalBatch.Input, index: number): QRtcSignalingMessage {
    return {
        channel: 'RtcSignal',
        type: 'Signal',
        fromId: input.senderSessionId,
        toId: input.recipientSessionId,
        sessionId: input.senderSessionId,
        token: 'session-ownership-proof',
        signalType: 'IceCandidate',
        connectionGeneration: 1,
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
