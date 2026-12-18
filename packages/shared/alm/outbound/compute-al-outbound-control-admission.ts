import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import {
    isALHopCompletionAck,
    type ALAckPayload,
    type ALNackPayload,
    type ALParsedControlMessage,
    type ALPeerControlMessage,
    type ALRepairPayload
} from '../../al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../al-contracts/al-message-resource-limits.ts';
import { toALSeqRangesText } from '../../al-contracts/al-seq-range.ts';
import type { ALReceiptProofRefusal } from '../../al-contracts/receipt-proof/al-receipt-proof.ts';
import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import type {
    ALOutboundPendingAckSnapshot
} from '../al-runtime-state-snapshots.ts';
import { toExpireAtTimestampFromNow, type NormalizedALRuntimeStoreRetentionConfig } from '../ALStoreRetention.ts';
import { isALOutsideAudienceNackReason } from '../delivery/is-al-outside-audience-nack-reason.ts';
import { isALTerminalNackReason } from '../delivery/is-al-terminal-nack-reason.ts';
import type { ALOutboundAdmissionMutation } from './admission/al-outbound-admission-mutations.ts';
import {
    toALOutboundMessageFence,
    type ALOutboundMessageFence,
    type ALOutboundMessageVersion,
    type ALOutboundRepairHint
} from './admission/al-outbound-admission-store.ts';
import type { ALStoredOutboundMessage } from './admission/al-outbound-admission-validation.ts';
import type { ALOutboundSettlementFact } from './al-outbound-message-runtime.ts';
import {
    computeALOutboundNotYetInSyncRetry,
    toALOutboundNotYetInSyncExhaustedFact,
    type ALOutboundNotYetInSyncRetryDecision,
    type ALOutboundNotYetInSyncRetryRead
} from './control/compute-al-outbound-not-yet-in-sync-retry.ts';
import { isALOutboundImpliedNotSubscribedAck } from './control/is-al-outbound-implied-not-subscribed-ack.ts';
import {
    isALOutboundRelayRejectionReason,
    resolveALOutboundRelayRejection,
    toALOutboundRelayRejectedFact
} from './control/resolve-al-outbound-relay-rejection.ts';
import { toALOutboundControlRepairHint } from './control/to-al-outbound-control-repair-hint.ts';
import {
    isSameALOutboundReceiptClasses,
    toALOutboundUnsettledPeerIds
} from './control/to-al-outbound-receipt-classes.ts';
import {
    toALOutboundEndingRefusals,
    toALOutboundHopRefusedFact
} from './control/to-al-outbound-receipt-exhausted-fact.ts';
import { toALOutboundEndedTimeoutEffectIds } from './control/write-al-outbound-work-completions.ts';
import type { ALOutboundFirstHopWaitSnapshot } from './first-hop/compute-al-outbound-first-hop-wait.ts';
import {
    isALOutboundEndingReceiptWrite,
    toALOutboundControlMessageEnd
} from './message-end/to-al-outbound-control-message-end.ts';
import { toALOutboundRepairHintEffectId } from './to-al-outbound-effect-id.ts';
import {
    acceptALOutboundOutsideAudienceNack,
    acceptALOutboundPendingAckSnapshot,
    computeALOutboundPeerRefusalWrite,
    isALOutboundReceiptComplete,
    toALOutboundAcknowledgementFact,
    toALOutboundCompletedHopPeerIds,
    type ALPendingAckWrite
} from './transition-al-outbound-pending-ack.ts';

export type ALControlHistory =
    | Readonly<{ kind: 'acks'; values: readonly ALAckPayload[]; }>
    | Readonly<{ kind: 'nacks'; values: readonly ALNackPayload[]; }>
    | Readonly<{ kind: 'repairs'; values: readonly ALRepairPayload[]; }>;

/**
 * Who handed this control to its outbound owner: the trusted server of a WS client, which speaks for the
 * relay it is and never relays a peer NACK, or a peer. Trust follows the source, never the carrier.
 */
