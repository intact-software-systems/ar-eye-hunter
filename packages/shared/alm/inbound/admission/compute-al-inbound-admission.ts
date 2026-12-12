import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALAckStatus } from '../../../al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALMessageHandlingPlan } from '../../../al-contracts/al-policy.ts';
import { isALOrderingSnapshotLive } from '../../../al-contracts/al-runtime.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import { resolveExpireAtTimestampWithFallback } from '../../ALStoreRetention.ts';
import {
    acceptALSupersedenceObservation,
    type ALSupersedenceAcceptance
} from '../../compute-al-supersedence-observation.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundAdmissionRead,
    ALInboundBufferedReleaseReadDto,
    ALInboundCommitBundle,
    ALInboundDurableEffect,
    ALInboundMessageReadDto
} from '../al-inbound-admission-store.ts';
import {
    toALInboundAckEffect,
    toALInboundBufferedReleaseEffects,
    toALInboundForwardingEffects,
    toALInboundLocalDeliveryEffects,
    toALInboundNegativeControlEffects,
    type ALInboundAckEffectInput,
    type ALInboundControlEffectInput,
    type ALInboundEffectIntent
} from '../al-inbound-effect-intent.ts';
import { toALInboundMessageWithDeadline } from '../al-inbound-message-deadline.ts';
import {
    computeALInboundBufferedReleaseSupersedenceAcceptance,
    computeALInboundOrderingAcceptance
} from '../al-inbound-planner-snapshot.ts';
import { toALDeliveryCarrier } from '../al-inbound-source-validation.ts';
import {
    computeALInboundUnvouchedRanges,
    isALInboundGapNackIntent,
    toALInboundGapRenewalEffects,
    toALInboundGapReport
} from '../gap-renewal/compute-al-inbound-gap-renewal.ts';
import {
    prepareALInboundCommitBundle,
    type ALInboundEffectFacts
} from '../prepare-al-inbound-commit-bundle.ts';
import {
    markALPendingAckLocalReadySnapshot,
    resolveALUpwardAudiencePeerIds,
    trackALPendingAckSnapshot,
    type ALPendingAckTransition
} from '../transition-al-pending-ack.ts';
import { toALInboundCopyCarrierReleaseAcks } from './al-inbound-buffered-copy-carriers.ts';
import {
    computeALInboundReleasedOwnerExpiryMs,
    toALInboundAdmittedMessageMutations,
    toALInboundDeliveryMutations,
    toALInboundSupersedenceMutations
} from './al-inbound-delivery-mutations.ts';
import {
    isALInboundDeliveringPlan,
    isALInboundNotSubscribedPlan,
    toALInboundHopCompletionStatus
} from './al-inbound-not-subscribed-plan.ts';
import {
    computeALInboundDuplicateChanges,
    resolveALInboundBoundedRetriedEffects
} from './compute-al-inbound-duplicate-changes.ts';

interface ALInboundAdmissionChanges {
    readonly read: ALInboundMessageReadDto | ALInboundBufferedReleaseReadDto;
    readonly mutations: readonly ALInboundAdmissionMutation[];
    readonly effects: readonly ALInboundEffectIntent[];
}

export interface ComputeALInboundAdmissionInput {
    readonly read: ALInboundAdmissionRead;
    readonly plan: ALMessageHandlingPlan;
    readonly canForward: boolean;
    /** Whether the parent a relay row of this message records is still a member of the room and reachable. */
    readonly recordedParentPresent: boolean;
    /** The DTO's `retriedCopyNextHopPeerIds`, which only a lane that forwards a retried copy names. */
    readonly retriedCopyNextHopPeerIds: readonly string[];
    readonly facts: ALInboundEffectFacts;
    /** The factor the admitting lane stretches every gap renewal interval by. */
    readonly gapRenewalStretch: number;
}

export interface ComputeALInboundBufferedReleaseInput {
    readonly read: ALInboundBufferedReleaseReadDto;
    readonly plan: ALMessageHandlingPlan;
    readonly facts: ALInboundEffectFacts;
}

