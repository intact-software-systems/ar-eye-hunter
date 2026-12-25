import {
    isALHopCompletionAck,
    type ALAckPayload,
    type ALNackPayload
} from '../../al-contracts/al-control.ts';
import type { ALAckAlgo, ALReceiptMode } from '../../al-contracts/al-policy.ts';
import { isALOwnWord } from '../../al-contracts/receipt-proof/al-receipt-proof.ts';
import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import type { ALOutboundPendingAckSnapshot } from '../al-runtime-state-snapshots.ts';
import { isALRecipientConfirmationAck } from '../delivery/is-al-recipient-confirmation-ack.ts';
import type {
    ALOutboundAckTrackingPlan,
    ALOutboundSettlementFact
} from './al-outbound-message-runtime.ts';
import {
    toALOutboundReceiptClasses,
    toALOutboundStandingRefusals,
    type ALOutboundReceiptPeers
} from './control/to-al-outbound-receipt-classes.ts';

/** What a control's commit does to the receipt row: leaves it, removes it, or sets it to `value`. */
export type ALPendingAckWrite =
    | Readonly<{ kind: 'unchanged'; }>
    | Readonly<{ kind: 'remove'; }>
    | Readonly<{ kind: 'set'; value: ALOutboundPendingAckSnapshot; }>;

/**
 * What one peer knows of the relay tree: its own next hops, and those whose subtree completed (a leaf
 * that delivered, or a relay whose terminal ACK arrived). No peer sees the tree beyond its own hops.
 */
export interface OverlayTree {
    readonly nextHopPeerIds: readonly string[];
    readonly completedHopPeerIds: readonly string[];
}

/** A receipt row as far as its acknowledgement states it, with the local hop view of its origin. */
export interface ToALOutboundAcknowledgementFactInput {
    readonly receipt: Pick<
        ALOutboundPendingAckSnapshot,
        'msgId' | 'mode' | 'expectedPeerIds' | 'ackedPeerIds' | 'outsideAudiencePeerIds' | 'refusedPeers'
    >;
    readonly hops: OverlayTree;
    readonly complete: boolean;
    /** The trace of the request whose commit moved the receipt. */
    readonly traceId: string;
}

export interface TrackALOutboundPendingAckSnapshotInput {
    readonly msgId: string;
    readonly current: ALOutboundPendingAckSnapshot | undefined;
    readonly acks: readonly ALAckPayload[];
    readonly tracking: ALOutboundAckTrackingPlan;
    readonly nowMs: number;
}

export interface AcceptALOutboundPendingAckSnapshotInput {
    readonly current: ALOutboundPendingAckSnapshot | undefined;
    readonly acks: readonly ALAckPayload[];
    readonly ack: ALAckPayload;
}

/** Whether a dispatch writes a receipt row for this tracking: somebody to expect, and a window to wait in. */
export function isALOutboundAckTrackingWritable(tracking: ALOutboundAckTrackingPlan): boolean {
    return tracking.enabled && tracking.expectedPeerIds.length > 0 && tracking.timeoutMs > 0;
}

/**
 * The receipt an admission tracks: the mode of the receipt row its commit writes, `none` when it writes
 * none (R-S3a-4, and a `qos.ack` timeout of 0). A `receiver` or `leader` receipt that expects nobody yet is the
 * exception: the WS server's `admitted` receipt creates its row, and an empty frozen audience completes
 * it at admission.
 */
export function toALOutboundTrackedReceiptAlgo(
    ackTracking: ALOutboundAckTrackingPlan | null | undefined
): ALAckAlgo {
    if (ackTracking?.enabled !== true) {
        return 'none';
    }
    if (isALLogicalReceiptMode(ackTracking.mode) && ackTracking.expectedPeerIds.length === 0) {
        return ackTracking.mode;
    }
    return isALOutboundAckTrackingWritable(ackTracking) ? ackTracking.mode : 'none';
}

/**
 * The receipt row a dispatch's tracking leaves, complete or not, before the dispatch names its first attempt: the
 * dispatch alone knows whether it opens the row or keeps the attempt an open row names.
 */
