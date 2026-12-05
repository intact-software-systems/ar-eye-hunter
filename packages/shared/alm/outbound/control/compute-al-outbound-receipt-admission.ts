import type { ALReceiptPayload } from '../../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-stores.ts';
import { computeALReceiptRetentionExpiryMs } from '../../delivery/compute-al-receipt-retention-expiry-ms.ts';
import {
    toALOutboundSentPositionMutations,
    type ALOutboundAdmissionMutation
} from '../admission/al-outbound-admission-mutations.ts';
import type {
    ALOutboundMessageVersion,
    ALOutboundReceiptTrackPositions,
    ALOutboundVersionedClientRecord
} from '../admission/al-outbound-admission-store.ts';
import type { ALStoredOutboundMessage } from '../admission/al-outbound-admission-validation.ts';
import { computeALOutboundRoomSentFloorReceipt } from '../admission/sequencing/al-outbound-room-sent-floor.ts';
import type { ALOutboundSettlementFact } from '../al-outbound-message-runtime.ts';
import type { ALOutboundFirstHopWaitSnapshot } from '../first-hop/compute-al-outbound-first-hop-wait.ts';
import {
    isALOutboundReceiptComplete,
    toALOutboundAcknowledgementFact
} from '../transition-al-outbound-pending-ack.ts';
import { toALOutboundStandingRefusals } from './to-al-outbound-receipt-classes.ts';

/** What one origin holds about the message a receipt names, read in one session. */
export interface ALOutboundReceiptAdmissionSurface {
    readonly stored: ALStoredOutboundMessage | undefined;
    readonly pending: ALOutboundPendingAckSnapshot | undefined;
    /** The sender's wait for the server to first answer for the message, which any receipt of it ends. */
    readonly firstHopWait: ALOutboundFirstHopWaitSnapshot | undefined;
    readonly clientRecord: ALOutboundVersionedClientRecord | undefined;
    readonly messageVersion: ALOutboundMessageVersion | undefined;
    /**
     * Read only for an `admitted` receipt, the one phase carrying the audience the server routed, of a sequenced
     * message at a pair whose session's pairs share its heads; undefined otherwise.
     */
    readonly trackPositions: ALOutboundReceiptTrackPositions | undefined;
}

export interface ALOutboundReceiptAdmissionRead extends ALOutboundReceiptAdmissionSurface {
    readonly receipt: ALReceiptPayload;
    readonly nowMs: number;
}

/**
 * The receipt row a receipt leaves. Every phase keeps it until the message deadline plus the receipt
 * grace: a terminal receipt leaves its final snapshot and ends the message, so a later receipt is refused.
 */
export interface ALOutboundReceiptWrite {
    readonly value: ALOutboundPendingAckSnapshot;
    readonly expireAtTimestamp: number;
}

export interface ALOutboundReceiptAdmissionCandidate {
    readonly read: ALOutboundReceiptAdmissionRead;
    /** Undefined when the receipt names nothing it could move: validation says why. */
    readonly write: ALOutboundReceiptWrite | undefined;
}

/**
 * A receipt answers against the row an earlier receipt left, or, when none has, against the message
 * the origin sent: a terminal receipt may overtake its `admitted` one. It replaces the expected set with
 * the server's frozen audience and adds the recipients it confirmed, and those it records outside the
 * audience, to those already counted. A server's receipt carries no refused list: the row keeps the refusals it
 * holds of recipients still expected and unconfirmed, which only the WS server's own row has, from its sessions'
 * NACKs. A WS client's row refuses nobody, so on `ws` an origin's `refusedRecipientPeerIds` is always empty, and a
 * session's refusal reaches it only as `timed-out` at the message deadline.
 */
export function computeALOutboundReceiptAdmission(
    read: ALOutboundReceiptAdmissionRead
): ALOutboundReceiptAdmissionCandidate {
    const current = read.pending ?? toTrackedReceipt(read);
    if (current === undefined) {
        return { read, write: undefined };
    }
    const expected = read.receipt.expectedRecipientPeerIds;
    const acked = new Set([...current.ackedPeerIds, ...read.receipt.confirmedRecipientPeerIds]);
    const outside = new Set([...current.outsideAudiencePeerIds, ...read.receipt.outsideAudienceRecipientPeerIds]);
    const peers = {
        expectedPeerIds: expected,
        ackedPeerIds: expected.filter((peerId) => acked.has(peerId)),
        outsideAudiencePeerIds: expected.filter((peerId) => outside.has(peerId)),
        refusedPeers: current.refusedPeers
    };
    return {
        read,
        write: {
            value: { ...current, ...peers, refusedPeers: toALOutboundStandingRefusals(peers) },
            expireAtTimestamp: computeALReceiptRetentionExpiryMs(current.deadlineAtMs)
        }
    };
}