export interface ALInboundBufferedRelease extends ALInboundCommitBundle {
    readonly localDelivery:
        | Extract<ALInboundDurableEffect, { readonly kind: 'dispatch-local'; }>
        | undefined;
}

function computeALInboundMessageRead(
    input: Pick<ComputeALInboundAdmissionInput, 'read' | 'plan' | 'retriedCopyNextHopPeerIds'>
): ALInboundMessageReadDto {
    const { read, plan, retriedCopyNextHopPeerIds } = input;
    const expiresAtMs = resolveALMessageExpireAtMs(read.msg, plan.effective);
    const supersedence = plan.supersedence.enabled && plan.supersedence.key
        ? {
            key: plan.supersedence.key,
            msgId: read.msg.id.msgId,
            replacesMsgId: plan.supersedence.replacesMsgId,
            seq: read.msg.ordering?.seq,
            ts: read.msg.audit?.createdTs ?? read.msg.id.ts
        }
        : undefined;
    return {
        kind: 'incoming',
        orderingTrackTtlMs: read.orderingTrackTtlMs,
        orderingObserver: read.orderingObserver,
        namespace: read.namespace,
        msg: expiresAtMs === undefined ? read.msg : toALInboundMessageWithDeadline(read.msg, expiresAtMs),
        fromPeerId: read.fromPeerId,
        source: read.source,
        nowMs: read.nowMs,
        observations: read.observations,
        pendingAck: read.pendingAck,
        acks: read.acks,
        nacks: read.nacks,
        controlOwners: read.controlOwners,
        plan,
        retriedCopyNextHopPeerIds,
        retention: read.retention,
        durability: read.durability,
        supersedence: read.supersedence,
        orderingSnapshot: isALOrderingSnapshotLive(read.orderingSnapshot, read.orderingTrackTtlMs, read.nowMs)
            ? read.orderingSnapshot
            : undefined,
        orderingAcceptance: computeALInboundOrderingAcceptance(read, true),
        bufferedSnapshots: read.bufferedSnapshots,
        supersedenceAcceptance: supersedence
            ? acceptALSupersedenceObservation({
                supersedence,
                latest: read.supersedence.latest,
                replacement: read.supersedence.replacement,
                nowMs: read.nowMs,
                trackTtlMs: read.supersedenceTrackTtlMs
            })
            : undefined
    };
}

interface InboundAcknowledgementChanges {
    readonly mutations: readonly ALInboundAdmissionMutation[];
    readonly immediateEffects: readonly ALInboundEffectIntent[];
    readonly completedEffects: readonly ALInboundEffectIntent[];
}

/** This peer's own ACK of the admitted message, before its status is chosen. */
type InboundOwnAck = Omit<ALInboundAckEffectInput, 'status'>;

/** The clock reading and retention a pending-row write expires against. */
type InboundPendingAckRetention = Pick<ALInboundMessageReadDto, 'nowMs' | 'retention'>;

const NO_INBOUND_ACKNOWLEDGEMENTS: InboundAcknowledgementChanges = {
    mutations: [],
    immediateEffects: [],
    completedEffects: []
};

export function computeALInboundAdmission(
    input: ComputeALInboundAdmissionInput
): ALInboundCommitBundle {
    const finalRead = computeALInboundMessageRead(input);
    const changes = computeALInboundAdmissionChanges(finalRead, input);
    return prepareALInboundCommitBundle({ ...changes, facts: input.facts });
}

