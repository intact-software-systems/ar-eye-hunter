import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import type {
    ALAckStatus,
    ALNackReason,
    ALRepairReason
} from '../../al-contracts/al-control.ts';
import {
    resolveALMessageExpireAtMs,
    type ALInboundNackPlanReason,
    type ALMessageHandlingPlan
} from '../../al-contracts/al-policy.ts';
import type { ALOrderingObservation } from '../../al-contracts/al-runtime.ts';
import { toALSeqRangesText } from '../../al-contracts/al-seq-range.ts';
import type { ALReceiptControl } from '../../al-contracts/receipt-proof/al-receipt-proof.ts';
import { isALOutsideAudienceNackReason } from '../delivery/is-al-outside-audience-nack-reason.ts';
import type { ALInboundDurableEffect, ALInboundMessageReadDto } from './al-inbound-admission-store.ts';
import { toALInboundMessageReference } from './al-inbound-canonical-message.ts';
import { toALDeliveryCarrier } from './al-inbound-source-validation.ts';
import { toALInboundEffectId } from './al-inbound-work-entry.ts';

export interface ALInboundEffectIntent {
    readonly effectId: string;
    readonly expireAtTimestamp: number | undefined;
    /** Whose runtime claims the row: the admitted message's carrier, or a buffered release's own message's. */
    readonly carrier: ALDeliveryCarrier;
    readonly payload:
        | {
            readonly kind: 'send-ack';
            readonly toPeerId: string;
            readonly ackedMsgId: string;
            readonly originPeerId: string;
            readonly status: ALAckStatus;
        }
        | {
            readonly kind: 'send-nack';
            readonly toPeerId: string;
            readonly msgId: string;
            readonly reason: ALNackReason;
            readonly ordering: ALOrderingObservation | undefined;
            /** A number on a `gap` NACK, `undefined` on every other reason. */
            readonly gapRequestNumber: number | undefined;
        }
        /** A child's stored control a relay forwards again, readdressed to its parent. */
        | {
            readonly kind: 'forward-control';
            readonly toPeerId: string;
            readonly control: ALReceiptControl;
        }
        | {
            readonly kind: 'send-repair';
            readonly toPeerId: string;
            readonly msgId: string;
            readonly reason: ALRepairReason;
            readonly ordering: ALOrderingObservation;
            /** A number on a `missing-seq` request, `undefined` on every other reason. */
            readonly gapRequestNumber: number | undefined;
        }
        | Extract<
            ALInboundDurableEffect,
            { readonly kind: 'dispatch-local' | 'forward-message' | 'release-buffered' | 'renew-gap'; }
        >;
}

interface ALInboundLocalDeliveryInput {
    readonly msg: ALMessage;
    readonly plan: ALMessageHandlingPlan;
    readonly carrier: ALDeliveryCarrier;
    /**
     * An origin-authenticated readmission over an unauthenticated first admission (D756): its delivery is work of its
     * own, never the first admission's row under the same message id.
     */
    readonly readmission: boolean;
}

export interface ALInboundControlEffectInput extends ALInboundLocalDeliveryInput {
    readonly fromPeerId: string;
}

export interface ALInboundAckEffectInput {
    readonly toPeerId: string;
    readonly ackedMsgId: string;
    readonly originPeerId: string;
    readonly status: ALAckStatus;
    readonly expireAtTimestamp: number | undefined;
    readonly carrier: ALDeliveryCarrier;
}

export function toALInboundForwardingEffects(
    input: ALInboundControlEffectInput,
    shouldForward: boolean
): readonly ALInboundEffectIntent[] {
    if (shouldForward) {
        return [{
            effectId: toALInboundEffectId(['forward', input.msg.id.senderId, input.msg.id.msgId, input.fromPeerId]),
            expireAtTimestamp: resolveALMessageExpireAtMs(input.msg, input.plan.effective),
            carrier: input.carrier,
            payload: {
                kind: 'forward-message',
                message: toALInboundMessageReference(input.msg),
                fromPeerId: input.fromPeerId
            }
        }];
    }
    return !input.plan.localDelivery.deferred && !input.plan.nack.enabled ? toRepairEffects(input) : [];
}

export function toALInboundBufferedReleaseEffects(read: ALInboundMessageReadDto): readonly ALInboundEffectIntent[] {
    const trackKey = read.orderingAcceptance.observation.trackKey;
    if (read.plan.localDelivery.deferred || !trackKey) {
        return [];
    }
    const bufferedBySequence = new Map(read.bufferedSnapshots.map((snapshot) => [snapshot.seq, snapshot]));
    return read.orderingAcceptance.observation.releasableSeqs.map((seq) => {
        const buffered = bufferedBySequence.get(seq);
        return {
            effectId: toALInboundReleaseEffectId(trackKey, seq),
            expireAtTimestamp: buffered === undefined
                ? undefined
                : resolveALMessageExpireAtMs(buffered.msg, buffered.plan.effective),
            // A vanished slot names no carrier; its row only confirms completion and dispatches nothing.
            carrier: buffered?.carrier ?? toALDeliveryCarrier(read.source),
            payload: { kind: 'release-buffered', trackKey, seq }
        };
    });
}

/** The one row that releases `seq` of a track; its slot names it, which is how a delivered predecessor finds it. */
export function toALInboundReleaseEffectId(trackKey: string, seq: number): string {
    return toALInboundEffectId(['release', trackKey, seq]);
}

/**
 * The row that delivers `msg` to this peer's consumers: its first admission's, or an origin-authenticated readmission's
 * (D756). A completed row stays as its delivery's evidence until it expires, so a readmission's delivery needs an
 * identity of its own.
 */