export type ALOutboundControlSource = 'trusted-server' | 'peer';

/**
 * Who may ask for the repair of a send that tracks no receipt: a recipient its frozen audience names, or, for a room send
 * to no one addressee that froze none, any requester the repair authority planned a repair to.
 */
export type ALOutboundUnreceiptedRepairAudience =
    | Readonly<{ kind: 'frozen'; recipientPeerIds: readonly string[]; }>
    | Readonly<{ kind: 'planned'; }>;

export interface ALControlAdmissionRead {
    readonly parsed: ALPeerControlMessage;
    readonly source: ALOutboundControlSource;
    /** The carrier the control reached this owner on: an acknowledgement is recorded under it, whatever its sender named. */
    readonly carrier: ALDeliveryCarrier;
    /** The composition's fixed hops (a WS client's server), expected repair peers of every send; undefined for none. */
    readonly hopPeerIds: readonly string[] | undefined;
    readonly targetMsgId: string;
    readonly nowMs: number;
    readonly owner?: string;
    /** The version of the message's rows, which every commit that writes one of them moves; read with its owner. */
    readonly messageVersion: ALOutboundMessageVersion | undefined;
    readonly sent?: ALStoredOutboundMessage;
    readonly pending?: ALOutboundPendingAckSnapshot;
    /**
     * Read only for a send that tracks no receipt and holds no receipt row; `undefined` for any other, for one outside a
     * room, or one gone.
     */
    readonly unreceiptedRepairAudience: ALOutboundUnreceiptedRepairAudience | undefined;
    /**
     * Read only for a gap NACK a relay re-sends: the send is a room send, whose repair authority admits that NACK only
     * after it planned a repair to its sender, a ready room neighbour (6d); `false` for any other control.
     */
    readonly isRoomRepairedRelayedGapNack: boolean;
    /**
     * This owner's own peer when it relays others' copies, which a child of a row another sender owns (its forward
     * record) answers addressed to; `undefined` for an owner that never relays.
     */
    readonly relayPeerId: string | undefined;
    /** The sender's wait for its own hop to first answer for the message; absent when it waits on none. */
    readonly firstHopWait?: ALOutboundFirstHopWaitSnapshot;
    readonly history: ALControlHistory;
    /** The ACKs admitted before this control, which the hop view reads whatever kind of control it is. */
    readonly acknowledgements: readonly ALAckPayload[];
    /** Who spoke the control: its carrier authenticated its peer, its recipient's frozen key verified it, or why not. */
    readonly recipientProof: 'carrier-authenticated' | 'verified' | ALReceiptProofRefusal;
    /** The not-yet-in-sync retry a NACK owes, read with the rows its commit is fenced on; undefined when it owes none. */
    readonly notYetInSyncRetry: ALOutboundNotYetInSyncRetryRead | undefined;
}

export interface ALRepairHintEffectWrite {
    readonly effectId: string;
    readonly payload: Readonly<{
        kind: 'repair-hint';
        msgId: string;
        request: ALOutboundRepairHint;
    }>;
    readonly retryAtMs: number;
    readonly expireAtTimestamp: number;
}

export interface ALControlAdmissionCandidate {
    readonly read: ALControlAdmissionRead;
    readonly history: ALControlHistory;
    readonly pending: ALPendingAckWrite;
    readonly removeRepairAttempt: boolean;
    /** The first-hop wait a refusal of the whole send ended, which the same commit removes. */
    readonly removeFirstHopWait: boolean;
    /** The timers of the receipt and the first-hop wait this control ended, which the same commit completes. */
    readonly endedTimeoutEffectIds: readonly string[];
    /** The end of the message whose terminal settlement this control states; empty for every other control. */
    readonly messageEnd: readonly ALOutboundAdmissionMutation[];
    readonly receiptExpireAtTimestamp: number;
    readonly repairEffect?: ALRepairHintEffectWrite;
    readonly controlExpireAtTimestamp: number;
    /**
     * The control's commit is fenced on its message alone: a commit of another message of the owner never moves it.
     * Undefined without an owner, whose control validation refuses.
     */
    readonly messageFence: ALOutboundMessageFence | undefined;
    /** The not-yet-in-sync retry the control's own commit writes, so the NACK and its retry land or fail as one. */
    readonly notYetInSyncRetry: ALOutboundNotYetInSyncRetryDecision;
}

