import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import {
    type ALAckStatus,
    type ALPendingAckSnapshot
} from '../../../al-contracts/al-control.ts';
import { resolveALFrozenMulticastAudience } from '../../../al-contracts/al-frozen-multicast-audience.ts';
import type { ALMessageHandlingPlan } from '../../../al-contracts/al-policy.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { isALOwnWord, type ALReceiptControl } from '../../../al-contracts/receipt-proof/al-receipt-proof.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import { resolveExpireAtTimestampWithFallback } from '../../ALStoreRetention.ts';
import { isALRecipientConfirmationAck } from '../../delivery/is-al-recipient-confirmation-ack.ts';
import { isALCountedRecipient } from '../../delivery/resolve-al-counted-recipient-peer-ids.ts';
import type { ALInboundAdmissionMutation, ALInboundMessageReadDto } from '../al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import { toALInboundAckEffect, type ALInboundEffectIntent } from '../al-inbound-effect-intent.ts';
import { toALDeliveryCarrier } from '../al-inbound-source-validation.ts';
import { toALInboundEffectId } from '../al-inbound-work-entry.ts';
import { toALInboundControlOwnersMutation } from '../control/al-inbound-control-rows.ts';
import { toFirstOfEachALReceiptStatement } from '../control/is-al-same-receipt-statement.ts';
import {
    isALInboundCopyFromFirstAdmissionPeer,
    toALInboundOpenedHopsRow,
    toALInboundWidenedHopsRow
} from '../control/to-al-inbound-widened-hops-row.ts';
import { toALInboundFirstAdmission } from '../lane/al-inbound-live-id-marker.ts';
import { isALPendingAckComplete, isALPendingAckUpwardRecipient } from '../transition-al-pending-ack.ts';
import {
    isALInboundHeldMessage,
    toALInboundCopyCarrierMutations
} from './al-inbound-buffered-copy-carriers.ts';
import { isALInboundNotSubscribedPlan } from './al-inbound-not-subscribed-plan.ts';

export interface ALInboundDuplicateChanges {
    readonly mutations: readonly ALInboundAdmissionMutation[];
    readonly effects: readonly ALInboundEffectIntent[];
}

export interface ComputeALInboundDuplicateChangesInput {
    readonly selfPeerId: string;
    /** Whether the parent the relay row records is still a member of the room and reachable. */
    readonly recordedParentPresent: boolean;
}

interface ALInboundRepeatedAck {
    readonly toPeerId: string;
    readonly status: ALAckStatus;
}

const NO_DUPLICATE_CHANGES: ALInboundDuplicateChanges = { mutations: [], effects: [] };

/**
 * A copy of a message this peer already admitted. A `hop` or `subtree` receipt waits for no hop a newer layout adds, so
 * such a hop is passed the message beside whatever answers the copy, and no row awaits it (D1439).
 */
export function computeALInboundDuplicateChanges(
    read: ALInboundMessageReadDto,
    input: ComputeALInboundDuplicateChangesInput
): ALInboundDuplicateChanges {
    const answer = computeCopyAnswer(read, input);
    const { ack, dropReasonCode } = read.plan;
    const retainUntilMs = read.observations.storedMessage?.retainUntilMs;
    const addedPeerIds = read.retriedCopyNextHopPeerIds.filter((peerId) => peerId !== read.fromPeerId);
    const passesOn = dropReasonCode === 'duplicate' && ack.algo !== 'none' && !isALLogicalReceiptMode(ack.algo) &&
        addedPeerIds.length > 0 && isALInboundCopyFromFirstAdmissionPeer(read);
    if (!passesOn || retainUntilMs === undefined) {
        return answer;
    }
    // A bundle holds one retried forward of a copy, so the hops a waiting row still owes are named with the added ones.
    // The forward leaves out those the message already went to over the held layout: the parent's next repeat resends.
    const owedPeerIds = answer.effects.flatMap(toRetriedForwardPeerIds);
    return {
        mutations: answer.mutations,
        effects: [
            ...answer.effects.filter((effect) => toRetriedForwardPeerIds(effect).length === 0),
            toRetriedForward(read, [...new Set([...owedPeerIds, ...addedPeerIds])], retainUntilMs)
        ]
    };
}

function toRetriedForwardPeerIds({ payload }: ALInboundEffectIntent): readonly string[] {
    return payload.kind === 'forward-message' ? payload.retryPeerIds ?? [] : [];
}

