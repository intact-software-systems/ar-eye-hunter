import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import type { ALInboundMessageRuntime } from '../../../alm/inbound/al-inbound-message-runtime.ts';
import type { Either } from '../../../resilience/Either.ts';
import {
    recordWsQueueBoxServerReceiptObservation,
    type WsQueueBoxServerReceiptObserver
} from '../ws-queue-box-server-receipt-observation.ts';
import type { WsQueueBoxServerSocketIngress } from './ws-queue-box-server-socket-ingress.ts';

interface RecordSocketDecisionInput {
    readonly receiptObserver: WsQueueBoxServerReceiptObserver | undefined;
    readonly serverPeerId: string;
    readonly subject: WsQueueBoxServerSocketIngress.SocketSubject;
    readonly decision: WsQueueBoxServerSocketIngress.SocketDecision;
}

/**
 * The observability of one socket decision, kept out of the admission flow: for an attached receipt observer it records
 * the ack-level and business-level socket-decision facts, and, before them, a currentness ack rejection the authority
 * reported. It reads the decision the sender is answered with and returns that result unchanged.
 */
export function recordWsQueueBoxServerSocketDecision(
    input: RecordSocketDecisionInput
): Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance> {
    const { receiptObserver, serverPeerId, subject, decision } = input;
    const outcome = decision.result.left !== undefined ? 'rejected' : decision.result.right?.kind;
    recordCurrentnessAckRejection(input);
    if (subject.ackFacts !== undefined && outcome !== undefined) {
        recordWsQueueBoxServerReceiptObservation(receiptObserver, {
            ...subject.ackFacts,
            kind: 'socket-decision',
            serverPeerId,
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
        recordWsQueueBoxServerReceiptObservation(receiptObserver, {
            ...subject.businessFacts,
            kind: 'business-socket-decision',
            ...(decision.roomNackReason && { roomNackReason: decision.roomNackReason }),
            ...(decision.currentnessRejection && { currentnessRejection: decision.currentnessRejection }),
            serverPeerId,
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

function recordCurrentnessAckRejection(input: RecordSocketDecisionInput): void {
    const { receiptObserver, serverPeerId } = input;
    const { ackFacts, connectionId } = input.subject;
    const { currentnessRejection } = input.decision;
    if (receiptObserver === undefined || currentnessRejection === undefined || ackFacts === undefined) {
        return;
    }
    recordWsQueueBoxServerReceiptObservation(receiptObserver, {
        kind: 'ack-rejection',
        serverPeerId,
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