function computeALInboundAdmissionChanges(
    read: ALInboundMessageReadDto,
    input: ComputeALInboundAdmissionInput
): ALInboundAdmissionChanges {
    const controls = toALInboundControlEffectInput(read);
    const reportedRanges = computeALInboundUnvouchedRanges(read);
    if (read.plan.dropReason) {
        return computeALInboundDroppedChanges(read, input, toALInboundNegativeControlEffects(controls, reportedRanges));
    }

    const shouldForward = input.canForward && read.plan.forwarding.enabled;
    const acknowledgements = computeIncomingAcknowledgements(read, shouldForward);
    const delivery = read.plan.localDelivery.deferred || isALInboundNotSubscribedPlan(read.plan)
        ? toALInboundNegativeControlEffects(controls, reportedRanges)
        : toALInboundLocalDeliveryEffects(controls);
    const renewals = toALInboundGapRenewalEffects({
        read,
        gapNack: delivery.find(isALInboundGapNackIntent),
        selfPeerId: input.facts.selfPeerId,
        reportedRanges,
        stretch: input.gapRenewalStretch
    });
    return {
        read,
        mutations: [
            ...toALInboundAdmittedMessageMutations(read),
            ...toALInboundDeliveryMutations(read, toALInboundGapReport(renewals, read.nowMs)),
            ...acknowledgements.mutations
        ],
        effects: [
            ...delivery,
            ...acknowledgements.immediateEffects,
            ...toALInboundForwardingEffects(controls, shouldForward, reportedRanges),
            ...acknowledgements.completedEffects,
            ...toALInboundBufferedReleaseEffects(read),
            ...renewals
        ]
    };
}

function toALInboundControlEffectInput(read: ALInboundMessageReadDto): ALInboundControlEffectInput {
    return { msg: read.msg, plan: read.plan, carrier: toALDeliveryCarrier(read.source), fromPeerId: read.fromPeerId };
}

/** A copy the plan drops: its negative controls and whatever its duplicate copy still owes, bounded as one retry. */
function computeALInboundDroppedChanges(
    read: ALInboundMessageReadDto,
    input: ComputeALInboundAdmissionInput,
    negativeControls: readonly ALInboundEffectIntent[]
): ALInboundAdmissionChanges {
    const duplicate = computeALInboundDuplicateChanges(read, {
        selfPeerId: input.facts.selfPeerId,
        recordedParentPresent: input.recordedParentPresent
    });
    return {
        read,
        mutations: duplicate.mutations,
        effects: resolveALInboundBoundedRetriedEffects(
            [...negativeControls, ...duplicate.effects],
            AL_MESSAGE_RESOURCE_LIMITS.collectionEntries
        )
    };
}

export function computeALInboundBufferedRelease(
    input: ComputeALInboundBufferedReleaseInput
): ALInboundBufferedRelease {
    const { read, plan, facts } = input;
    const supersedenceAcceptance = computeALInboundBufferedReleaseSupersedenceAcceptance(read);
    const superseded = supersedenceAcceptance?.observation.status === 'superseded';
    const deliverable = !plan.dropReason && plan.localDelivery.enabled && !superseded;
    const acknowledgements = deliverable
        ? computeBufferedAcknowledgements(read, read.snapshot.plan, supersedenceAcceptance)
        : { mutations: [], immediateEffects: [], completedEffects: [] };
    const intent = deliverable
        ? toALInboundLocalDeliveryEffects({
            msg: read.snapshot.msg,
            plan,
            carrier: read.snapshot.carrier
        })[0]
            ?.payload
        : undefined;
    const localDelivery = intent?.kind === 'dispatch-local' ? intent : undefined;
    const bundle = prepareALInboundCommitBundle({
        read,
        facts,
        mutations: [
            {
                kind: 'set-msg-owner',
                value: {
                    msgId: read.snapshot.msg.id.msgId,
                    senderId: read.snapshot.msg.id.senderId,
                    source: read.source,
                    supersedenceKey: read.snapshot.plan.supersedence.key ?? null,
                    deliveredLocally: deliverable
                },
                expireAtTimestamp: computeALInboundReleasedOwnerExpiryMs(read, read.snapshot.msg, plan.effective)
            },
            ...(deliverable
                ? toALInboundSupersedenceMutations(supersedenceAcceptance, {
                    senderId: read.snapshot.msg.id.senderId,
                    supersedenceKey: read.snapshot.plan.supersedence.key
                })
                : []),
            ...acknowledgements.mutations
        ],
        effects: [
            ...acknowledgements.immediateEffects,
            ...acknowledgements.completedEffects,
            ...(deliverable ? toALInboundCopyCarrierReleaseAcks(read.snapshot) : [])
        ]
    });
    return { ...bundle, localDelivery };
}