/**
 * The next hops of `prePlan` that a parent's repeat of a message goes to. Under a `hop` or `subtree` receipt that is none
 * but those a newer layout added since the message went over the held one to `heldRouteServedPeerIds`: the parent repeats
 * such a message for this peer's own ACK alone.
 */
export function resolveALInboundRetriedCopyNextHopPeerIds(
    prePlan: Pick<ALMessageHandlingPlan, 'ack' | 'forwarding'>,
    heldRouteServedPeerIds: readonly string[] | undefined
): readonly string[] {
    const { ack, forwarding } = prePlan;
    if (ack.algo === 'none' || isALLogicalReceiptMode(ack.algo)) {
        return forwarding.nextHopPeerIds;
    }
    return heldRouteServedPeerIds === undefined
        ? []
        : forwarding.nextHopPeerIds.filter((peerId) => !heldRouteServedPeerIds.includes(peerId));
}

/**
 * A copy of a message this peer already admitted. It is never delivered again. A retried copy addressed to
 * this peer (D25): a peer with no relay row sends its own ACK again. A relay answers its parent in full:
 * every child control it already forwarded again, since any of them may be the one the origin lost, then its terminal
 * ACK when its subtree completed, or the copy onward to the child hops it still waits on. Under a `receiver` or
 * `leader` receipt, a parent's resend, a new parent's included, first widens the row, or opens one, to the hops a newer
 * layout names for it (D1126, D1161). A sibling sender gets the terminal ACK of this peer without waiting for its
 * subtree, so its own row completes whatever the visited exclusion missed (R-S2c-ii-8c). The origin, or any sender once
 * the recorded parent left, becomes the parent of the row, and is answered in full (R-S2c-ii-12); a former parent still
 * present then gets the sibling answer (R-S2c-ii-14). A copy on the other carrier than the first admission -- the
 * envelope a sender re-admitted there after a hand-over (D56) -- gets the own ACK of this peer again over the carrier it came
 * in on, whatever its next hops and whether or not it holds a relay row: the first ACK went out on the
 * carrier the sender left (R-S3b-1), and a relay's forwarded ACKs stay on that first carrier (R-S3b-21). A peer
 * that answered `not-subscribed` ends its hop with an ACK that confirms nobody, and answers with that NACK again.
 * No own ACK goes out again while the track holds the copy's sequence buffered behind a gap, nor after the gap closed
 * while the slot that held it is still stored, until the release's completion deletes it, on either carrier: before the
 * release it may deliver nothing, and an early answer would complete its statement upstream, which then refuses every
 * renewal of the gap. The copy adds its carrier to the slot instead, and the release sends `delivered` on each carrier
 * recorded before it commits; a copy after the release's commit waits for a retry after the completion.
 */
function computeCopyAnswer(
    read: ALInboundMessageReadDto,
    input: ComputeALInboundDuplicateChangesInput
): ALInboundDuplicateChanges {
    const { plan, pendingAck } = read;
    const toPeerId = plan.ack.toPeerId;
    if (plan.dropReasonCode === 'duplicate' && plan.ack.algo === 'none') {
        return computeUnreceiptedParentCopyChanges(read, input.selfPeerId);
    }
    if (plan.dropReasonCode !== 'duplicate' || plan.ack.algo === 'none' || toPeerId === undefined) {
        return NO_DUPLICATE_CHANGES;
    }
    // A receipt is given only for a message this peer took in (D1390).
    if (toALInboundFirstAdmission(read.observations) === undefined) {
        return NO_DUPLICATE_CHANGES;
    }
    if (isALInboundHeldMessage(read) && (!isAddressedToSelf(read.msg, input.selfPeerId) || pendingAck === undefined)) {
        return computeHeldCopyChanges(read, toPeerId, input.selfPeerId);
    }
    if (!isAddressedToSelf(read.msg, input.selfPeerId)) {
        return isCrossCarrierCopy(read)
            ? { mutations: [], effects: [toOwnRepeatedAck(read, toPeerId, input.selfPeerId)] }
            : NO_DUPLICATE_CHANGES;
    }
    if (pendingAck === undefined) {
        return computeRowlessCopyChanges(read, toPeerId, input.selfPeerId);
    }
    if (read.fromPeerId === pendingAck.toPeerId) {
        return computeParentCopyChanges(read, pendingAck, input.selfPeerId);
    }
    if (!isReparentingSender(read, pendingAck, input.recordedParentPresent)) {
        return computeOtherSenderChanges(read, pendingAck, { toPeerId, selfPeerId: input.selfPeerId });
    }
    return computeReparentingCopyChanges(read, pendingAck, input);
}

