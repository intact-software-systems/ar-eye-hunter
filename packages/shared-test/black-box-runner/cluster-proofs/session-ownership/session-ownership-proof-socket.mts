import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALNackPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import type { ToApiWsUrlInput } from '@shared/websocket/to-api-ws-url.ts';
import {
    CLUSTER_PROOF_TIMEOUT_MS,
    ClusterProofSocket,
    writeClusterProofSocketTarget
} from '../cluster-proof-socket.mts';

/** The run's API processes in plan order: A is the primary, B the secondary, C the tertiary. */
export const SESSION_OWNERSHIP_PROCESSES = ['A', 'B', 'C'] as const;

export namespace SessionOwnershipProofSocket {
    /** The API process a socket upgrades on. */
    export type Process = typeof SESSION_OWNERSHIP_PROCESSES[number];

    export interface ConnectInput extends ClusterProofSocket.TicketInput {
        readonly process: Process;
    }

    export interface Close {
        readonly code: number;
        readonly reason: string;
        /** `proof` only when the proof closed the socket while it was still connecting or open. */
        readonly closedBy: 'server' | 'proof';
        readonly closedAtEpochMs: number;
    }

    /** How one socket stands when it is read. */
    export interface State {
        readonly label: string;
        readonly process: Process;
        /** Whether the upgrade ever opened; a server may refuse the connect of a session it gave to another. */
        readonly opened: boolean;
        readonly open: boolean;
        readonly closes: readonly Close[];
        readonly framesByTopic: Readonly<Record<string, number>>;
    }

    /** What one socket took of one batch of signals. */
    export interface Delivery {
        readonly process: Process;
        /** Frames of the batch, a repeated signal counted each time. */
        readonly signalFrames: number;
        readonly distinctSignals: number;
    }
}

/**
 * One connection of a session on one API process. It exists before its upgrade settles, so its owner can release
 * it whatever the upgrade does, and it records each close with who made it. After the open settled a proof reads
 * what arrived and waits on nothing, since a refused or closed socket is here an observation and not a failure.
 */
export class SessionOwnershipProofSocket extends ClusterProofSocket {
    readonly process: SessionOwnershipProofSocket.Process;
    readonly #closes: SessionOwnershipProofSocket.Close[] = [];
    #opened = false;
    #errored = false;
    #closedByProof = false;
    readonly #arrivalsEpochMs: number[] = [];