function computeIncomingAcknowledgements(
    read: ALInboundMessageReadDto,
    shouldForward: boolean
): InboundAcknowledgementChanges {
    const plan = read.plan;
    const ack = plan.ack.enabled ? toInboundOwnAck(read.msg, plan, read.source) : undefined;
    if (ack === undefined) {
        return NO_INBOUND_ACKNOWLEDGEMENTS;
    }
    if (!plan.ack.deferred || !shouldForward) {
        return {
            mutations: [],
            completedEffects: [],
            immediateEffects: [toALInboundAckEffect({ ...ack, status: toImmediateAckStatus(plan, shouldForward) })]
        };
    }
    return {
        ...computeRelayAcknowledgements(read, ack),
        immediateEffects: isALLogicalReceiptMode(plan.ack.algo) && plan.localDelivery.enabled
            ? [toALInboundAckEffect({ ...ack, status: 'accepted' })]
            : []
    };
}

/**
 * A relay's row waits on its next hops and ends its hop with its terminal ACK once they completed. A logical
 * recipient that delivered confirms itself at once with `accepted` beside that row: its confirmation never
 * waits on the subtree below it, and `accepted` completes no hop, so its parent still waits on its terminal ACK.
 * The row of a recipient that answered `not-subscribed` ends its hop with a terminal ACK that confirms nothing.
 */
function computeRelayAcknowledgements(
    read: ALInboundMessageReadDto,
    ack: InboundOwnAck
): Omit<InboundAcknowledgementChanges, 'immediateEffects'> {
    const plan = read.plan;
    const transition = trackALPendingAckSnapshot({
        msgId: ack.ackedMsgId,
        current: read.pendingAck,
        toPeerId: ack.toPeerId,
        expectedFromPeerIds: plan.forwarding.nextHopPeerIds,
        status: toALInboundHopCompletionStatus(plan),
        localReady: !plan.localDelivery.deferred,
        expireAtTimestamp: ack.expireAtTimestamp,
        carrier: ack.carrier,
        upwardAudiencePeerIds: resolveALUpwardAudiencePeerIds(read.msg, plan.ack.algo)
    });
    const changes = toAckTransitionChanges(transition, ack, read);
    if (!transition.pending) {
        return changes;
    }
    return {
        completedEffects: changes.completedEffects,
        mutations: [...changes.mutations, toControlOwnerMutation(read, transition.pending.expireAtTimestamp)]
    };
}

/** A peer that delivers nothing, being outside the frozen audience or not subscribed, ends its own empty subtree. */
function toImmediateAckStatus(plan: ALMessageHandlingPlan, shouldForward: boolean): ALAckStatus {
    if (shouldForward) {
        return 'forwarded';
    }
    return isALInboundDeliveringPlan(plan) ? 'delivered' : toALInboundHopCompletionStatus(plan);
}

function toControlOwnerMutation(
    read: ALInboundMessageReadDto,
    pendingExpireAtTimestamp: number | undefined
): ALInboundAdmissionMutation {
    return {
        kind: 'set-control-owners',
        msgId: read.msg.id.msgId,
        value: computeInboundControlOwnerIndex(
            read.controlOwners,
            read.msg.id.senderId,
            read.plan.forwarding.nextHopPeerIds
        ),
        expireAtTimestamp: resolveExpireAtTimestampWithFallback(
            pendingExpireAtTimestamp,
            read.retention.controlPendingTtlMs,
            read.nowMs
        )
    };
}

/**
 * The buffered copy is delivered now: a peer with no relay row acknowledges its delivery, and a relay row
 * becomes ready, beside which a logical recipient confirms itself with `accepted` as an undeferred admission does.
 */
