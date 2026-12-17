import type { ALInboundAdmissionMutation, ALInboundAdmissionObservations } from '../al-inbound-admission-store.ts';
import type { ALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import { toALInboundBufferedReleaseEffect } from '../al-inbound-effect-intent.ts';
import type { ALInboundResolvedDeliverySnapshot } from '../al-inbound-ordering-validation.ts';
import { computeALInboundWorkEntry, type ALInboundDurableEffectWrite } from '../al-inbound-work-entry.ts';
import { computeALInboundGapAskWrites } from '../gap-renewal/al-inbound-gap-ask.ts';
import {
    toALInboundDeliveryOwnerMutation,
    toALInboundDeliveryProgressRetention,
    type ALInboundEffectFacts
} from '../prepare-al-inbound-commit-bundle.ts';
import type { ALSessionConversationRead, ALSessionConversationStep } from './al-session-conversation-read.ts';
import type { ALSessionDueAsk, ALSessionDueStep } from './compute-al-session-conversation.ts';

/** One due ask, to the peer the look resolved for it, with the facts its NACK is stamped with. */
export interface ALSessionLookAsk {
    readonly due: ALSessionDueAsk;
    readonly toPeerId: string;
    readonly facts: ALInboundEffectFacts;
}

export interface ComputeALSessionLookWritesInput {
    readonly read: ALSessionConversationRead;
    readonly step: ALSessionDueStep;
    /** The progress row as the look read it. */
    readonly observedProgress: ALInboundAdmissionObservations['deliveryProgress'];
    /** The highest released slot at or below the position before whose delivery has not completed. */
    readonly lastOwedSeq: number | undefined;
    readonly asks: readonly ALSessionLookAsk[];
    readonly namespace: string;
    readonly durableEffectTtlMs: number;
    readonly orderingTrackTtlMs: number;
}

/**
 * What a look's step writes, unsigned: the record; a release row and its slot for each held copy the position passed,
 * as an arrival's release is, each slot waiting on what the rule says; the slot of a delivery owed from before that the
 * rule makes reach the new position; the progress once the position moved; and each due ask's NACK and repair request.
 */
export function computeALSessionLookWrites(input: ComputeALSessionLookWritesInput): ALSessionConversationStep {
    const { read, step } = input;
    const released = read.buffered.filter((copy) => step.releasableSeqs.includes(copy.seq));
    const releases = released.map((copy) => computeReleaseWrite(input, copy));
    const owedSlots = read.buffered
        .filter((slot) => step.completesThrough[slot.seq] !== undefined && !step.releasableSeqs.includes(slot.seq))
        .map((slot) =>
            toSlotWrite(input, slot, { effectId: slot.delivery!.effectId, expireAtTimestamp: slot.ownerRetainUntilMs })
        );
    const slots = [...releases.map((release) => release.slot), ...owedSlots];
    return {
        mutations: [
            { kind: 'set-ordering', trackKey: read.trackKey, snapshot: step.next },
            ...slots,
            ...computeProgressWrites(input, slots)
        ],
        durableEffects: [
            ...releases.map((release) => release.row),
            ...input.asks.flatMap((ask) => computeAskWrites(input, ask))
        ]
    };
}

interface ReleaseWrite {
    readonly row: ALInboundDurableEffectWrite;
    readonly slot: ALInboundAdmissionMutation;
}

/** A released copy waiting on a sequence neither delivered nor released waits on the released copy before it. */
function computeReleaseWrite(
    input: ComputeALSessionLookWritesInput,
    copy: ALInboundResolvedDeliverySnapshot
): ReleaseWrite {
    const { read } = input;
    const release = toALInboundBufferedReleaseEffect({
        trackKey: read.trackKey,
        seq: copy.seq,
        buffered: copy,
        fallbackCarrier: copy.carrier
    });
    const row = computeALInboundWorkEntry({
        namespace: input.namespace,
        effectId: release.effectId,
        payload: release.payload,
        observedAtMs: read.nowMs,
        expireAtTimestamp: release.expireAtTimestamp ?? read.nowMs + input.durableEffectTtlMs,
        carrier: release.carrier,
        signsForRecipient: false
    });
    const priorSeq = input.step.passedPriorSeqs[copy.seq];
    const plan = priorSeq === undefined
        ? copy.plan
        : { ...copy.plan, orderingRuntime: { ...copy.plan.orderingRuntime, status: 'omitted' as const, priorSeq } };
    return { row, slot: toSlotWrite(input, { ...copy, plan }, row) };
}

/** A slot rewritten as the admission writes one it releases: owned by its row, never outliving it or its own retention. */
function toSlotWrite(
    input: ComputeALSessionLookWritesInput,
    written: ALInboundResolvedDeliverySnapshot,
    owner: Readonly<{ effectId: string; expireAtTimestamp: number; }>
): ALInboundAdmissionMutation {
    const completesThrough = input.step.completesThrough[written.seq] ?? written.completesThrough;
    return toALInboundDeliveryOwnerMutation(
        { ...written, completesThrough },
        owner.effectId,
        Math.min(owner.expireAtTimestamp, written.ownerRetainUntilMs)
    );
}

/**
 * The progress once the position moved, kept as long as the slots, as an admission keeps it. While a delivery at or
 * below the position before is owed, it stays, and that delivery's completion reaches the new position. With none owed,
 * it moves to the position before, which a released copy waits on, or with none released to the new position, past
 * what was sent to others, expired or given up.
 */
function computeProgressWrites(
    input: ComputeALSessionLookWritesInput,
    slots: readonly ALInboundAdmissionMutation[]
): readonly ALInboundAdmissionMutation[] {
    const { read, step, observedProgress } = input;
    const positionBefore = read.conversation!.lastContiguousSeq;
    const position = step.next.lastContiguousSeq;
    if (position === positionBefore || observedProgress === undefined) {
        return [];
    }
    const completedThrough = observedProgress.value?.completedThrough ?? 0;
    return [toALInboundDeliveryProgressRetention({
        observed: observedProgress,
        completedThrough: input.lastOwedSeq !== undefined
            ? completedThrough
            : Math.max(completedThrough, step.releasableSeqs.length > 0 ? positionBefore : position),
        nowMs: read.nowMs,
        orderingTrackTtlMs: input.orderingTrackTtlMs,
        slots
    })];
}

/** One ask's NACK and repair request, to the peer the look resolved, named by the copy that revealed the gap. */
function computeAskWrites(
    input: ComputeALSessionLookWritesInput,
    { due, toPeerId, facts }: ALSessionLookAsk
): readonly ALInboundDurableEffectWrite[] {
    const { gap, ask, requestNumber } = due;
    const range = { from: gap.from, to: gap.to };
    const message: ALInboundMessageReference = gap.message;
    return computeALInboundGapAskWrites({
        namespace: input.namespace,
        trackKey: input.read.trackKey,
        range,
        missingRanges: [range],
        lastContiguousSeq: input.step.next.lastContiguousSeq,
        requestNumber,
        message,
        traceId: ask.traceId,
        toPeerId,
        signsForRecipient: ask.signsForRecipient,
        carrier: gap.carrier,
        expireAtTimestamp: gap.dueAtMs[gap.dueAtMs.length - 1]!,
        facts
    });
}
