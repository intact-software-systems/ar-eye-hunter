import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { isALControlTypeId } from '../../../al-contracts/al-control-type-ids.ts';
import type { ALNackPayload } from '../../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import { isALRoomAddressedNack } from '../../../al-contracts/none-kept/read-al-none-kept-report.ts';
import { isALFastMessage } from '../../../al-contracts/publication/is-al-fast-message.ts';
import type { ALInboundMessageRuntime } from '../../../alm/inbound/al-inbound-message-runtime.ts';
import { Either } from '../../../resilience/Either.ts';
import type { ConnectionContext } from '../../../websocket/json-web-socket-server.ts';
import type { OnDirectWebSocketServerMessageCallback } from '../../queue-message-callbacks.ts';
import type { WsQueueBoxServerFrame } from '../capacity/compute-ws-queue-box-server-frame-admission.ts';
import type { WsQueueBoxServerCapacityRefusal } from '../capacity/ws-queue-box-server-capacity-limits.ts';
import type {
    WsQueueBoxServerConnectionCapacity,
    WsQueueBoxServerFrameHold
} from '../capacity/ws-queue-box-server-connection-capacity.ts';
import type { WsQueueBoxServerSenderCapacity } from '../capacity/ws-queue-box-server-sender-capacity.ts';
import type { WsQueueBoxServerInboundAuthority } from '../ws-queue-box-server-inbound-authority.ts';
import type { WsQueueBoxServerReceiptAggregation } from '../ws-queue-box-server-receipt-aggregation.ts';
import {
    recordWsQueueBoxServerReceiptObservation,
    toWsQueueBoxServerReceiptAckFacts,
    toWsQueueBoxServerReceiptBusinessFacts,
    type WsQueueBoxServerReceiptAckFacts,
    type WsQueueBoxServerReceiptBusinessFacts,
    type WsQueueBoxServerReceiptObserver,
    type WsQueueBoxServerReceiptSocketFacts
} from '../ws-queue-box-server-receipt-observation.ts';
import type { WsQueueBoxServerCapacityNack } from './ws-queue-box-server-capacity-nack.ts';
import type { WsQueueBoxServerNoneKeptReports } from './ws-queue-box-server-none-kept-reports.ts';

export namespace WsQueueBoxServerSocketIngress {
    export interface Dependencies {
        readonly serverPeerId: string;
        readonly receiptObserver: WsQueueBoxServerReceiptObserver | undefined;
        readonly inboundAuthority: WsQueueBoxServerInboundAuthority;
        readonly inboundRuntime: ALInboundMessageRuntime;
        /** The clock the inbound admission reads, so the gates date a message as its admission does. */
        readonly clock: ALInboundMessageRuntime.Clock;
        readonly receipts: WsQueueBoxServerReceiptAggregation;
        readonly connectionCapacity: WsQueueBoxServerConnectionCapacity;
        /** Whether the server still routes this connection's id to it. */
        readonly isCurrentConnection: (connection: ConnectionContext) => boolean;
        readonly senderCapacity: WsQueueBoxServerSenderCapacity;
        readonly capacityNack: WsQueueBoxServerCapacityNack;
        readonly noneKeptReports: WsQueueBoxServerNoneKeptReports;
        /** The topics whose messages skip the inbound runtime, read for each authorized message. */
        readonly directCallbacks: ReadonlyMap<string, OnDirectWebSocketServerMessageCallback>;
        /** What takes the messages sent as fast, whatever their topic; `undefined`, and each is refused. */
        readonly readFastCallback: () => OnDirectWebSocketServerMessageCallback | undefined;
    }

    /** A socket frame the connection gate judged: the connection it came in on, and the gate's hold on it. */
    export interface GatedFrame {
        readonly connection: ConnectionContext;
        readonly hold: WsQueueBoxServerFrameHold;
    }

    /** A frame as the socket delivered it, and the parse and decode of its message, which run only when asked for. */
    export interface IncomingFrame {
        readonly connection: ConnectionContext;
        readonly frame: WsQueueBoxServerFrame;
        readonly decode: () => Either<ALMessageRejection, ALMessage>;
    }

    /** What the receipt observer reads of a decoded frame before its authority decides it. */
    export interface SocketSubject {
        readonly ackFacts: WsQueueBoxServerReceiptAckFacts | undefined;
        readonly businessFacts: WsQueueBoxServerReceiptBusinessFacts | undefined;
        readonly connectionId: string;
    }