export function toALInboundLocalDeliveryEffectId(msg: ALMessage, readmission: boolean): string {
    return toALInboundEffectId(['dispatch', msg.id.senderId, msg.id.msgId, ...(readmission ? ['readmitted'] : [])]);
}

/** Every local delivery row `msg` may own; a retained delivery is found by these. */
export function toALInboundLocalDeliveryEffectIds(msg: ALMessage): readonly string[] {
    return [toALInboundLocalDeliveryEffectId(msg, false), toALInboundLocalDeliveryEffectId(msg, true)];
}

export function toALInboundLocalDeliveryEffects(
    input: ALInboundLocalDeliveryInput
): readonly ALInboundEffectIntent[] {
    if (!input.plan.localDelivery.enabled) {
        return [];
    }
    return [{
        effectId: toALInboundLocalDeliveryEffectId(input.msg, input.readmission),
        expireAtTimestamp: resolveALMessageExpireAtMs(input.msg, input.plan.effective),
        carrier: input.carrier,
        payload: {
            kind: 'dispatch-local',
            message: toALInboundMessageReference(input.msg)
        }
    }];
}

export function toALInboundNegativeControlEffects(
    input: ALInboundControlEffectInput
): readonly ALInboundEffectIntent[] {
    if (!input.plan.nack.enabled || input.plan.nack.reason === undefined) {
        return [];
    }
    const toPeerId = input.plan.nack.toPeerId ?? input.fromPeerId;
    const reason = toNackReason(input.plan.nack.reason);
    const authorityRefusal = isAuthorityRefusalNackReason(reason);
    const nack: ALInboundEffectIntent = {
        effectId: toALInboundEffectId(['nack', input.msg.id.senderId, input.msg.id.msgId, toPeerId, reason]),
        expireAtTimestamp: resolveALMessageExpireAtMs(input.msg, input.plan.effective),
        carrier: input.carrier,
        payload: {
            kind: 'send-nack',
            toPeerId,
            msgId: input.msg.id.msgId,
            reason,
            ordering: authorityRefusal ? undefined : input.plan.orderingRuntime,
            gapRequestNumber: reason === 'gap' ? 1 : undefined
        }
    };
    return authorityRefusal ? [nack] : [nack, ...toRepairEffects(input)];
}

/**
 * An authority refusal is about the receiver's roster, a claim or its place in the audience, never a gap in the
 * ordering track, so it asks for no repair.
 */
function isAuthorityRefusalNackReason(reason: ALNackReason): boolean {
    return reason === 'not-yet-in-sync' || reason === 'membership-fenced' || reason === 'held-by-other' ||
        isALOutsideAudienceNackReason(reason);
}

function toRepairEffects(
    input: ALInboundControlEffectInput
): readonly ALInboundEffectIntent[] {
    if (!input.plan.repair.enabled && input.plan.orderingRuntime.status !== 'gap') {
        return [];
    }
    const toPeerId = input.plan.nack.toPeerId ?? input.fromPeerId;
    const reason: ALRepairReason = input.plan.orderingRuntime.status === 'gap' ? 'missing-seq' : 'retransmit';
    return [{
        effectId: toALInboundEffectId([
            'repair',
            input.msg.id.senderId,
            input.msg.id.msgId,
            toPeerId,
            input.plan.orderingRuntime.trackKey ?? '-',
            input.plan.orderingRuntime.seq ?? '-',
            input.plan.orderingRuntime.expectedSeq ?? '-',
            toALSeqRangesText(input.plan.orderingRuntime.missingRanges)
        ]),
        expireAtTimestamp: resolveALMessageExpireAtMs(input.msg, input.plan.effective),
        carrier: input.carrier,
        payload: {
            kind: 'send-repair',
            toPeerId,
            msgId: input.msg.id.msgId,
            reason,
            ordering: input.plan.orderingRuntime,
            gapRequestNumber: reason === 'missing-seq' ? 1 : undefined
        }
    }];
}

export function toALInboundAckEffect(input: ALInboundAckEffectInput): ALInboundEffectIntent {
    return {
        effectId: toALInboundEffectId(['ack', input.ackedMsgId, input.toPeerId, input.status]),
        expireAtTimestamp: input.expireAtTimestamp,
        carrier: input.carrier,
        payload: {
            kind: 'send-ack',
            toPeerId: input.toPeerId,
            ackedMsgId: input.ackedMsgId,
            originPeerId: input.originPeerId,
            status: input.status
        }
    };
}

function toNackReason(reason: ALInboundNackPlanReason): ALNackReason {
    switch (reason) {
        case 'resync-required':
        case 'gap':
        case 'expired':
        case 'overloaded':
        case 'held-by-other':
        case 'not-yet-in-sync':
        case 'membership-fenced':
        case 'unauthorized':
        case 'not-subscribed':
        case 'before-entry':
            return reason;
    }
}

function shouldDeferALInboundLocalDelivery(
    plan: ALMessageHandlingPlan
): boolean {
    return plan.localDelivery.enabled &&
        plan.congestion.overloaded &&
        plan.congestion.action === 'defer';
}

export function shouldRetryALInboundDelivery(plan: ALMessageHandlingPlan): boolean {
    return plan.dropReasonCode === 'not-yet-in-sync' ||
        (Boolean(plan.dropReason) && plan.nack.reason === 'overloaded') ||
        (!plan.dropReason && shouldDeferALInboundLocalDelivery(plan));
}
