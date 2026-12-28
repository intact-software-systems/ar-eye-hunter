import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    CLUSTER_PROOF_TIMEOUT_MS,
    ClusterProofSocket,
    writeClusterProofSocketTarget
} from '../cluster-proof-socket.mts';
import { createProofRtcSignal } from './create-proof-rtc-signal.mts';

export namespace RtcSignalProofSocket {
    export interface OpenInput extends Omit<ClusterProofSocket.TicketInput, 'scope'> {
        /** The room this socket's signals name, whose scope it connects in. */
        readonly room: GroupRef;
    }

    export interface Batch {
        readonly recipientSessionId: string;
        readonly count: number;
        /** Absent, the whole batch is handed to the socket in one turn. */
        readonly perSecond?: number;
        readonly descriptionCharacters?: number;
    }

    export interface SentSignal {
        readonly msgId: string;
        readonly sentAtMs: number;
    }

    /** What one socket took of a batch. */
    export interface Delivery {
        readonly sent: number;
        readonly arrived: number;
        /** Frames beyond the first of a signal. */
        readonly repeated: number;
        /** Signals that arrived after one that was sent later. */
        readonly outOfOrder: number;
        readonly longestMs: number;
    }
}

interface Arrival {
    readonly msgId: string;
    readonly atMs: number;
}

/** One session's socket on one API process, which sends batches of RTC signals and keeps the order it receives them in. */
export class RtcSignalProofSocket extends ClusterProofSocket {
    readonly sessionId: string;
    readonly #room: GroupRef;
    readonly #arrivals: Arrival[] = [];

    private constructor(
        target: Awaited<ReturnType<typeof writeClusterProofSocketTarget>>,
        { session, room }: RtcSignalProofSocket.OpenInput
    ) {
        super(target, {
            label: `rtc-signals ${session.label}`,
            closeReason: 'rtc-signal-proof-complete',
            timeoutMs: CLUSTER_PROOF_TIMEOUT_MS,
            now: () => Date.now()
        });
        this.sessionId = session.sessionId;
        this.#room = room;
    }

    static async open(input: RtcSignalProofSocket.OpenInput): Promise<RtcSignalProofSocket> {
        return await new RtcSignalProofSocket(
            await writeClusterProofSocketTarget({ ...input, scope: input.room }),
            input
        ).start();
    }

    /** Sends at an even pace; a pace the machine falls behind is caught up with, so the count is always the batch's. */
    async sendSignals(batch: RtcSignalProofSocket.Batch): Promise<readonly RtcSignalProofSocket.SentSignal[]> {
        const sent: RtcSignalProofSocket.SentSignal[] = [];
        const startedAtMs = performance.now();
        for (let index = 0; index < batch.count; index += 1) {
            const dueInMs = batch.perSecond === undefined
                ? 0
                : startedAtMs + index * 1_000 / batch.perSecond - performance.now();
            if (dueInMs > 0) {
                await Bun.sleep(dueInMs);
            }
            const signal = createProofRtcSignal({
                senderSessionId: this.sessionId,
                recipientSessionId: batch.recipientSessionId,
                room: this.#room,
                index,
                createdAtEpochMs: Date.now(),
                descriptionCharacters: batch.descriptionCharacters
            });
            this.send(signal);
            sent.push({ msgId: signal.id.msgId, sentAtMs: performance.now() });
        }
        return sent;
    }

    hasTaken({ msgId }: RtcSignalProofSocket.SentSignal): boolean {
        return this.#arrivals.some((arrival) => arrival.msgId === msgId);
    }

    readDelivery(sent: readonly RtcSignalProofSocket.SentSignal[]): RtcSignalProofSocket.Delivery {
        const sentById = new Map(sent.map((signal, position) => [signal.msgId, { ...signal, position }]));
        const seen = new Set<string>();
        let [repeated, outOfOrder, longestMs, latestPosition] = [0, 0, 0, -1];
        for (const { msgId, atMs } of this.#arrivals) {
            const signal = sentById.get(msgId);
            if (signal === undefined) {
                continue;
            }
            if (seen.has(msgId)) {
                repeated += 1;
                continue;
            }
            seen.add(msgId);
            outOfOrder += signal.position < latestPosition ? 1 : 0;
            latestPosition = Math.max(latestPosition, signal.position);
            longestMs = Math.max(longestMs, Math.round(atMs - signal.sentAtMs));
        }
        return { sent: sent.length, arrived: seen.size, repeated, outOfOrder, longestMs };
    }

    protected override setFrame(frame: ALMessage): Either<Error, true> {
        if (frame.route.topicId === AppTopics.rtcSignaling) {
            this.#arrivals.push({ msgId: frame.id.msgId, atMs: performance.now() });
        }
        return Either.ofRight(true);
    }
}