function computeBufferedAcknowledgements(
    read: ALInboundBufferedReleaseReadDto,
    plan: ALMessageHandlingPlan,
    supersedenceAcceptance: ALSupersedenceAcceptance | undefined
): InboundAcknowledgementChanges {
    const superseded = supersedenceAcceptance?.observation.status === 'superseded';
    const ack = superseded || plan.ack.algo === 'none'
        ? undefined
        : toInboundOwnAck(read.snapshot.msg, plan, read.source);
    if (ack === undefined) {
        return NO_INBOUND_ACKNOWLEDGEMENTS;
    }
    if (!plan.ack.deferred) {
        return {
            mutations: [],
            completedEffects: [],
            immediateEffects: [toALInboundAckEffect({ ...ack, status: 'delivered' })]
        };
    }
    const transition = markALPendingAckLocalReadySnapshot({ msgId: ack.ackedMsgId, current: read.pendingAck });
    return {
        ...toAckTransitionChanges(transition, ack, read),
        immediateEffects: isALLogicalReceiptMode(plan.ack.algo)
            ? [toALInboundAckEffect({ ...ack, status: 'accepted' })]
            : []
    };
}

/** This peer's own ACK of a message, toward the peer its plan acknowledges to; none when there is no such peer. */
function toInboundOwnAck(
    msg: ALMessage,
    plan: ALMessageHandlingPlan,
    source: ALInboundMessageReadDto['source']
): InboundOwnAck | undefined {
    return !plan.ack.toPeerId
        ? undefined
        : {
            toPeerId: plan.ack.toPeerId,
            ackedMsgId: msg.id.msgId,
            originPeerId: msg.id.senderId,
            expireAtTimestamp: resolveALMessageExpireAtMs(msg, plan.effective),
            carrier: toALDeliveryCarrier(source)
        };
}

function toAckTransitionChanges(
    transition: ALPendingAckTransition,
    ack: InboundOwnAck,
    read: InboundPendingAckRetention
): InboundAcknowledgementChanges {
    const mutations: ALInboundAdmissionMutation[] = transition.pending
        ? [{
            kind: 'set-control-pending',
            msgId: ack.ackedMsgId,
            senderId: ack.originPeerId,
            value: { kind: 'pending', value: transition.pending },
            expireAtTimestamp: resolveExpireAtTimestampWithFallback(
                transition.pending.expireAtTimestamp,
                read.retention.controlPendingTtlMs,
                read.nowMs
            )
        }]
        : [];
    return { mutations, immediateEffects: [], completedEffects: toCompletedAckEffects(transition, ack) };
}

/** The terminal ACK of the transition that completed the row: the origin is the tracked message sender. */
function toCompletedAckEffects(
    transition: ALPendingAckTransition,
    ack: InboundOwnAck
): readonly ALInboundEffectIntent[] {
    const { pending, completed } = transition;
    if (pending === undefined || completed === undefined) {
        return [];
    }
    return [toALInboundAckEffect({
        ...ack,
        toPeerId: pending.toPeerId,
        status: completed.status,
        expireAtTimestamp: pending.expireAtTimestamp ?? ack.expireAtTimestamp
    })];
}

function computeInboundControlOwnerIndex(
    current: ALInboundMessageReadDto['controlOwners'],
    senderId: string,
    peerIds: readonly string[]
): NonNullable<ALInboundMessageReadDto['controlOwners']> {
    if (current?.ambiguous) {
        return current;
    }
    const values = new Map(current?.values.map((value) => [value.peerId, value.senderId]) ?? []);
    for (const peerId of peerIds) {
        const existing = values.get(peerId);
        values.set(peerId, existing === undefined || existing === senderId ? senderId : null);
    }
    if (values.size > AL_MESSAGE_RESOURCE_LIMITS.collectionEntries) {
        return { ambiguous: true, values: [] };
    }
    return {
        ambiguous: false,
        values: [...values].map(([peerId, ownerSenderId]) => ({ peerId, senderId: ownerSenderId }))
    };
}