/**
 * A copy of a message that asked for no receipt, which keeps no relay row, so nothing tells a repair from another copy
 * (6c). On a lane that forwards a retried copy, a copy from the peer the message first arrived from, naming this peer a
 * next hop, is passed down again as a retried forward to the next hops it would go to were it new, so the origin's
 * repair reaches a child that lost the first forward; a child that holds the message reads it a duplicate and answers nothing. A parent that replays its
 * copies is passed down each time: the exposure the receipted parent-retry path already accepts. A copy from any other
 * neighbour goes nowhere.
 */
function computeUnreceiptedParentCopyChanges(
    read: ALInboundMessageReadDto,
    selfPeerId: string
): ALInboundDuplicateChanges {
    const nextHopPeerIds = read.retriedCopyNextHopPeerIds.filter((peerId) => peerId !== read.fromPeerId);
    const retainUntilMs = read.observations.storedMessage?.retainUntilMs;
    return isALInboundCopyFromFirstAdmissionPeer(read) &&
            read.msg.forwarding?.nextHopPeerIds?.includes(selfPeerId) === true &&
            nextHopPeerIds.length > 0 && retainUntilMs !== undefined
        ? { mutations: [], effects: [toRetriedForward(read, nextHopPeerIds, retainUntilMs)] }
        : NO_DUPLICATE_CHANGES;
}

/**
 * A copy to a peer with no relay row: its own ACK again, since the sender may have lost it. A parent's resend can also
 * open a row (D1126), which forwards the copy to the hops it names and answers the parent from that row; a recipient the
 * receipt counts that delivered the message then confirms itself with `accepted`, which leaves the hop its parent waits
 * on open (D1161).
 */
function computeRowlessCopyChanges(
    read: ALInboundMessageReadDto,
    toPeerId: string,
    selfPeerId: string
): ALInboundDuplicateChanges {
    const ownAck = toOwnRepeatedAck(read, toPeerId, selfPeerId);
    const opened = toALInboundOpenedHopsRow(read, toOwnAckStatus(read, selfPeerId), selfPeerId);
    if (opened === undefined) {
        return { mutations: [], effects: [ownAck] };
    }
    const changes = toLatePlacedHopsChanges(read, opened, selfPeerId);
    return isAcceptingRecipient(read, opened, selfPeerId)
        ? changes
        : { mutations: changes.mutations, effects: [ownAck, ...changes.effects] };
}

/** The recorded parent's copy: answered in full from the row, once widened to the hops its resend names (D1126). */
function computeParentCopyChanges(
    read: ALInboundMessageReadDto,
    pendingAck: ALPendingAckSnapshot,
    selfPeerId: string
): ALInboundDuplicateChanges {
    const widened = toALInboundWidenedHopsRow(read, pendingAck);
    return widened === undefined
        ? { mutations: [], effects: toParentAnswer(read, pendingAck, selfPeerId) }
        : toLatePlacedHopsChanges(read, widened, selfPeerId);
}

/**
 * The copy of a new parent: the row records its sender, widened to the hops its resend names (D1161), and answers it
 * from that row; a former parent still present is released.
 */
function computeReparentingCopyChanges(
    read: ALInboundMessageReadDto,
    pendingAck: ALPendingAckSnapshot,
    input: ComputeALInboundDuplicateChangesInput
): ALInboundDuplicateChanges {
    const reparented = { ...pendingAck, toPeerId: read.fromPeerId };
    const widened = toALInboundWidenedHopsRow(read, pendingAck);
    const answered = widened === undefined
        ? {
            mutations: [toControlPendingMutation(read, reparented)],
            effects: toParentAnswer(read, reparented, input.selfPeerId)
        }
        : toLatePlacedHopsChanges(read, widened, input.selfPeerId);
    const released = input.recordedParentPresent
        ? computeOtherSenderChanges(read, pendingAck, { toPeerId: pendingAck.toPeerId, selfPeerId: input.selfPeerId })
        : NO_DUPLICATE_CHANGES;
    return {
        mutations: [...answered.mutations, ...released.mutations],
        effects: [...answered.effects, ...released.effects]
    };
}

/** The widened or opened row, the owner index that lets its new hops answer it, and the parent's answer from it. */
function toLatePlacedHopsChanges(
    read: ALInboundMessageReadDto,
    pendingAck: ALPendingAckSnapshot,
    selfPeerId: string
): ALInboundDuplicateChanges {
    return {
        mutations: [
            toControlPendingMutation(read, pendingAck),
            toALInboundControlOwnersMutation(read, pendingAck.expectedFromPeerIds, pendingAck.expireAtTimestamp)
        ],
        effects: toParentAnswer(read, pendingAck, selfPeerId)
    };
}

