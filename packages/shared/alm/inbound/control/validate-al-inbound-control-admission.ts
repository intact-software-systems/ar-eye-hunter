import {
    isALHopCompletionAck,
    type ALAckPayload,
    type ALNackPayload,
    type ALPendingAckSnapshot
} from '../../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import { isALRecipientConfirmationAck } from '../../delivery/is-al-recipient-confirmation-ack.ts';
import type { ALInboundMessageOwner } from '../al-inbound-admission-store.ts';
import type { ALInboundControlAdmissionCandidate } from './compute-al-inbound-control-admission.ts';
import {
    hasALOutsideStatement,
    isALSameReceiptStatement,
    toALReceiptStatementHistory,
    toALReceiptStatementSubject,
    type ALReceiptStatementSubject
} from './is-al-same-receipt-statement.ts';

/** One acknowledgement, and what the relay holds of its message once those before it were judged. */
export interface ALInboundAcknowledgementJudgement {
    readonly ack: ALAckPayload;
    readonly pending: ALPendingAckSnapshot | undefined;
    readonly acks: readonly ALAckPayload[];
    readonly nacks: readonly ALNackPayload[];
    readonly owner: ALInboundMessageOwner;
}

/** Every reason this acknowledgement may not be admitted; an absent obligation makes the rest moot. */
export function validateALInboundAcknowledgement(
    { ack, pending, acks, nacks, owner }: ALInboundAcknowledgementJudgement
): readonly ALMessageRejection[] {
    if (!pending) {
        return [rejectInboundControl('Inbound acknowledgement sender has no pending obligation')];
    }
    const history = toALReceiptStatementHistory(acks, nacks);
    const subject = toALReceiptStatementSubject(ack);
    const issues: ALMessageRejection[] = [];
    if (!pending.expectedFromPeerIds.includes(ack.fromPeerId)) {
        issues.push(rejectInboundControl('Inbound acknowledgement sender has no pending obligation'));
    }
    if (ack.originPeerId !== owner.senderId) {
        issues.push(
            rejectInboundControl('Inbound acknowledgement names another origin than the message it acknowledges')
        );
    }
    if (history.acks.some((prior) => isSameAckIdentity(prior, subject))) {
        issues.push(rejectInboundControl('Inbound acknowledgement was already admitted'));
    }
    if (isALRecipientConfirmationAck(ack) && hasALOutsideStatement(pending, history, subject)) {
        issues.push(
            rejectInboundControl('Inbound acknowledgement names a recipient that answered it is not subscribed')
        );
    }
    return issues;
}

/** Why nothing of this control may be admitted: every acknowledgement of it was refused, or the rows pass a limit. */
export function validateALInboundControlAdmission(
    candidate: ALInboundControlAdmissionCandidate
): readonly ALMessageRejection[] {
    const { refusals, read: { arrived } } = candidate;
    const refused = refusals.length === arrived.length ? refusals.flat() : [];
    const exceedsLimits = candidate.acks.values.length > AL_MESSAGE_RESOURCE_LIMITS.collectionEntries ||
        !Number.isSafeInteger(candidate.controlExpireAtTimestamp) ||
        !Number.isSafeInteger(candidate.pendingExpireAtTimestamp);
    return exceedsLimits
        ? [...refused, rejectInboundControl('Inbound acknowledgement candidate exceeds persistence limits')]
        : refused;
}

/**
 * A recipient relay speaks for itself twice: `accepted` once it delivered, then its terminal ACK once its
 * subtree completed. Only the terminal one completes its hop, so the two never duplicate each other. A word a child
 * forwards for another recipient repeats only under its own proof: another proof is another statement.
 */
function isSameAckIdentity(prior: ALReceiptStatementSubject, ack: ALReceiptStatementSubject): boolean {
    return prior.control.type === 'ack' && ack.control.type === 'ack' &&
        prior.control.payload.fromPeerId === ack.control.payload.fromPeerId &&
        isALHopCompletionAck(prior.control.payload) === isALHopCompletionAck(ack.control.payload) &&
        isALSameReceiptStatement(prior, ack);
}

function rejectInboundControl(message: string): ALMessageRejection {
    return { code: 'unauthorized', message };
}