    /** One frame's caller-visible result and the facts the receipt observer records with it. */
    export interface SocketDecision {
        readonly result: Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>;
        readonly socketFacts: WsQueueBoxServerReceiptSocketFacts | undefined;
        readonly currentnessRejection: WsQueueBoxServerInboundAuthority.CurrentnessRejection | undefined;
        readonly roomNackReason: ALNackPayload['reason'] | undefined;
    }
}

/**
 * A socket frame's way in: the connection gate judges the frame before it is decoded, a restricted socket judges its
 * message, the inbound authority decides it, the sender gate judges it, the inbound runtime admits or retains what they
 * let through, and an attached receipt observer records the decision the sender is answered with. A gate's refusal is
 * answered at once with the `capacity` rejection and one `overloaded` NACK attempt: nothing is stored, delivered or
 * receipted for it. A frame refused past the connection's read allowance is not decoded, so no NACK can name its message.
 * Three kinds of message skip the inbound runtime past the authority: a receiver's `none-kept` NACK, which has a rate of
 * its own in place of the sender gate and of which each origin it names is handed its part or nothing, a message sent as fast,
 * and one whose topic has a direct callback.
 */
export class WsQueueBoxServerSocketIngress {
    readonly #serverPeerId: string;
    readonly #receiptObserver: WsQueueBoxServerReceiptObserver | undefined;
    readonly #inboundAuthority: WsQueueBoxServerInboundAuthority;
    readonly #inboundRuntime: ALInboundMessageRuntime;
    readonly #receipts: WsQueueBoxServerReceiptAggregation;
    readonly #clock: ALInboundMessageRuntime.Clock;
    readonly #connectionCapacity: WsQueueBoxServerConnectionCapacity;
    readonly #isCurrentConnection: (connection: ConnectionContext) => boolean;
    readonly #senderCapacity: WsQueueBoxServerSenderCapacity;
    readonly #capacityNack: WsQueueBoxServerCapacityNack;
    readonly #noneKeptReports: WsQueueBoxServerNoneKeptReports;
    readonly #directCallbacks: ReadonlyMap<string, OnDirectWebSocketServerMessageCallback>;
    readonly #readFastCallback: () => OnDirectWebSocketServerMessageCallback | undefined;

    constructor(dependencies: WsQueueBoxServerSocketIngress.Dependencies) {
        this.#serverPeerId = dependencies.serverPeerId;
        this.#receiptObserver = dependencies.receiptObserver;
        this.#inboundAuthority = dependencies.inboundAuthority;
        this.#inboundRuntime = dependencies.inboundRuntime;
        this.#receipts = dependencies.receipts;
        this.#clock = dependencies.clock;
        this.#connectionCapacity = dependencies.connectionCapacity;
        this.#isCurrentConnection = dependencies.isCurrentConnection;
        this.#senderCapacity = dependencies.senderCapacity;
        this.#capacityNack = dependencies.capacityNack;
        this.#noneKeptReports = dependencies.noneKeptReports;
        this.#directCallbacks = dependencies.directCallbacks;
        this.#readFastCallback = dependencies.readFastCallback;
    }