export type ALOutboundTrackedReceipt = Omit<ALOutboundPendingAckSnapshot, 'firstAttempt'>;

export function toALOutboundTrackedReceipt(
    input: TrackALOutboundPendingAckSnapshotInput
): ALOutboundTrackedReceipt {
    const { mode } = input.tracking;
    const replace = input.tracking.expectedPeerIdsUpdate === 'replace';
    const expectedPeerIds = new Set(replace ? [] : input.current?.expectedPeerIds);
    const ackedPeerIds = new Set(replace ? [] : input.current?.ackedPeerIds);
    for (const peerId of input.tracking.expectedPeerIds) {
        expectedPeerIds.add(peerId);
    }
    for (const ack of input.acks) {
        const peerId = toALOutboundAckedPeerId(mode, ack);
        if (peerId !== undefined && (expectedPeerIds.size === 0 || expectedPeerIds.has(peerId))) {
            ackedPeerIds.add(peerId);
        }
    }
    if (replace && input.current) {
        for (const peerId of input.current.ackedPeerIds) {
            if (expectedPeerIds.has(peerId)) {
                ackedPeerIds.add(peerId);
            }
        }
    }
    const outsideAudiencePeerIds = (input.current?.outsideAudiencePeerIds ?? [])
        .filter((peerId) => expectedPeerIds.has(peerId));
    const peers = {
        expectedPeerIds: [...expectedPeerIds],
        ackedPeerIds: [...ackedPeerIds],
        outsideAudiencePeerIds,
        refusedPeers: input.current?.refusedPeers ?? []
    };
    return {
        msgId: input.msgId,
        mode,
        ...peers,
        refusedPeers: toALOutboundStandingRefusals(peers),
        timeoutMs: input.tracking.timeoutMs,
        // The re-plan of a resend reads the message alone, which does not tell the budget its leg was given.
        maxAttempts: input.current?.maxAttempts ?? input.tracking.maxAttempts,
        attempts: input.current?.attempts ?? 0,
        deadlineAtMs: input.nowMs + input.tracking.timeoutMs
    };
}

export function trackALOutboundPendingAckSnapshot(
    input: TrackALOutboundPendingAckSnapshotInput
): ALOutboundTrackedReceipt | undefined {
    const pending = toALOutboundTrackedReceipt(input);
    return isALOutboundReceiptComplete(pending) ? undefined : pending;
}

export function acceptALOutboundPendingAckSnapshot(
    input: AcceptALOutboundPendingAckSnapshotInput
): ALOutboundPendingAckSnapshot | undefined {
    if (!input.current) {
        return undefined;
    }

    const { mode, expectedPeerIds } = input.current;
    const ackedPeerIds = new Set(input.current.ackedPeerIds);
    for (const ack of [input.ack, ...input.acks]) {
        const peerId = toALOutboundAckedPeerId(mode, ack);
        if (peerId !== undefined && (expectedPeerIds.length === 0 || expectedPeerIds.includes(peerId))) {
            ackedPeerIds.add(peerId);
        }
    }
    const accepted = { ...input.current, ackedPeerIds: [...ackedPeerIds] };
    return { ...accepted, refusedPeers: toALOutboundStandingRefusals(accepted) };
}

/**
 * An outside-audience NACK places its recipient outside the audience: neither confirmed nor still owed (PL10), and no
 * longer refused, since an outside answer outranks a refusal.
 */
export function acceptALOutboundOutsideAudienceNack(
    current: ALOutboundPendingAckSnapshot,
    logicalRecipientPeerId: string
): ALOutboundPendingAckSnapshot {
    const accepted = {
        ...current,
        outsideAudiencePeerIds: [...new Set([...current.outsideAudiencePeerIds, logicalRecipientPeerId])]
    };
    return { ...accepted, refusedPeers: toALOutboundStandingRefusals(accepted) };
}

