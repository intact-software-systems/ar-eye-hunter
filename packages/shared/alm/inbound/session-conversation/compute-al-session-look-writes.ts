import type { ALInboundAdmissionMutation, ALInboundAdmissionObservations } from '../al-inbound-admission-store.ts';
import type { ALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import { toALInboundBufferedReleaseEffect } from '../al-inbound-effect-intent.ts';
import type { ALInboundResolvedDeliverySnapshot } from '../al-inbound-ordering-validation.ts';
import {
    computeALInboundWorkEntry,
    toALSessionDeliveryWork,
    type ALInboundDurableEffectWrite
} from '../al-inbound-work-entry.ts';
import { computeALInboundGapAskWrites } from '../gap-renewal/al-inbound-gap-ask.ts';
import {
    toALInboundDeliveryOwnerMutation,
    toALInboundDeliveryProgressRetention,
    type ALInboundEffectFacts
} from '../prepare-al-inbound-commit-bundle.ts';
import type { ALSessionConversationRead, ALSessionConversationStep } from './al-session-conversation-read.ts';
import type { ALSessionDueAsk, ALSessionDueStep } from './compute-al-session-conversation.ts';
import { toALSessionDeliverableRestated } from './to-al-session-deliverable-restated.ts';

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
    readonly asks: readonly ALSessionLookAsk[];
    readonly namespace: string;
    readonly durableEffectTtlMs: number;
    readonly orderingTrackTtlMs: number;
}

/**
 * What a look's step writes, unsigned: the record; a release row and its slot for each held copy the position passed,
 * as an arrival's release is, the record restating until when each can be delivered; the progress, kept as long as
 * those slots; and each due ask's NACK and repair request.
 * The progress does not move: what the position passed beyond the deliveries is told first (`ALSessionNotice`).
 */
export function computeALSessionLookWrites(input: ComputeALSessionLookWritesInput): ALSessionConversationStep {
    const { read, step } = input;
    const released = read.buffered.filter((copy) => step.releasableSeqs.includes(copy.seq));
    const releases = released.map((copy) => computeReleaseWrite(input, copy));
    const slots = releases.map((release) => release.slot);
    return {
        mutations: toALSessionDeliverableRestated([
            { kind: 'set-ordering', trackKey: read.trackKey, snapshot: step.next },
            ...slots,
            ...computeProgressRetention(input, slots)
        ]),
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

/** A released copy's row, and its slot, owned by the row. */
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
    const row = toALSessionDeliveryWork(
        computeALInboundWorkEntry({
            namespace: input.namespace,
            effectId: release.effectId,
            payload: release.payload,
            observedAtMs: read.nowMs,
            expireAtTimestamp: release.expireAtTimestamp ?? read.nowMs + input.durableEffectTtlMs,
            carrier: release.carrier,
            signsForRecipient: false
        }),
        input.namespace
    );
    return {
        row,
        slot: toALInboundDeliveryOwnerMutation(
            copy,
            row.effectId,
            Math.min(row.expireAtTimestamp, copy.ownerRetainUntilMs)
        )
    };
}

/** The progress as it stands, kept as long as the slots the step writes, as an admission keeps it. */
function computeProgressRetention(
    input: ComputeALSessionLookWritesInput,
    slots: readonly ALInboundAdmissionMutation[]
): readonly ALInboundAdmissionMutation[] {
    const { read, observedProgress } = input;
    if (slots.length === 0 || observedProgress === undefined) {
        return [];
    }
    return [toALInboundDeliveryProgressRetention({
        observed: observedProgress,
        completedThrough: observedProgress.value?.completedThrough ?? 0,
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