export function computeALOutboundControlAdmission(
    read: ALControlAdmissionRead,
    retention: NormalizedALRuntimeStoreRetentionConfig
): ALControlAdmissionCandidate {
    const history = appendControlHistory(read);
    const pending = computePendingAckWrite(read);
    const ending = isALOutboundEndingReceiptWrite({ read, pending });
    const terminal = read.parsed.type === 'nack' && isALTerminalNackReason(read.parsed.payload.reason) &&
        (read.pending === undefined || ending);
    const receiptEnded = terminal || ending || pending.kind === 'remove';
    const messageEnd = toALOutboundControlMessageEnd({ read, pending });
    return {
        read,
        history,
        pending,
        messageEnd,
        removeRepairAttempt: receiptEnded || messageEnd.length > 0,
        ...toEndedTimers(
            read,
            receiptEnded,
            terminal || resolveALOutboundRelayRejection(read) !== undefined || isOwnHopNotYetInSync(read)
        ),
        receiptExpireAtTimestamp: pending.kind === 'set' && !isALOutboundReceiptComplete(pending.value)
            ? read.sent?.reference.expiresAtMs ?? read.nowMs
            : Math.max(
                read.sent?.reference.expiresAtMs ?? 0,
                toExpireAtTimestampFromNow(retention.durableEffectTtlMs, read.nowMs)
            ),
        repairEffect: toRepairHintEffect(read),
        controlExpireAtTimestamp: toExpireAtTimestampFromNow(retention.controlHistoryTtlMs, read.nowMs),
        messageFence: read.owner === undefined ? undefined : toALOutboundMessageFence(
            { originPeerId: read.owner, msgId: read.targetMsgId },
            read.messageVersion,
            read.sent?.reference.expiresAtMs
        ),
        notYetInSyncRetry: computeALOutboundNotYetInSyncRetry({
            retry: read.notYetInSyncRetry,
            msgId: read.targetMsgId,
            ended: read.sent?.ended ?? false,
            nowMs: read.nowMs,
            repairAttemptTtlMs: retention.repairAttemptTtlMs
        })
    };
}

/**
 * The own hop's `not-yet-in-sync`: that hop has the send, retained until its room view catches up, and answers for it
 * again only when it admits the kept send (its `admitted` receipt) or refuses it (the refusal's NACK, when the refusal
 * sends one), so the sender's wait on it ends. Nothing ends with it: a send still kept at its deadline is answered
 * nothing.
 */
function isOwnHopNotYetInSync(read: ALControlAdmissionRead): boolean {
    return read.source === 'trusted-server' && read.parsed.type === 'nack' &&
        read.parsed.payload.reason === 'not-yet-in-sync';
}

/** The receipt's timer when the control ended the receipt; the first-hop wait and its timer when it ended the send. */
function toEndedTimers(
    read: ALControlAdmissionRead,
    receiptEnded: boolean,
    sendEnded: boolean
): Pick<ALControlAdmissionCandidate, 'removeFirstHopWait' | 'endedTimeoutEffectIds'> {
    const endedWait = sendEnded ? read.firstHopWait : undefined;
    return {
        removeFirstHopWait: endedWait !== undefined,
        endedTimeoutEffectIds: toALOutboundEndedTimeoutEffectIds(receiptEnded ? read.pending : undefined, endedWait)
    };
}

