import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALNackPayload } from '../../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import type { ALInboundMessageRuntime } from '../../../alm/inbound/al-inbound-message-runtime.ts';
import { Either } from '../../../resilience/Either.ts';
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

export namespace WsQueueBoxServerSocketIngress {
    export interface Dependencies {
        readonly serverPeerId: string;
        readonly receiptObserver: WsQueueBoxServerReceiptObserver | undefined;
        readonly inboundAuthority: WsQueueBoxServerInboundAuthority;
        readonly inboundRuntime: ALInboundMessageRuntime;
        readonly receipts: WsQueueBoxServerReceiptAggregation;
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
 * A decoded socket frame's way in: the inbound authority decides it, the inbound runtime admits or retains what it
 * lets through, and an attached receipt observer records the decision the sender is answered with.
 */
export class WsQueueBoxServerSocketIngress {
    readonly #serverPeerId: string;
    readonly #receiptObserver: WsQueueBoxServerReceiptObserver | undefined;
    readonly #inboundAuthority: WsQueueBoxServerInboundAuthority;
    readonly #inboundRuntime: ALInboundMessageRuntime;
    readonly #receipts: WsQueueBoxServerReceiptAggregation;

    constructor(dependencies: WsQueueBoxServerSocketIngress.Dependencies) {
        this.#serverPeerId = dependencies.serverPeerId;
        this.#receiptObserver = dependencies.receiptObserver;
        this.#inboundAuthority = dependencies.inboundAuthority;
        this.#inboundRuntime = dependencies.inboundRuntime;
        this.#receipts = dependencies.receipts;
    }

    async acceptIncomingMessage(
        decoded: Either<ALMessageRejection, ALMessage>,
        connectionId: string
    ): Promise<Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>> {
        const subject = this.#receiptObserver && decoded.right
            ? {
                ackFacts: toWsQueueBoxServerReceiptAckFacts(decoded.right),
                businessFacts: toWsQueueBoxServerReceiptBusinessFacts(decoded.right),
                connectionId
            }
            : undefined;
        const decision = await this.acceptDecodedMessage(decoded, connectionId);
        return subject === undefined ? decision.result : this.recordSocketDecision(subject, decision);
    }

    private async acceptDecodedMessage(
        decoded: Either<ALMessageRejection, ALMessage>,
        connectionId: string
    ): Promise<WsQueueBoxServerSocketIngress.SocketDecision> {
        const decision = await this.#inboundAuthority.readSocketAdmission(decoded, connectionId);
        if (decision.kind === 'finished') {
            return {
                result: decision.result,
                socketFacts: decision.socketFacts,
                currentnessRejection: decision.currentnessRejection,
                roomNackReason: decision.roomNackReason
            };
        }
        if (decision.kind === 'retain') {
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
        return await this.acceptAuthorizedCandidate(decision.value, connectionId);
    }

    /** The candidate's connection and scope are checked again, since its authorization may have awaited. */
    private async acceptAuthorizedCandidate(
        candidate: WsQueueBoxServerInboundAuthority.AuthorizedCandidate,
        connectionId: string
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
        const admitted = await this.#inboundRuntime.admitIncomingMessage(message, {
            kind: 'ws-client',
            peerId: fromPeerId,
            authenticatedScope: { applicationId: proof.scope.applicationId, workspaceId: proof.scope.workspaceId },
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
        return admitted;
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
                rejectionCode: decision.result.left?.code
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
