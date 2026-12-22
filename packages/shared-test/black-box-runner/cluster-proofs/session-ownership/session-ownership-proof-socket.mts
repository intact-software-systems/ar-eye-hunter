import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALNackPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import type { ToApiWsUrlInput } from '@shared/websocket/to-api-ws-url.ts';
import {
    CLUSTER_PROOF_TIMEOUT_MS,
    ClusterProofSocket,
    writeClusterProofSocketTarget
} from '../cluster-proof-socket.mts';

export namespace SessionOwnershipProofSocket {
    /** The API process a socket upgrades on: A is the primary, B the secondary, C the tertiary. */
    export type Process = 'A' | 'B' | 'C';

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
        readonly framesAfterClose: number;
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
    #framesAfterClose = 0;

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
    readRefusedMessageIds(): readonly string[] {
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

    toState(): SessionOwnershipProofSocket.State {
        const framesByTopic: Record<string, number> = {};
        for (const frame of this.frames) {
            framesByTopic[frame.route.topicId] = (framesByTopic[frame.route.topicId] ?? 0) + 1;
        }
        return {
            label: this.policy.label,
            process: this.process,
            opened: this.#opened,
            open: this.open,
            closes: this.#closes,
            framesAfterClose: this.#framesAfterClose,
            framesByTopic
        };
    }

    /** Every frame is kept; one that arrives after the socket's close is counted, since none may. */
    protected override setFrame(_frame: ALMessage): Either<Error, true> {
        if (this.#closes.length > 0) {
            this.#framesAfterClose += 1;
        }
        return Either.ofRight(true);
    }
}