/**
 * The delivery facts a committed control states: a relay's refusal of the whole send, or the receipt the control
 * moved -- followed by `receipt-exhausted` when the control ended the receipt unconfirmed: it left the receipt owing
 * nobody but peers that refused it, or a terminal NACK removed it. A control that changed no receipt states nothing.
 * A not-yet-in-sync NACK whose retry budget ran out states that last. Each fact carries the control's trace, the
 * subject's in production because a control is built with it.
 */
export function toALOutboundControlSettlements(
    candidate: ALControlAdmissionCandidate,
    traceId: string
): readonly ALOutboundSettlementFact[] {
    const exhausted = toALOutboundNotYetInSyncExhaustedFact(
        candidate.notYetInSyncRetry,
        candidate.read.targetMsgId,
        traceId
    );
    const receipt = toReceiptSettlements(candidate, traceId);
    return exhausted === undefined ? receipt : [...receipt, exhausted];
}

function toReceiptSettlements(
    candidate: ALControlAdmissionCandidate,
    traceId: string
): readonly ALOutboundSettlementFact[] {
    const { read, history } = candidate;
    const relayRejection = resolveALOutboundRelayRejection(read);
    if (relayRejection !== undefined) {
        return [toALOutboundRelayRejectedFact(read.targetMsgId, traceId, relayRejection)];
    }
    const snapshot = resolveAcceptedReceipt(candidate);
    if (snapshot === undefined) {
        return [];
    }
    const acknowledgement = toALOutboundAcknowledgementFact({
        receipt: snapshot,
        hops: {
            nextHopPeerIds: read.sent?.policy.ackTracking?.nextHopPeerIds ?? [],
            completedHopPeerIds: toALOutboundCompletedHopPeerIds(
                history.kind === 'acks' ? history.values : read.acknowledgements
            )
        },
        complete: isALOutboundReceiptComplete(snapshot),
        traceId
    });
    const refused = toRefusedReceiptFact(candidate, snapshot, traceId);
    return refused === undefined ? [acknowledgement] : [acknowledgement, refused];
}

/** The control ended a receipt that is not complete: the fact names the refusals that end it. */
function toRefusedReceiptFact(
    candidate: ALControlAdmissionCandidate,
    receipt: ALOutboundPendingAckSnapshot,
    traceId: string
): ALOutboundSettlementFact | undefined {
    const { read } = candidate;
    return isALOutboundEndingReceiptWrite(candidate) && !isALOutboundReceiptComplete(receipt)
        ? toALOutboundHopRefusedFact(
            receipt,
            toALOutboundEndingRefusals({ control: read.parsed, source: read.source }, receipt),
            traceId
        )
        : undefined;
}

export function controlTargetMsgId(parsed: ALParsedControlMessage): string {
    return parsed.type === 'ack' ? parsed.payload.ackedMsgId : parsed.payload.msgId;
}

/** A `set` carries the receipt the commit wrote; a `remove` the one it tore down. */
function resolveAcceptedReceipt(
    candidate: ALControlAdmissionCandidate
): ALOutboundPendingAckSnapshot | undefined {
    switch (candidate.pending.kind) {
        case 'set':
            return candidate.pending.value;
        case 'remove':
            return candidate.read.pending;
        case 'unchanged':
            return undefined;
    }
}

function appendControlHistory(read: ALControlAdmissionRead): ALControlHistory {
    switch (read.parsed.type) {
        case 'ack':
            return {
                kind: 'acks',
                values: appendBounded(
                    read.history.kind === 'acks' ? read.history.values : [],
                    { ...read.parsed.payload, carrier: read.carrier }
                )
            };
        case 'nack':
            return {
                kind: 'nacks',
                values: appendBounded(read.history.kind === 'nacks' ? read.history.values : [], read.parsed.payload)
            };
        case 'repair':
            return {
                kind: 'repairs',
                values: appendBounded(read.history.kind === 'repairs' ? read.history.values : [], read.parsed.payload)
            };
    }
}