/**
 * The effects of a copy cut to the commit bundle's `limit` (S8ii-R5): this peer's own effects always stay, and the
 * stored child controls it re-forwards fill what remains, a recipient's own word before the other statements, each in
 * history order. A copy that fits keeps every effect in its order; a cut keeps the survivors in their order.
 */
export function resolveALInboundBoundedRetriedEffects(
    effects: readonly ALInboundEffectIntent[],
    limit: number
): readonly ALInboundEffectIntent[] {
    const reforwards = effects.filter(isStoredReforward);
    const budget = limit - (effects.length - reforwards.length);
    if (reforwards.length <= budget) {
        return effects;
    }
    const kept = new Set(
        [...reforwards.filter(isOwnWordReforward), ...reforwards.filter((effect) => !isOwnWordReforward(effect))]
            .slice(0, Math.max(budget, 0))
    );
    return effects.filter((effect) => !isStoredReforward(effect) || kept.has(effect));
}

function isStoredReforward(effect: ALInboundEffectIntent): boolean {
    return effect.payload.kind === 'forward-control';
}

/**
 * A re-forwarded control its recipient sent on its own channel: the one kind this relay heard from the recipient
 * itself.
 */
function isOwnWordReforward(effect: ALInboundEffectIntent): boolean {
    return effect.payload.kind === 'forward-control' && isALOwnWord(effect.payload.control.payload);
}

/** A retried hop copy names this peer as its one next hop (D25). */
function isAddressedToSelf(msg: ALMessage, selfPeerId: string): boolean {
    const nextHopPeerIds = msg.forwarding?.nextHopPeerIds ?? [];
    return nextHopPeerIds.length === 1 && nextHopPeerIds[0] === selfPeerId;
}

/**
 * The message-owner row keeps the first admission's source, so a copy on the other carrier is told apart
 * from a retried copy on the same one. An owner row that already expired answers nothing, as before.
 */
function isCrossCarrierCopy(read: ALInboundMessageReadDto): boolean {
    const owner = read.observations.messageOwner;
    return owner !== undefined &&
        toALDeliveryCarrier(owner.source) !== toALDeliveryCarrier(read.source);
}

function toOwnRepeatedAck(
    read: ALInboundMessageReadDto,
    toPeerId: string,
    selfPeerId: string
): ALInboundEffectIntent {
    return toRepeatedAck(read, { toPeerId, status: toOwnAckStatus(read, selfPeerId) });
}

/**
 * The answer to a sender that is not the row's parent: a sibling, or a former parent still present, which waits on this
 * peer as its child (R-S2c-ii-14). It is this peer's terminal ACK, so that sender's own row completes. While this peer
 * would deliver the message but still holds it, the slot records that sender instead and the release answers it (D1372).
 */
function computeOtherSenderChanges(
    read: ALInboundMessageReadDto,
    pendingAck: ALPendingAckSnapshot,
    peers: Readonly<{ toPeerId: string; selfPeerId: string; }>
): ALInboundDuplicateChanges {
    const { toPeerId, selfPeerId } = peers;
    return pendingAck.localReady
        ? { mutations: [], effects: [toRepeatedAck(read, { toPeerId, status: pendingAck.status })] }
        : computeHeldCopyChanges(read, toPeerId, selfPeerId);
}

/** The slot records the sender for the release to answer; a peer that will not deliver the message answers at once. */
function computeHeldCopyChanges(
    read: ALInboundMessageReadDto,
    toPeerId: string,
    selfPeerId: string
): ALInboundDuplicateChanges {
    const status = toOwnAckStatus(read, selfPeerId);
    return status === 'delivered'
        ? { mutations: toALInboundCopyCarrierMutations(read, toPeerId), effects: [] }
        : { mutations: [], effects: [toRepeatedAck(read, { toPeerId, status })] };
}

/**
 * The origin is nobody's child, so its copy never comes from a sibling. Once the recorded parent left, the
 * sender is the parent of the new tree, unless it is a child hop of this peer, which would close a cycle.
 */
function isReparentingSender(
    read: ALInboundMessageReadDto,
    pendingAck: ALPendingAckSnapshot,
    recordedParentPresent: boolean
): boolean {
    if (read.fromPeerId === read.msg.id.senderId) {
        return true;
    }
    return !recordedParentPresent && !pendingAck.expectedFromPeerIds.includes(read.fromPeerId);
}