/** Every reason this receipt may not move the origin's receipt; a missing row and message make the rest moot. */
export function validateALOutboundReceiptAdmission(
    candidate: ALOutboundReceiptAdmissionCandidate
): readonly ALMessageRejection[] {
    const { read, write } = candidate;
    if (read.stored?.ended) {
        return [refuseReceipt('AL receipt names a message that has ended')];
    }
    if (write === undefined) {
        return [toMissingReceiptRejection(read)];
    }
    const issues: ALMessageRejection[] = [];
    if (!isALLogicalReceiptMode(write.value.mode)) {
        issues.push(refuseReceipt('AL receipt names a message that tracks no logical recipient receipt'));
    }
    if (read.receipt.phase === 'admitted' && write.value.deadlineAtMs <= read.nowMs) {
        issues.push(refuseReceipt('AL admitted receipt arrived after its message deadline'));
    }
    if (write.expireAtTimestamp <= read.nowMs) {
        issues.push(refuseReceipt('AL receipt arrived after its message deadline and the receipt grace'));
    }
    if (read.receipt.phase !== 'timed-out' && read.pending !== undefined && hasSameReceipt(read.pending, write.value)) {
        issues.push(refuseReceipt('AL receipt moves no receipt of its message'));
    }
    return issues;
}

export function toALOutboundReceiptMutation(
    write: ALOutboundReceiptWrite,
    receipt: ALReceiptPayload
): ALOutboundAdmissionMutation {
    return {
        kind: 'set-pending-ack',
        originPeerId: receipt.originPeerId,
        snapshot: write.value,
        expireAtTimestamp: write.expireAtTimestamp
    };
}

/**
 * The shared-head rows the receipt's commit writes beside its receipt row: each recipient the server sent the
 * sequence, moved to it as a recording admission moves its own and never back, and a room-wide sent position that
 * waited on this receipt no longer waiting, so the other carrier pair reads those recipients at their rows. A receipt
 * speaks only for its own sequence, so a floor that does not wait on it is left as it is.
 */
export function toALOutboundReceiptTrackMutations(
    track: ALOutboundReceiptTrackPositions | undefined,
    write: ALOutboundReceiptWrite
): readonly ALOutboundAdmissionMutation[] {
    if (track === undefined) {
        return [];
    }
    const { trackKey, seq } = track.positions;
    const observed = track.roomFloor;
    const value = observed === undefined ? undefined : computeALOutboundRoomSentFloorReceipt(observed, seq);
    const expireAtTimestamp = write.value.deadlineAtMs;
    return [
        ...toALOutboundSentPositionMutations(track.positions, expireAtTimestamp, 'ordering-head'),
        ...(value === undefined
            ? []
            : [{ kind: 'set-room-sent-floor', trackKey, observed, value, expireAtTimestamp } as const])
    ];
}

/** A `timed-out` aggregate, or a receipt that confirms every recipient, is the message's terminal settlement. */
export function isALOutboundTerminalReceipt(
    read: ALOutboundReceiptAdmissionRead,
    write: ALOutboundReceiptWrite
): boolean {
    return read.receipt.phase === 'timed-out' || isALOutboundReceiptComplete(write.value);
}

/**
 * The receipt as the delivery fact its commit states; a `timed-out` aggregate never completes it. Its hops
 * are the next hops the sent message named: none at a WS client, whose one hop is its unnamed server, and
 * at the WS server the recipient sessions themselves, each complete once the receipt confirms it.
 */
export function toALOutboundReceiptSettlement(
    read: ALOutboundReceiptAdmissionRead,
    write: ALOutboundReceiptWrite,
    traceId: string
): ALOutboundSettlementFact {
    const nextHopPeerIds = read.stored?.policy.ackTracking?.nextHopPeerIds ?? [];
    return toALOutboundAcknowledgementFact({
        receipt: write.value,
        hops: {
            nextHopPeerIds,
            completedHopPeerIds: nextHopPeerIds.filter((peerId) => write.value.ackedPeerIds.includes(peerId))
        },
        complete: read.receipt.phase !== 'timed-out' && isALOutboundReceiptComplete(write.value),
        traceId
    });
}

/**
 * The receipt row the origin's sent message would have: the server's receipts own its schedule, so no
 * `ack-timeout` work is written for it, and its deadline is the message's.
 */
function toTrackedReceipt(read: ALOutboundReceiptAdmissionRead): ALOutboundPendingAckSnapshot | undefined {
    const { stored, receipt } = read;
    const tracking = stored?.policy.ackTracking;
    if (!stored || stored.reference.senderId !== receipt.originPeerId || !tracking) {
        return undefined;
    }
    return {
        msgId: receipt.msgId,
        mode: tracking.mode,
        expectedPeerIds: [],
        ackedPeerIds: [],
        outsideAudiencePeerIds: [],
        refusedPeers: [],
        timeoutMs: tracking.timeoutMs,
        maxAttempts: tracking.maxAttempts,
        attempts: 0,
        deadlineAtMs: stored.reference.expiresAtMs
    };
}

function toMissingReceiptRejection(read: ALOutboundReceiptAdmissionRead): ALMessageRejection {
    return read.stored && read.stored.reference.senderId === read.receipt.originPeerId
        ? refuseReceipt('AL receipt names a message that tracks no receiver receipt')
        : refuseReceipt('AL receipt names no retained outbound message of its origin');
}

function hasSameReceipt(pending: ALOutboundPendingAckSnapshot, next: ALOutboundPendingAckSnapshot): boolean {
    return hasSamePeers(pending.expectedPeerIds, next.expectedPeerIds) &&
        hasSamePeers(pending.ackedPeerIds, next.ackedPeerIds) &&
        hasSamePeers(pending.outsideAudiencePeerIds, next.outsideAudiencePeerIds);
}

function hasSamePeers(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((peerId) => right.includes(peerId));
}

/** The code the control admission refuses an already-counted or unmatched acknowledgement with. */
function refuseReceipt(message: string): ALMessageRejection {
    return { code: 'unauthorized', message };
}