function appendBounded<T>(current: readonly T[], next: T): readonly T[] {
    const retained = current.slice(-(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries - 1));
    return [...retained, next];
}

function computePendingAckWrite(read: ALControlAdmissionRead): ALPendingAckWrite {
    if (read.parsed.type === 'ack') {
        return computeAcknowledgedPendingAckWrite(read, read.parsed.payload);
    }
    if (read.parsed.type === 'nack' && isALOutsideAudienceNackReason(read.parsed.payload.reason) && read.pending) {
        return {
            kind: 'set',
            value: acceptALOutboundOutsideAudienceNack(read.pending, read.parsed.payload.logicalRecipientPeerId)
        };
    }
    if (read.parsed.type !== 'nack' || !isALTerminalNackReason(read.parsed.payload.reason) || !read.pending) {
        return { kind: 'unchanged' };
    }
    // The trusted server and a relay that rejects the send speak for every copy of it; a peer only for its own part.
    return read.source === 'trusted-server' || resolveALOutboundRelayRejection(read) !== undefined
        ? { kind: 'remove' }
        : computeALOutboundPeerRefusalWrite(read.pending, read.parsed.payload);
}

/**
 * The receipt row an ACK leaves. One whose fact would repeat the last one stated leaves the row as it was, so its commit
 * states nothing: it moves no peer between the receipt's classes and changes no hop list the fact carries. Under
 * `receiver` and `leader` those lists are the hop view, so an ACK that completes a hop states them as they now stand;
 * under `hop` and `subtree` they are the classes, so a hop's completion alone states nothing.
 */
function computeAcknowledgedPendingAckWrite(read: ALControlAdmissionRead, ack: ALAckPayload): ALPendingAckWrite {
    const current = read.pending;
    const accepted = acceptALOutboundPendingAckSnapshot({ current, acks: [], ack });
    if (current === undefined || accepted === undefined) {
        return { kind: 'remove' };
    }
    const next = isALOutboundImpliedNotSubscribedAck(accepted.mode, ack, toALOutboundUnsettledPeerIds(accepted))
        ? acceptALOutboundOutsideAudienceNack(accepted, ack.logicalRecipientPeerId)
        : accepted;
    const movesHopLists = isALLogicalReceiptMode(current.mode) && completesHop(read.acknowledgements, ack);
    return isSameALOutboundReceiptClasses(current, next) && !movesHopLists
        ? { kind: 'unchanged' }
        : { kind: 'set', value: next };
}

function completesHop(acknowledgements: readonly ALAckPayload[], ack: ALAckPayload): boolean {
    return isALHopCompletionAck(ack) && !toALOutboundCompletedHopPeerIds(acknowledgements).includes(ack.fromPeerId);
}

function toRepairHintEffect(
    read: ALControlAdmissionRead
): ALRepairHintEffectWrite | undefined {
    if (
        !read.sent || read.sent.reference.expiresAtMs <= read.nowMs ||
        read.parsed.type === 'ack' || (read.parsed.type === 'nack' && read.parsed.payload.reason !== 'gap')
    ) {
        return undefined;
    }
    const request = toALOutboundControlRepairHint(read.parsed);
    return {
        effectId: toALOutboundRepairHintEffectId(read.targetMsgId, request),
        payload: { kind: 'repair-hint', msgId: read.targetMsgId, request },
        retryAtMs: read.nowMs,
        expireAtTimestamp: read.sent.reference.expiresAtMs
    };
}

/**
 * A NACK whose reason may end the whole send, or the sender's wait on its own hop (`not-yet-in-sync`): the one control
 * whose admission reads the send's first-hop wait.
 */
export function mayALOutboundControlEndSend(parsed: ALPeerControlMessage): boolean {
    return parsed.type === 'nack' &&
        (isALTerminalNackReason(parsed.payload.reason) || isALOutboundRelayRejectionReason(parsed.payload.reason) ||
            parsed.payload.reason === 'not-yet-in-sync');
}