/**
 * Every child control the row forwarded upward again, then its terminal ACK once complete. While it still waits, a
 * recipient that delivered confirms itself again, since its `accepted` ACK may be the one the origin lost.
 */
function toParentAnswer(
    read: ALInboundMessageReadDto,
    pendingAck: ALPendingAckSnapshot,
    selfPeerId: string
): readonly ALInboundEffectIntent[] {
    const forwarded = toStoredUpwardControls(read, pendingAck)
        .map((control) => toRepeatedForward(read, pendingAck.toPeerId, control));
    if (isALPendingAckComplete(pendingAck)) {
        return [...forwarded, toRepeatedAck(read, { toPeerId: pendingAck.toPeerId, status: pendingAck.status })];
    }
    const owedPeerIds = toALPendingAckOwedPeerIds(pendingAck);
    const retainUntilMs = read.observations.storedMessage?.retainUntilMs;
    return [
        ...forwarded,
        ...(isAcceptingRecipient(read, pendingAck, selfPeerId)
            ? [toRepeatedAck(read, { toPeerId: pendingAck.toPeerId, status: 'accepted' })]
            : []),
        ...(owedPeerIds.length === 0 || retainUntilMs === undefined
            ? []
            : [toRetriedForward(read, owedPeerIds, retainUntilMs)])
    ];
}

/**
 * The stored child controls the row forwarded, each as its child sent it: each distinct statement of the confirming
 * ACKs that name an upward recipient, then per recipient recorded outside each distinct statement of the NACKs and
 * hop-ends that named it (S8ii-R1).
 */
function toStoredUpwardControls(
    read: ALInboundMessageReadDto,
    pendingAck: ALPendingAckSnapshot
): readonly ALReceiptControl[] {
    const confirmations = read.acks
        .filter((ack) =>
            isALRecipientConfirmationAck(ack) && isALPendingAckUpwardRecipient(pendingAck, ack.logicalRecipientPeerId)
        )
        .map((ack): ALReceiptControl => ({ type: 'ack', payload: ack }));
    const outside = pendingAck.outsideAudiencePeerIds.flatMap((peerId) => toStoredOutsideControls(read, peerId));
    return [...toFirstOfEachALReceiptStatement(confirmations), ...outside];
}

/**
 * Each distinct statement that recorded a recipient outside, a NACK before a hop-end of the same statement; none once
 * all expired.
 */
function toStoredOutsideControls(read: ALInboundMessageReadDto, peerId: string): readonly ALReceiptControl[] {
    const nacks = read.nacks
        .filter((stored) => stored.logicalRecipientPeerId === peerId)
        .map((nack): ALReceiptControl => ({ type: 'nack', payload: nack }));
    const hopEnds = read.acks
        .filter((stored) =>
            stored.logicalRecipientPeerId === peerId && stored.status === 'subtree-complete-not-subscribed'
        )
        .map((hopEnd): ALReceiptControl => ({ type: 'ack', payload: hopEnd }));
    return toFirstOfEachALReceiptStatement([...nacks, ...hopEnds]);
}

/**
 * Whether this peer confirmed itself with `accepted` beside the row when it first admitted the message: it is a
 * logical recipient, one the frozen audience names or the unicast addresses, never a relay passing a copy on, nor
 * one whose row ends with a not-subscribed completion.
 */
function isAcceptingRecipient(
    read: ALInboundMessageReadDto,
    pendingAck: ALPendingAckSnapshot,
    selfPeerId: string
): boolean {
    return pendingAck.localReady && pendingAck.status === 'subtree-complete' &&
        isALCountedRecipient(read.msg, read.plan.ack.algo, selfPeerId);
}

/** Child hops a repeated parent copy can still forward to using the original canonical envelope. */
export function toALPendingAckOwedPeerIds(pendingAck: ALPendingAckSnapshot): readonly string[] {
    return pendingAck.expectedFromPeerIds.filter((peerId) => !pendingAck.ackedFromPeerIds.includes(peerId));
}

/**
 * A row of a message with no deadline is kept no longer than its envelope: the volatile lane's sweep refuses to run over
 * a row that owes a hop and has none.
 */