/**
 * The peer an ACK confirms in a receipt of this mode: the logical recipient it speaks for under
 * `receiver` and `leader`, unless it is the hop completion of a recipient that delivered nothing, and the hop that
 * sent it otherwise. A hop ACK names the hop itself, so it never stands in
 * for a logical recipient it did not name. Under `subtree` only the completion ACK of the hop itself
 * confirms it, never an ACK it relays for a recipient below it.
 */
export function toALOutboundAckedPeerId(mode: ALReceiptMode, ack: ALAckPayload): string | undefined {
    switch (mode) {
        case 'receiver':
        case 'leader':
            return isALRecipientConfirmationAck(ack) ? ack.logicalRecipientPeerId : undefined;
        case 'subtree':
            return isALHopCompletionAck(ack) ? ack.fromPeerId : undefined;
        case 'hop':
            return ack.fromPeerId;
    }
}

/** The next hops whose subtree these ACKs completed: what the sender knows of the tree below it. */
export function toALOutboundCompletedHopPeerIds(acks: readonly ALAckPayload[]): readonly string[] {
    return [...new Set(acks.filter(isALHopCompletionAck).map((ack) => ack.fromPeerId))];
}

/**
 * The acknowledgement a receipt row states. Under `hop` and `subtree` the row counts next hops, so its
 * peers are both the hop and the recipient lists. Under `receiver` and `leader` the row counts logical recipients,
 * and the hop lists come from the hop view alone: the completed hops, and the next hops still open.
 */
export function toALOutboundAcknowledgementFact(input: ToALOutboundAcknowledgementFactInput): ALOutboundSettlementFact {
    const { receipt, hops } = input;
    const classes = toALOutboundReceiptClasses(receipt);
    const receiverHops = isALLogicalReceiptMode(receipt.mode);
    return {
        kind: 'acknowledgement',
        msgId: receipt.msgId,
        traceId: input.traceId,
        mode: receipt.mode,
        confirmedHopPeerIds: receiverHops ? hops.completedHopPeerIds : classes.confirmedPeerIds,
        unconfirmedHopPeerIds: receiverHops
            ? hops.nextHopPeerIds.filter((peerId) => !hops.completedHopPeerIds.includes(peerId))
            : classes.unconfirmedPeerIds,
        expectedRecipientPeerIds: receipt.expectedPeerIds,
        confirmedRecipientPeerIds: classes.confirmedPeerIds,
        unconfirmedRecipientPeerIds: classes.unconfirmedPeerIds,
        refusedRecipientPeerIds: classes.refusedPeerIds,
        outsideAudienceRecipientPeerIds: classes.outsideAudiencePeerIds,
        complete: input.complete
    };
}

/**
 * Every expected peer is acked or outside the audience, and somebody confirmed: a receipt whose every recipient is
 * outside confirmed nothing, so it stays open until its deadline, and one a peer refused never completes. A receipt
 * that expected nobody is complete.
 */
export function isALOutboundReceiptComplete(pending: ALOutboundReceiptPeers): boolean {
    const classes = toALOutboundReceiptClasses(pending);
    return pending.expectedPeerIds.length === 0 ||
        (classes.confirmedPeerIds.length > 0 && classes.unconfirmedPeerIds.length === 0 &&
            classes.refusedPeerIds.length === 0);
}

/**
 * The receipt row a peer's terminal NACK leaves. One in its recipient's own word refuses that recipient while the
 * receipt still owes it, recorded in the row; the first refusal stands. One that refuses nobody removes a receipt
 * that owes nobody, which no confirmation can complete, and leaves any other as it is.
 */
export function computeALOutboundPeerRefusalWrite(
    current: ALOutboundPendingAckSnapshot,
    nack: ALNackPayload
): ALPendingAckWrite {
    const unconfirmedPeerIds = toALOutboundReceiptClasses(current).unconfirmedPeerIds;
    if (isALOwnWord(nack) && unconfirmedPeerIds.includes(nack.fromPeerId)) {
        const refusal = { peerId: nack.fromPeerId, reason: nack.reason };
        return { kind: 'set', value: { ...current, refusedPeers: [...current.refusedPeers, refusal] } };
    }
    return unconfirmedPeerIds.length === 0 ? { kind: 'remove' } : { kind: 'unchanged' };
}
