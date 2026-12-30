import type { GroupRef } from '@shared/api/group-types.ts';
import { createProofDirectMessage, type ProofDirectMessageKind } from '../rtc-signals/create-proof-direct-message.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';

export namespace SessionOwnershipMessageBatch {
    /**
     * `handover` messages leave while the session's route may still be changing owner, so a correct server may drop
     * them; `settled` messages leave after the handover completed or its bound passed, and must arrive; `revoked`
     * messages leave after the recipient session's logout was reported, and may reach only a
     * peer's socket, before its logout frame; `unlinked` messages leave from a process without a link to that of the
     * session's one current socket, and may reach no socket, also not once the link is up again.
     */
    export type Phase = 'handover' | 'settled' | 'revoked' | 'unlinked';

    export interface Input {
        readonly phase: Phase;
        /** The kind of each message, in the order they leave. */
        readonly kinds: readonly ProofDirectMessageKind[];
        readonly sender: SessionOwnershipProofSocket;
        readonly senderSessionId: string;
        readonly recipientSessionId: string;
        /** The room each message names: its sender and its recipient are live in it (D1256). */
        readonly room: GroupRef;
    }

    /** What every socket of the recipient session took of one batch. */
    export interface Observation {
        readonly phase: Phase;
        readonly messagesSent: number;
        /** Messages the sender's own server refused with a NACK. */
        readonly messagesRefused: number;
        readonly deliveries: readonly SessionOwnershipProofSocket.Delivery[];
        readonly sentByKind: Readonly<Partial<Record<ProofDirectMessageKind, number>>>;
        /** How many messages of each kind arrived on any of the session's sockets. */
        readonly arrivedByKind: Readonly<Partial<Record<ProofDirectMessageKind, number>>>;
        /** Messages that arrived on more than one of the session's sockets. */
        readonly messagesOnSeveralSockets: number;
    }
}

/**
 * One run of direct messages from a sender to one recipient session, each under a message id of its own. One sent to the
 * whole room is judged by the sockets of that session alone.
 */
export class SessionOwnershipMessageBatch {
    readonly #input: SessionOwnershipMessageBatch.Input;
    readonly #kindsByMessageId: ReadonlyMap<string, ProofDirectMessageKind>;

    private constructor(
        input: SessionOwnershipMessageBatch.Input,
        kindsByMessageId: ReadonlyMap<string, ProofDirectMessageKind>
    ) {
        this.#input = input;
        this.#kindsByMessageId = kindsByMessageId;
    }

    static send(input: SessionOwnershipMessageBatch.Input): SessionOwnershipMessageBatch {
        const kindsByMessageId = new Map<string, ProofDirectMessageKind>();
        for (const [index, kind] of input.kinds.entries()) {
            const message = createProofDirectMessage(kind, { ...input, index, createdAtEpochMs: Date.now() });
            input.sender.send(message);
            kindsByMessageId.set(message.id.msgId, kind);
        }
        return new SessionOwnershipMessageBatch(input, kindsByMessageId);
    }

    /** Whether the socket took every message of the batch at least once. */
    isWholeOn(socket: SessionOwnershipProofSocket): boolean {
        return socket.toDelivery(this.#kindsByMessageId).distinctMessages === this.#kindsByMessageId.size;
    }

    /** The batch's messages the sender's server refused: such a batch observes nothing about its recipient. */
    getRefusedMessageIds(): readonly string[] {
        return this.#input.sender.getRefusedMessageIds().filter((messageId) => this.#kindsByMessageId.has(messageId));
    }

    toObservation(recipientSockets: readonly SessionOwnershipProofSocket[]): SessionOwnershipMessageBatch.Observation {
        const socketsByMessage = new Map<string, number>();
        for (const socket of recipientSockets) {
            for (const messageId of this.#kindsByMessageId.keys()) {
                if (socket.toDelivery(new Set([messageId])).messageFrames > 0) {
                    socketsByMessage.set(messageId, (socketsByMessage.get(messageId) ?? 0) + 1);
                }
            }
        }
        const sentByKind: Partial<Record<ProofDirectMessageKind, number>> = {};
        const arrivedByKind: Partial<Record<ProofDirectMessageKind, number>> = {};
        for (const [messageId, kind] of this.#kindsByMessageId) {
            sentByKind[kind] = (sentByKind[kind] ?? 0) + 1;
            arrivedByKind[kind] = (arrivedByKind[kind] ?? 0) + (socketsByMessage.has(messageId) ? 1 : 0);
        }
        return {
            phase: this.#input.phase,
            messagesSent: this.#kindsByMessageId.size,
            messagesRefused: this.getRefusedMessageIds().length,
            deliveries: recipientSockets.map((socket) => socket.toDelivery(this.#kindsByMessageId)),
            sentByKind,
            arrivedByKind,
            messagesOnSeveralSockets: [...socketsByMessage.values()].filter((sockets) => sockets > 1).length
        };
    }
}
