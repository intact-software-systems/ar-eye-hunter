import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    CLUSTER_PROOF_TIMEOUT_MS,
    ClusterProofSocket,
    writeClusterProofSocketTarget
} from '../cluster-proof-socket.mts';
import {
    createProofDirectMessage,
    isProofDirectMessage,
    type ProofDirectMessageKind
} from './create-proof-direct-message.mts';

export namespace DirectMessageProofSocket {
    export interface OpenInput extends Omit<ClusterProofSocket.TicketInput, 'scope'> {
        /** The room this socket's messages name, whose scope it connects in. */
        readonly room: GroupRef;
    }

    export interface Batch {
        readonly kind: ProofDirectMessageKind;
        /** Whom the batch is addressed to; a `fast-to-room` message goes to every other member of the room. */
        readonly recipientSessionId: string;
        readonly count: number;
        /** Absent, the whole batch is handed to the socket in one turn. */
        readonly perSecond?: number;
        readonly descriptionCharacters?: number;
    }

    export interface SentMessage {
        readonly msgId: string;
        readonly sentAtMs: number;
    }

    /** What one socket took of a batch. */
    export interface Delivery {
        readonly sent: number;
        readonly arrived: number;
        /** Frames beyond the first of a message. */
        readonly repeated: number;
        /** Messages that arrived after one that was sent later. */
        readonly outOfOrder: number;
        readonly longestMs: number;
    }
}

interface Arrival {
    readonly msgId: string;
    readonly atMs: number;
}

/** One session's socket on one API process, which sends batches of direct messages and keeps the order it receives them in. */
export class DirectMessageProofSocket extends ClusterProofSocket {
    readonly sessionId: string;
    readonly #room: GroupRef;
    readonly #arrivals: Arrival[] = [];

    private constructor(
        target: Awaited<ReturnType<typeof writeClusterProofSocketTarget>>,
        { session, room }: DirectMessageProofSocket.OpenInput
    ) {
        super(target, {
            label: `direct-messages ${session.label}`,
            closeReason: 'direct-message-proof-complete',
            timeoutMs: CLUSTER_PROOF_TIMEOUT_MS,
            now: () => Date.now()
        });
        this.sessionId = session.sessionId;
        this.#room = room;
    }

    static async open(input: DirectMessageProofSocket.OpenInput): Promise<DirectMessageProofSocket> {
        return await new DirectMessageProofSocket(
            await writeClusterProofSocketTarget({ ...input, scope: input.room }),
            input
        ).start();
    }

    /** Sends at an even pace; a pace the machine falls behind is caught up with, so the count is always the batch's. */
    async sendMessages(
        batch: DirectMessageProofSocket.Batch
    ): Promise<readonly DirectMessageProofSocket.SentMessage[]> {
        const sent: DirectMessageProofSocket.SentMessage[] = [];
        const startedAtMs = performance.now();
        for (let index = 0; index < batch.count; index += 1) {
            const dueInMs = batch.perSecond === undefined
                ? 0
                : startedAtMs + index * 1_000 / batch.perSecond - performance.now();
            if (dueInMs > 0) {
                await Bun.sleep(dueInMs);
            }
            const message = createProofDirectMessage(batch.kind, {
                senderSessionId: this.sessionId,
                recipientSessionId: batch.recipientSessionId,
                room: this.#room,
                index,
                createdAtEpochMs: Date.now(),
                descriptionCharacters: batch.descriptionCharacters
            });
            this.send(message);
            sent.push({ msgId: message.id.msgId, sentAtMs: performance.now() });
        }
        return sent;
    }

    hasTaken({ msgId }: DirectMessageProofSocket.SentMessage): boolean {
        return this.#arrivals.some((arrival) => arrival.msgId === msgId);
    }

    readDelivery(sent: readonly DirectMessageProofSocket.SentMessage[]): DirectMessageProofSocket.Delivery {
        const sentById = new Map(sent.map((message, position) => [message.msgId, { ...message, position }]));
        const seen = new Set<string>();
        let [repeated, outOfOrder, longestMs, latestPosition] = [0, 0, 0, -1];
        for (const { msgId, atMs } of this.#arrivals) {
            const message = sentById.get(msgId);
            if (message === undefined) {
                continue;
            }
            if (seen.has(msgId)) {
                repeated += 1;
                continue;
            }
            seen.add(msgId);
            outOfOrder += message.position < latestPosition ? 1 : 0;
            latestPosition = Math.max(latestPosition, message.position);
            longestMs = Math.max(longestMs, Math.round(atMs - message.sentAtMs));
        }
        return { sent: sent.length, arrived: seen.size, repeated, outOfOrder, longestMs };
    }

    protected override setFrame(frame: ALMessage): Either<Error, true> {
        if (isProofDirectMessage(frame)) {
            this.#arrivals.push({ msgId: frame.id.msgId, atMs: performance.now() });
        }
        return Either.ofRight(true);
    }
}
