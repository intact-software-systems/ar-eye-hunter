import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALNackPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import type { ToApiWsUrlInput } from '@shared/websocket/to-api-ws-url.ts';
import {
    CLUSTER_PROOF_TIMEOUT_MS,
    ClusterProofSocket,
    writeClusterProofSocketTarget
} from '../cluster-proof-socket.mts';

export namespace SessionOwnershipProofSocket {
    /** The API process a socket upgraded on: A is the primary, B the secondary, C the tertiary. */
    export type Process = 'A' | 'B' | 'C';

    export interface OpenInput extends ClusterProofSocket.TicketInput {
        readonly process: Process;
    }

    export interface Close {
        readonly code: number;
        readonly reason: string;
        /** The proof closed the socket itself before this close arrived; otherwise the server closed it. */
        readonly closedBy: 'server' | 'proof';
        readonly closedAtEpochMs: number;
    }

    /** What one socket took of one batch of signals, and how it ended. */
    export interface Observation {
        readonly label: string;
        readonly process: Process;
        readonly open: boolean;
        readonly closes: readonly Close[];
        /** Frames of the batch, a repeated signal counted each time. */
        readonly signalFrames: number;
        readonly distinctSignals: number;
        readonly otherFramesByTopic: Readonly<Record<string, number>>;
    }
}

/**
 * One connection of a session on one API process. It records each close with who made it, so a proof can tell
 * a socket the server retired from one the proof closed. After it opened a proof reads what arrived and waits on
 * nothing, since a closed socket is here an observation and not a failure.
 */
export class SessionOwnershipProofSocket extends ClusterProofSocket {
    readonly process: SessionOwnershipProofSocket.Process;
    readonly #closes: SessionOwnershipProofSocket.Close[] = [];
    #closedByProof = false;

    private constructor(target: ToApiWsUrlInput, input: SessionOwnershipProofSocket.OpenInput) {
        super(target, {
            label: `session-ownership ${input.session.label} on ${input.process}`,
            closeReason: 'session-ownership-proof-complete',
            timeoutMs: CLUSTER_PROOF_TIMEOUT_MS,
            now: () => Date.now()
        });
        this.process = input.process;
        this.socket.addEventListener('close', (event) => {
            this.#closes.push({
                code: event.code,
                reason: event.reason,
                closedBy: this.#closedByProof ? 'proof' : 'server',
                closedAtEpochMs: this.policy.now()
            });
        });
    }

    static async open(input: SessionOwnershipProofSocket.OpenInput): Promise<SessionOwnershipProofSocket> {
        return await new SessionOwnershipProofSocket(await writeClusterProofSocketTarget(input), input).start();
    }

    get closes(): readonly SessionOwnershipProofSocket.Close[] {
        return this.#closes;
    }

    get open(): boolean {
        return this.readyState === WebSocket.OPEN;
    }

    override close(reason?: string): void {
        this.#closedByProof = true;
        super.close(reason);
    }

    /**
     * Sends one signal as a browser does: the envelope its signaling transport builds, with the expiry its outbound
     * planner stamps before the frame leaves. The server refuses a signal that names no deadline.
     */
    sendSignal(signal: QRtcSignalingMessage): ALMessage {
        const built = newALUnicastMessage({
            createdAtEpochMs: this.policy.now(),
            senderId: signal.fromId,
            route: newALEventRoute(AppTopics.rtcSignaling, signal.toId),
            toPeerId: signal.toId,
            typeId: AppTopics.rtcSignaling,
            resource: signal
        });
        const message = toALOutboundMessage(built, normalizeALQosPolicy(built).effective);
        this.send(message);
        return message;
    }

    /** The ids of the messages this sender's server refused with a NACK. */
    refusedMessageIds(): readonly string[] {
        return this.frames
            .filter((frame) => frame.payload.typeId === AL_CONTROL_NACK_TYPE_ID)
            .map((frame) => decodeALNackPayload(JSON.parse(frame.payload.resource)).msgId);
    }

    signalFrames(messageIds: ReadonlySet<string>): readonly ALMessage[] {
        return this.frames.filter((frame) =>
            frame.route.topicId === AppTopics.rtcSignaling && messageIds.has(frame.id.msgId)
        );
    }

    toObservation(messageIds: ReadonlySet<string>): SessionOwnershipProofSocket.Observation {
        const signals = this.signalFrames(messageIds);
        const otherFramesByTopic: Record<string, number> = {};
        for (const frame of this.frames) {
            if (!signals.includes(frame)) {
                otherFramesByTopic[frame.route.topicId] = (otherFramesByTopic[frame.route.topicId] ?? 0) + 1;
            }
        }
        return {
            label: this.policy.label,
            process: this.process,
            open: this.open,
            closes: this.#closes,
            signalFrames: signals.length,
            distinctSignals: new Set(signals.map((frame) => frame.id.msgId)).size,
            otherFramesByTopic
        };
    }
}