    private constructor(target: ToApiWsUrlInput, input: SessionOwnershipProofSocket.ConnectInput) {
        super(target, {
            label: `session-ownership ${input.session.label} on ${input.process}`,
            closeReason: 'session-ownership-proof-complete',
            timeoutMs: CLUSTER_PROOF_TIMEOUT_MS,
            now: () => Date.now()
        });
        this.process = input.process;
        this.socket.addEventListener('error', () => {
            this.#errored = true;
        });
        this.socket.addEventListener('close', (event) => {
            this.#closes.push({
                code: event.code,
                reason: event.reason,
                closedBy: this.#closedByProof ? 'proof' : 'server',
                closedAtEpochMs: this.policy.now()
            });
        });
    }

    /** Spends a ticket and starts the upgrade; `settleOpen` answers how it ended. */
    static async connect(input: SessionOwnershipProofSocket.ConnectInput): Promise<SessionOwnershipProofSocket> {
        return new SessionOwnershipProofSocket(await writeClusterProofSocketTarget(input), input);
    }

    /** `refused` when the server failed or closed the upgrade; an upgrade that only times out rejects. */
    async settleOpen(): Promise<'open' | 'refused'> {
        try {
            await this.start();
            this.#opened = true;
            return 'open';
        }
        catch (error) {
            if (this.#errored || this.closedByServer) {
                return 'refused';
            }
            throw error;
        }
    }

    get closes(): readonly SessionOwnershipProofSocket.Close[] {
        return this.#closes;
    }

    get open(): boolean {
        return this.readyState === WebSocket.OPEN;
    }

    get closedByServer(): boolean {
        return this.#closes.some((close) => close.closedBy === 'server');
    }

    /** A close that finds the socket already failed, closing or closed leaves that close to whoever made it. */
    override close(reason?: string): void {
        const live = this.readyState === WebSocket.CONNECTING || this.readyState === WebSocket.OPEN;
        this.#closedByProof ||= live && !this.#errored;
        super.close(reason);
    }

    /**
     * Sends one signal as a browser does: the envelope its signaling transport builds, with the expiry its outbound
     * planner stamps before the frame leaves. The server refuses a signal that names no deadline, and one that names no
     * room (D1256).
     */
    sendSignal(signal: QRtcSignalingMessage, room: GroupRef): ALMessage {
        const built = newALUnicastMessage({
            createdAtEpochMs: this.policy.now(),
            senderId: signal.fromId,
            route: newALEventRoute(AppTopics.rtcSignaling, signal.toId),
            toPeerId: signal.toId,
            typeId: AppTopics.rtcSignaling,
            resource: signal,
            options: { groupRef: room }
        });
        const message = toALOutboundMessage(built, normalizeALQosPolicy(built).effective);
        this.send(message);
        return message;
    }

    /** The ids of the messages this sender's server refused with a NACK. */
    getRefusedMessageIds(): readonly string[] {
        return this.frames
            .filter((frame) => frame.payload.typeId === AL_CONTROL_NACK_TYPE_ID)
            .map((frame) => decodeALNackPayload(JSON.parse(frame.payload.resource)).msgId);
    }

    toDelivery(messageIds: ReadonlySet<string>): SessionOwnershipProofSocket.Delivery {
        const signals = this.frames.filter((frame) =>
            frame.route.topicId === AppTopics.rtcSignaling && messageIds.has(frame.id.msgId)
        );
        return {
            process: this.process,
            signalFrames: signals.length,
            distinctSignals: new Set(signals.map((frame) => frame.id.msgId)).size
        };
    }

    /** The frames that arrived at or after an instant on the proof's clock, of every topic. */
    getFramesSince(epochMs: number): readonly ALMessage[] {
        return this.frames.filter((_frame, index) => this.#arrivalsEpochMs[index]! >= epochMs);
    }

    /** Where each frame of the topic stands in the order the socket received its frames. */
    getFramePositions(topicId: string): readonly number[] {
        return this.frames.flatMap((frame, position) => (frame.route.topicId === topicId ? [position] : []));
    }

    /** When each frame of the topic arrived, in arrival order. */
    getArrivalsEpochMs(topicId: string): readonly number[] {
        return this.#arrivalsEpochMs.filter((_arrival, index) => this.frames[index]!.route.topicId === topicId);
    }

    /** When the latest frame arrived; `null` before the first. */
    get lastFrameAtEpochMs(): number | null {
        return this.#arrivalsEpochMs.at(-1) ?? null;
    }

    toState(): SessionOwnershipProofSocket.State {
        return {
            label: this.policy.label,
            process: this.process,
            opened: this.#opened,
            open: this.open,
            closes: this.#closes,
            framesByTopic: computeFrameCountsByTopic(this.frames)
        };
    }

    /** Every frame is kept, with when it arrived: a proof asks what a socket took after an instant. */
    protected override setFrame(_frame: ALMessage): Either<Error, true> {
        this.#arrivalsEpochMs.push(this.policy.now());
        return Either.ofRight(true);
    }
}

/**
 * The client-state frames whose text carries one of the markers. A connection generation marks the snapshots stored
 * since its connect, which list it as the session's active connection, and the event of that connect; an event of a
 * later write does not carry it.
 */
export function resolveClientStateFramesNaming(
    frames: readonly ALMessage[],
    markers: readonly string[]
): readonly ALMessage[] {
    return frames.filter((frame) => {
        if (!frame.route.topicId.startsWith('client-state.')) {
            return false;
        }
        const text = JSON.stringify(frame);
        return markers.some((marker) => text.includes(marker));
    });
}

export function computeFrameCountsByTopic(frames: readonly ALMessage[]): Readonly<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const frame of frames) {
        counts[frame.route.topicId] = (counts[frame.route.topicId] ?? 0) + 1;
    }
    return counts;
}
