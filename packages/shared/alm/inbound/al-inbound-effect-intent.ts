import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import type {
    ALAckStatus,
    ALNackReason,
    ALRepairReason
} from '../../al-contracts/al-control.ts';
import type {
    ALInboundNackPlanReason,
    ALMessageHandlingPlan
} from '../../al-contracts/al-policy.ts';
import type { ALOrderingObservation } from '../../al-contracts/al-runtime.ts';
import { toALSeqRangesText } from '../../al-contracts/al-seq-range.ts';
import { resolveALMessageExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ALReceiptControl } from '../../al-contracts/receipt-proof/al-receipt-proof.ts';
import { isALOutsideAudienceNackReason } from '../delivery/is-al-outside-audience-nack-reason.ts';
import { isALInboundDeliveryPassing } from './admission/al-inbound-delivery-progress.ts';
import type { ALInboundDurableEffect, ALInboundMessageReadDto } from './al-inbound-admission-store.ts';
import { toALInboundMessageReference } from './al-inbound-canonical-message.ts';
import type { ALInboundResolvedDeliverySnapshot } from './al-inbound-ordering-validation.ts';
import type { ALInboundDispatchDisposition } from './al-inbound-runtime-diagnostics.ts';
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
    // A slot a newer message of its supersedence key deleted is stepped over by the slot that waited on it: no row.
    const releasableSeqs = read.orderingAcceptance.observation.releasableSeqs.filter((seq) =>
        bufferedBySequence.has(seq) ||
        !read.bufferedSnapshots.some((snapshot) => isALInboundDeliveryPassing(snapshot, seq))
    );
    return releasableSeqs.map((seq) =>
        toALInboundBufferedReleaseEffect({
            trackKey,
            seq,
            buffered: bufferedBySequence.get(seq),
            fallbackCarrier: toALDeliveryCarrier(read.source)
        })
    );
}

export interface ToALInboundBufferedReleaseEffectInput {
    readonly trackKey: string;
    readonly seq: number;
    /** The held copy's slot; `undefined` where it vanished. */
    readonly buffered: Pick<ALInboundResolvedDeliverySnapshot, 'msg' | 'plan' | 'carrier'> | undefined;
    readonly fallbackCarrier: ALDeliveryCarrier;
}

/**
 * The row that releases `seq` of a track, live as long as its held copy. A vanished slot names no carrier: its row only
 * confirms completion and dispatches nothing, over `fallbackCarrier`.
 */
export function toALInboundBufferedReleaseEffect(
    input: ToALInboundBufferedReleaseEffectInput
): ALInboundBufferedReleaseIntent {
    const { trackKey, seq, buffered } = input;
    return {
        effectId: toALInboundReleaseEffectId(trackKey, seq),
        expireAtTimestamp: buffered === undefined
            ? undefined
            : resolveALMessageExpireAtMs(buffered.msg, buffered.plan.effective),
        carrier: buffered?.carrier ?? input.fallbackCarrier,
        payload: { kind: 'release-buffered', trackKey, seq }
    };
}

/** A buffered release's intent, whose payload names its track and sequence. */
export interface ALInboundBufferedReleaseIntent extends ALInboundEffectIntent {
    readonly payload: Extract<ALInboundDurableEffect, { readonly kind: 'release-buffered'; }>;
}

/** The one row that releases `seq` of a track; its slot names it, which is how a delivered predecessor finds it. */
export function toALInboundReleaseEffectId(trackKey: string, seq: number): string {
    return toALInboundEffectId(['release', trackKey, seq]);
}

/** The row that delivers `msg` to this peer's consumers, which its first admission wrote. */
export function toALInboundLocalDeliveryEffectId(msg: ALMessage): string {
    return toALInboundEffectId(['dispatch', msg.id.senderId, msg.id.msgId]);
}

export function toALInboundLocalDeliveryEffects(
    input: ALInboundLocalDeliveryInput
): readonly ALInboundEffectIntent[] {
    if (!input.plan.localDelivery.enabled) {
        return [];
    }
    return [{
        effectId: toALInboundLocalDeliveryEffectId(input.msg),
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
    const asksForGap = input.plan.orderingRuntime.status === 'gap' &&
        input.plan.orderingRuntime.missingRanges.length > 0;
    if (!input.plan.repair.enabled && !asksForGap) {
        return [];
    }
    const toPeerId = input.plan.nack.toPeerId ?? input.fromPeerId;
    const reason: ALRepairReason = asksForGap ? 'missing-seq' : 'retransmit';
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

/** Why a planned message completes without reaching the application, or undefined when it is handed over. */
export function resolveALInboundUndeliveredDisposition(
    plan: ALMessageHandlingPlan
): Extract<ALInboundDispatchDisposition, 'plan-dropped' | 'local-disabled'> | undefined {
    if (plan.dropReason) {
        return 'plan-dropped';
    }
    return plan.localDelivery.enabled ? undefined : 'local-disabled';
}