    /**
     * The socket's way in: the connection gate judges the frame, and holds an admitted one in flight until its
     * admission has resolved, so the frames one connection has in flight together bound how late an admission dates
     * a message the sender gate charged first. A frame the gate refuses reaches no authority and no store.
     */
    async acceptIncomingFrame(
        incoming: WsQueueBoxServerSocketIngress.IncomingFrame
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>> {
        const { connection } = incoming;
        // A replaced connection keeps its id, so the gate keys a connection on its generation.
        const hold = this.#connectionCapacity.admitFrame(connection.generationId, incoming.frame, this.#clock.nowMs());
        const refusal = hold.decision.left;
        if (refusal !== undefined && !hold.isReadable) {
            return toCapacityDecision(refusal, undefined).result;
        }
        try {
            const decoded = incoming.decode();
            // An unrestricted socket's message is judged in the turn it arrived in.
            const accepted = connection.socket.acceptsInbound === undefined
                ? decoded
                : await this.restrictMessage(connection, decoded);
            return await this.acceptGatedMessage(accepted, connection.id, { connection, hold });
        }
        finally {
            hold.settle();
        }
    }

    /**
     * The message, when the connection's own socket accepts it. One it does not accept goes on as a message that could
     * not be read, so it is dropped silently and a refusal of its frame is still counted.
     */
    private async restrictMessage(
        connection: ConnectionContext,
        decoded: Either<ALMessageRejection, ALMessage>
    ): Promise<Either<ALMessageRejection, ALMessage>> {
        if (decoded.right === undefined) {
            return decoded;
        }
        const isAccepted = await connection.socket.acceptsInbound?.(decoded.right);
        // The socket's answer may have awaited, and a newer connection may have taken the id meanwhile.
        return isAccepted && this.#isCurrentConnection(connection)
            ? decoded
            : Either.ofLeft({ code: 'unauthorized', message: 'The socket does not accept this message' });
    }

    dropConnection(connection: ConnectionContext): void {
        this.#connectionCapacity.dropConnection(connection.generationId);
    }

    /** Drops both gates' states, as the server stops admitting. */
    dispose(): void {
        this.#connectionCapacity.dispose();
        this.#senderCapacity.dispose();
    }

    /** A message handed in directly, not as a socket frame: no connection gate held it. */
    async acceptIncomingMessage(
        decoded: Either<ALMessageRejection, ALMessage>,
        connectionId: string
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>> {
        return await this.acceptGatedMessage(decoded, connectionId, undefined);
    }

    /** `frame` is the frame the message came in; `undefined` for one handed in directly. */
    private async acceptGatedMessage(
        decoded: Either<ALMessageRejection, ALMessage>,
        connectionId: string,
        frame: WsQueueBoxServerSocketIngress.GatedFrame | undefined
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>> {
        const subject = this.#receiptObserver && decoded.right
            ? {
                ackFacts: toWsQueueBoxServerReceiptAckFacts(decoded.right),
                businessFacts: toWsQueueBoxServerReceiptBusinessFacts(decoded.right),
                connectionId
            }
            : undefined;
        const decision = await this.acceptDecodedMessage(decoded, connectionId, frame);
        return subject === undefined ? decision.result : this.recordSocketDecision(subject, decision);
    }

    private async acceptDecodedMessage(
        decoded: Either<ALMessageRejection, ALMessage>,
        connectionId: string,
        frame: WsQueueBoxServerSocketIngress.GatedFrame | undefined
    ): Promise<WsQueueBoxServerSocketIngress.SocketDecision> {
        const frameRefusal = frame?.hold.decision.left;
        if (frame !== undefined && frameRefusal !== undefined) {
            this.#capacityNack.sendFrameRefusalNack(frame.connection, decoded);
            return toCapacityDecision(frameRefusal, undefined);
        }
        const isNoneKeptReport = decoded.right !== undefined && isALRoomAddressedNack(decoded.right);
        if (isNoneKeptReport && frame !== undefined && !this.#noneKeptReports.admit(frame.connection)) {
            return toNoneKeptDecision(false, undefined);
        }
        const decision = await this.#inboundAuthority.readSocketAdmission(decoded, connectionId);
        if (isNoneKeptReport) {
            return this.acceptNoneKeptReport(decision, connectionId);
        }
        if (decision.kind === 'finished') {
            return {
                result: decision.result,
                socketFacts: decision.socketFacts,
                currentnessRejection: decision.currentnessRejection,
                roomNackReason: decision.roomNackReason
            };
        }
        if (decision.kind === 'retain') {
            const refusal = this.admitSenderCapacity({
                message: decision.message,
                senderPeerId: decision.source.peerId,
                connection: decision.connection
            }, frame);
            if (refusal !== undefined) {
                return toCapacityDecision(refusal, decision.socketFacts);
            }
            const retained = await this.#inboundRuntime.retainIncomingMessage(decision.message, decision.source);
            // The NACK ends a receipted sender's retries, so a park that is not saved leaves that sender retrying.
            if (retained.kind === 'pending-admission') {
                await this.#inboundAuthority.sendAdvisoryNack(decision.message, decision.authorization);
            }
            return {
                result: Either.ofRight<ALMessageRejection, ALInboundMessageRuntime.Acceptance>(retained),
                socketFacts: decision.socketFacts,
                currentnessRejection: undefined,
                roomNackReason: undefined
            };
        }
        return await this.acceptAuthorizedCandidate(decision.value, connectionId, frame);
    }

    /** Judged by the authority as every frame is, and by it alone: no refusal of a report is answered. */
    private acceptNoneKeptReport(
        decision: WsQueueBoxServerInboundAuthority.SocketAdmissionDecision,
        connectionId: string
    ): WsQueueBoxServerSocketIngress.SocketDecision {
        if (decision.kind === 'finished') {
            return {
                result: decision.result,
                socketFacts: decision.socketFacts,
                currentnessRejection: decision.currentnessRejection,
                roomNackReason: undefined
            };
        }
        const current = decision.kind === 'candidate'
            ? this.#inboundAuthority.resolveAuthorizedSocketAdmission(decision.value, connectionId)
            : undefined;
        if (current?.kind !== 'authorized') {
            return toNoneKeptDecision(false, current?.socketFacts);
        }
        return toNoneKeptDecision(this.#noneKeptReports.handOn(current.value), current.value.socketFacts);
    }

    /** The candidate's connection and scope are checked again, since its authorization may have awaited. */
    private async acceptAuthorizedCandidate(
        candidate: WsQueueBoxServerInboundAuthority.AuthorizedCandidate,
        connectionId: string,
        frame: WsQueueBoxServerSocketIngress.GatedFrame | undefined
    ): Promise<WsQueueBoxServerSocketIngress.SocketDecision> {
        const current = this.#inboundAuthority.resolveAuthorizedSocketAdmission(candidate, connectionId);
        if (current.kind === 'refused') {
            return {
                result: await this.#inboundAuthority.rejectIncomingMessage(current.message, current.refusal),
                socketFacts: current.socketFacts,
                currentnessRejection: undefined,
                roomNackReason: undefined
            };
        }
        if (current.kind === 'finished') {
            return {
                result: current.result,
                socketFacts: current.socketFacts,
                currentnessRejection: current.currentnessRejection,
                roomNackReason: undefined
            };
        }
        const refusal = this.admitSenderCapacity({
            message: current.value.message,
            senderPeerId: current.value.fromPeerId,
            connection: candidate.origin.connection
        }, frame);
        if (refusal !== undefined) {
            return toCapacityDecision(refusal, current.value.socketFacts);
        }
        return {
            result: await this.admitAuthorizedMessage(current.value),
            socketFacts: current.value.socketFacts,
            currentnessRejection: undefined,
            roomNackReason: undefined
        };
    }

    private async admitAuthorizedMessage(
        input: WsQueueBoxServerInboundAuthority.AuthorizedMessage
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>> {
        const { message, fromPeerId, authorization, proof } = input;
        const scope = { applicationId: proof.scope.applicationId, workspaceId: proof.scope.workspaceId };
        const isFast = isALFastMessage(message);
        const direct = isFast ? this.#readFastCallback() : this.#directCallbacks.get(message.route.topicId);
        if (direct !== undefined) {
            await direct.onMessage(message, scope);
            return Either.ofRight({ kind: 'admitted' });
        }
        if (isFast) {
            return Either.ofLeft({ code: 'unsupported', message: 'This server delivers no fast message' });
        }
        const admitted = await this.#inboundRuntime.admitIncomingMessage(message, {
            kind: 'ws-client',
            peerId: fromPeerId,
            authenticatedScope: scope,
            ...(authorization.roomAudience === undefined
                ? {}
                : { groupRecipientPeerIds: [...authorization.roomAudience.recipientPeerIds] })
        });
        // An ACK that overtakes the head is counted ahead of it, and the head's open reads it.
        await this.#receipts.writeAdmittedReceipt({
            message,
            originPeerId: fromPeerId,
            roomAudience: authorization.roomAudience,
            acceptance: admitted.right,
            neverSentRecipientPeerIds: []
        });
        // Only the track's own refusal says the copy is behind the server's position: a storage refusal says nothing.
        if (
            admitted.right?.kind === 'not-admitted' && admitted.right.dropReasonCode === 'ordering-rejected' &&
            message.ordering?.reportAudience === true
        ) {
            this.#receipts.answerStaleCopy({
                message,
                originPeerId: fromPeerId,
                roomAudience: authorization.roomAudience,
                snapshot: await this.#inboundRuntime.readOrderingSnapshot(message)
            });
        }
        return admitted;
    }

    /**
     * Judged before the inbound runtime writes the message. A control is not judged at all. A refused message releases
     * its frame's hold at once and is answered with one NACK attempt; the refusal is returned for its caller to answer.
     */
    private admitSenderCapacity(
        send: WsQueueBoxServerCapacityNack.SenderMessage,
        frame: WsQueueBoxServerSocketIngress.GatedFrame | undefined
    ): WsQueueBoxServerCapacityRefusal | undefined {
        const { message, senderPeerId } = send;
        if (isALControlTypeId(message.payload.typeId)) {
            return undefined;
        }
        const refusal = this.#senderCapacity.admitSend({
            message,
            connectionPeerId: senderPeerId,
            effective: this.#receipts.resolveClientPolicy(message, senderPeerId),
            nowEpochMs: this.#clock.nowMs(),
            durableEffectTtlMs: this.#inboundRuntime.resolveDurableEffectTtlMs(message)
        }).left;
        if (refusal !== undefined) {
            frame?.hold.settle();
            this.#capacityNack.sendSenderMessageNack(send);
        }
        return refusal;
    }

    private recordSocketDecision(
        subject: WsQueueBoxServerSocketIngress.SocketSubject,
        decision: WsQueueBoxServerSocketIngress.SocketDecision
    ): Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance> {
        const outcome = decision.result.left !== undefined ? 'rejected' : decision.result.right?.kind;
        this.recordCurrentnessAckRejection(subject, decision);
        if (subject.ackFacts !== undefined && outcome !== undefined) {
            recordWsQueueBoxServerReceiptObservation(this.#receiptObserver, {
                ...subject.ackFacts,
                kind: 'socket-decision',
                serverPeerId: this.#serverPeerId,
                connectionId: subject.connectionId,
                fromPeerId: decision.socketFacts?.fromPeerId,
                authenticatedScope: decision.socketFacts?.authenticatedScope,
                scopeDisposition: decision.socketFacts?.scopeDisposition ?? 'unobserved',
                scopeAtEpochMs: decision.socketFacts?.scopeAtEpochMs,
                outcome,
                rejectionCode: decision.result.left?.code,
                handled: decision.result.right?.kind === 'control' ? decision.result.right.handled : undefined
            });
        }
        if (subject.businessFacts !== undefined && outcome !== undefined && outcome !== 'control') {
            recordWsQueueBoxServerReceiptObservation(this.#receiptObserver, {
                ...subject.businessFacts,
                kind: 'business-socket-decision',
                ...(decision.roomNackReason && { roomNackReason: decision.roomNackReason }),
                ...(decision.currentnessRejection && { currentnessRejection: decision.currentnessRejection }),
                serverPeerId: this.#serverPeerId,
                connectionId: subject.connectionId,
                fromPeerId: decision.socketFacts?.fromPeerId,
                authenticatedScope: decision.socketFacts?.authenticatedScope,
                scopeDisposition: decision.socketFacts?.scopeDisposition ?? 'unobserved',
                outcome,
                rejectionCode: decision.result.left?.code,
                notAdmittedReason: decision.result.right?.kind === 'not-admitted'
                    ? decision.result.right.reason
                    : undefined
            });
        }
        return decision.result;
    }

    private recordCurrentnessAckRejection(
        { ackFacts, connectionId }: WsQueueBoxServerSocketIngress.SocketSubject,
        { currentnessRejection }: WsQueueBoxServerSocketIngress.SocketDecision
    ): void {
        if (this.#receiptObserver === undefined || currentnessRejection === undefined || ackFacts === undefined) {
            return;
        }
        recordWsQueueBoxServerReceiptObservation(this.#receiptObserver, {
            kind: 'ack-rejection',
            serverPeerId: this.#serverPeerId,
            controlMsgId: ackFacts.controlMsgId,
            controlSenderId: ackFacts.controlSenderId,
            controlCreatedAtEpochMs: ackFacts.controlCreatedAtEpochMs,
            traceId: ackFacts.traceId,
            rejectionCode: 'unauthorized',
            owner: 'inbound-authority',
            connectionId,
            ...currentnessRejection
        });
    }
}

function toNoneKeptDecision(
    handled: boolean,
    socketFacts: WsQueueBoxServerReceiptSocketFacts | undefined
): WsQueueBoxServerSocketIngress.SocketDecision {
    return {
        result: Either.ofRight({ kind: 'control', handled }),
        socketFacts,
        currentnessRejection: undefined,
        roomNackReason: undefined
    };
}

/** A refusal's caller-visible answer: nothing was admitted, retained or receipted for it. */
function toCapacityDecision(
    refusal: WsQueueBoxServerCapacityRefusal,
    socketFacts: WsQueueBoxServerReceiptSocketFacts | undefined
): WsQueueBoxServerSocketIngress.SocketDecision {
    return {
        result: Either.ofLeft({ code: refusal.code, message: refusal.message }),
        socketFacts,
        currentnessRejection: undefined,
        roomNackReason: undefined
    };
}