function toControlPendingMutation(
    read: ALInboundMessageReadDto,
    pendingAck: ALPendingAckSnapshot
): ALInboundAdmissionMutation {
    return {
        kind: 'set-control-pending',
        msgId: read.msg.id.msgId,
        senderId: read.msg.id.senderId,
        value: { kind: 'pending', value: pendingAck },
        expireAtTimestamp: resolveExpireAtTimestampWithFallback(
            pendingAck.expireAtTimestamp ?? read.observations.storedMessage?.retainUntilMs,
            read.retention.controlPendingTtlMs,
            read.nowMs
        )
    };
}

/**
 * A peer outside the frozen audience, or not subscribed, delivered nothing: its ACK only ends its own empty subtree.
 * A frozen recipient or the unicast addressee whose message this receiver did not hand its application never confirms
 * itself on a later copy either, whatever the carrier it arrives on plans: the copy is a duplicate, so it is not
 * delivered now.
 */
function toOwnAckStatus(read: ALInboundMessageReadDto, selfPeerId: string): ALAckStatus {
    if (isALInboundNotSubscribedPlan(read.plan)) {
        return 'subtree-complete-not-subscribed';
    }
    const { targets } = read.msg;
    const frozen = resolveALFrozenMulticastAudience(targets);
    if (isWithheldHopCopy(read) || (frozen !== undefined && !frozen.recipientPeerIds.includes(selfPeerId))) {
        return 'subtree-complete';
    }
    const addressed = frozen !== undefined || (targets?.mode === 'unicast' && targets.toPeerId === selfPeerId);
    return addressed && toALInboundFirstAdmission(read.observations)?.deliveredLocally === false
        ? 'subtree-complete-not-subscribed'
        : 'delivered';
}

/**
 * This peer holds the message and may no longer deliver it, which a `hop` or `subtree` plan does not say: the track only
 * witnesses the copy. Under a receipt that counts recipients the plan itself says `not-subscribed`.
 */
function isWithheldHopCopy(read: ALInboundMessageReadDto): boolean {
    return !isALLogicalReceiptMode(read.plan.ack.algo) && isALInboundHeldMessage(read) &&
        read.orderingAcceptance.observation.status === 'witnessed';
}

function toRepeatedForward(
    read: ALInboundMessageReadDto,
    toPeerId: string,
    control: ALReceiptControl
): ALInboundEffectIntent {
    const effectId = toALInboundEffectId([
        'forward-control',
        read.msg.id.msgId,
        toPeerId,
        control.type,
        control.payload.logicalRecipientPeerId
    ]);
    return {
        effectId: toRetriedEffectId(effectId, read.nowMs),
        expireAtTimestamp: resolveALMessageExpireAtMs(read.msg, read.plan.effective),
        carrier: toALDeliveryCarrier(read.source),
        payload: { kind: 'forward-control', toPeerId, control }
    };
}

function toRepeatedAck(read: ALInboundMessageReadDto, repeated: ALInboundRepeatedAck): ALInboundEffectIntent {
    const ack = toALInboundAckEffect({
        ...repeated,
        ackedMsgId: read.msg.id.msgId,
        originPeerId: read.msg.id.senderId,
        expireAtTimestamp: resolveALMessageExpireAtMs(read.msg, read.plan.effective),
        carrier: toALDeliveryCarrier(read.source)
    });
    return { ...ack, effectId: toRetriedEffectId(ack.effectId, read.nowMs) };
}

/** A retried forward reads the stored envelope, which the lane's sweep may have released while the owner row lives. */
function toRetriedForward(
    read: ALInboundMessageReadDto,
    owedPeerIds: readonly string[],
    envelopeRetainUntilMs: number
): ALInboundEffectIntent {
    const { msg } = read;
    return {
        effectId: toRetriedEffectId(
            ['forward', msg.id.senderId, msg.id.msgId, read.fromPeerId].map(encodeURIComponent).join(':'),
            read.nowMs
        ),
        // It reads the first copy's envelope, so it ends no later than that, whatever deadline this copy names.
        expireAtTimestamp: Math.min(
            resolveALMessageExpireAtMs(msg, read.plan.effective) ?? envelopeRetainUntilMs,
            envelopeRetainUntilMs
        ),
        carrier: toALDeliveryCarrier(read.source),
        payload: {
            kind: 'forward-message',
            message: toALInboundMessageReference(msg),
            fromPeerId: read.fromPeerId,
            retryPeerIds: owedPeerIds
        }
    };
}

/** Each retried copy is its own arrival, so its work never collides with the rows the first copy wrote. */
function toRetriedEffectId(effectId: string, nowMs: number): string {
    return `${effectId}:retried:${nowMs}`;
}
