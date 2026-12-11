import { Temporal } from '@js-temporal/polyfill';

import {
    AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
    AL_MESSAGE_RESOURCE_LIMITS
} from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALOrderingObservation, ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { computeALOrderingMissingRanges } from '../../compute-al-ordering-observation.ts';
import { toALOrderingTrackStartInput } from '../admission/is-al-ordering-track-start-owed.ts';
import type {
    ALInboundCommitBundle,
    ALInboundDurableEffect,
    ALInboundGapRenewalEffect,
    ALInboundMessageReadDto
} from '../al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import type { ALInboundEffectIntent } from '../al-inbound-effect-intent.ts';
import { toALDeliveryCarrier } from '../al-inbound-source-validation.ts';
import { toALInboundEffectId, type ALInboundDurableEffectWrite } from '../al-inbound-work-entry.ts';
import {
    isALInboundRecipientReceiptIntent,
    resolveALInboundReceiptStanding
} from '../receipt-proof/is-al-inbound-recipient-receipt.ts';
import { isALOrderingHeldStartRange } from './compute-al-ordering-held-entry.ts';

/** The gap NACK an admission planned for an arrival that revealed a gap. */
export type ALInboundGapNackIntent = ALInboundEffectIntent & {
    readonly payload: Extract<ALInboundEffectIntent['payload'], { readonly kind: 'send-nack'; }>;
};

export interface ToALInboundGapRenewalEffectsInput {
    readonly read: ALInboundMessageReadDto;
    /** The admission's own gap NACK; absent when it planned none, and then it arms nothing. */
    readonly gapNack: ALInboundGapNackIntent | undefined;
    /** The receiving peer, whose gap NACK the renewal's signing rule is read from. */
    readonly selfPeerId: string;
}

/**
 * The missing ranges this arrival reports and arms a renewal for (D1101): every missing sequence no buffered copy
 * vouches for. A copy vouches for the sequences its own arrival found missing when its timers ask for them: it arrived
 * on this arrival's carrier, whose lane runs its timers, and its plan reported a gap. Its timers expire with it, so it
 * vouches only while it lives as long as this arrival does or through a first renewal from now: a copy that ends sooner
 * leaves the gap to this arrival. A silent copy vouches for what another copy vouched for at its arrival, and that one
 * lived as long as it, or through its own first renewal, so every vouched sequence was asked again at least once.
 */
export function computeALInboundUnvouchedRanges(read: ALInboundMessageReadDto): readonly ALSeqRange[] {
    const observation = read.plan.orderingRuntime;
    if (observation.status !== 'gap') {
        return [];
    }
    const vouchers = toALInboundGapVouchers(read);
    return toALSeqRuns(
        observation.missingRanges.flatMap((range) => toALSeqs(range)).filter((seq) =>
            !vouchers.some((voucher) => voucher.missingRanges.some((range) => range.from <= seq && seq <= range.to))
        )
    );
}

/** Whether this arrival reports its track's gap: some missing sequence has no buffered copy vouching for it. */
export function isALInboundGapReported(read: ALInboundMessageReadDto): boolean {
    return computeALInboundUnvouchedRanges(read).length > 0;
}

/** The buffered copies whose renewals still ask for what their own arrivals found missing, as this arrival needs. */
function toALInboundGapVouchers(read: ALInboundMessageReadDto): readonly ALOrderingObservation[] {
    const carrier = toALDeliveryCarrier(read.source);
    const ownExpireAtMs = resolveALMessageExpireAtMs(read.msg, read.plan.effective) ?? Number.POSITIVE_INFINITY;
    const neededUntilMs = Math.min(ownExpireAtMs, read.nowMs + AL_GAP_FIRST_RENEWAL_LATEST_MS);
    return read.bufferedSnapshots.flatMap((copy) => {
        const expireAtMs = resolveALMessageExpireAtMs(copy.msg, copy.plan.effective) ?? Number.POSITIVE_INFINITY;
        const vouches = copy.carrier === carrier && copy.plan.nack.reason === 'gap' &&
            copy.plan.orderingRuntime.status === 'gap' && expireAtMs > read.nowMs && expireAtMs >= neededUntilMs;
        return vouches ? [copy.plan.orderingRuntime] : [];
    });
}

/** The latest a first renewal comes after its gap is reported: the first interval, stretched the most it may be. */
const AL_GAP_FIRST_RENEWAL_LATEST_MS = AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs[0] *
    AL_MESSAGE_RESOURCE_LIMITS.gapRenewalMaxStretch;

function toALSeqs(range: ALSeqRange): readonly number[] {
    return Array.from({ length: range.to - range.from + 1 }, (_, index) => range.from + index);
}

/** Ascending sequences as their inclusive runs. */
function toALSeqRuns(seqs: readonly number[]): readonly ALSeqRange[] {
    return seqs.reduce<ALSeqRange[]>((runs, seq) => {
        const last = runs.at(-1);
        return last !== undefined && last.to + 1 === seq
            ? [...runs.slice(0, -1), { from: last.from, to: seq }]
            : [...runs, { from: seq, to: seq }];
    }, []);
}

/** The runs of `range` the track has neither passed nor buffered; none without a live track. */
export function computeALInboundStillMissingRanges(
    range: ALSeqRange,
    position: Pick<ALOrderingTrackSnapshot, 'lastContiguousSeq' | 'bufferedSeqs'> | undefined
): readonly ALSeqRange[] {
    return position === undefined ? [] : computeALOrderingMissingRanges(
        Math.max(range.from, position.lastContiguousSeq + 1),
        range.to + 1,
        new Set(position.bufferedSeqs)
    );
}

/** The factor this receiver stretches every renewal interval by, between 1 and the most a stretch may be. */
export function computeALGapRenewalStretch(random: () => number): number {
    return 1 + (AL_MESSAGE_RESOURCE_LIMITS.gapRenewalMaxStretch - 1) * random();
}

/** How long the request numbered `requestNumber` waits after the one before it; none past the last interval. */
export function computeALGapRenewalDelayMs(requestNumber: number, stretch: number): number | undefined {
    const intervalMs: number | undefined =
        AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs[requestNumber - AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER];
    return intervalMs === undefined ? undefined : Math.ceil(intervalMs * stretch);
}

export function toALInboundGapRenewalEffectId(payload: ALInboundGapRenewalEffect): string {
    const { trackKey, range, requestNumber, message } = payload;
    return toALInboundEffectId(['renew-gap', trackKey, range.from, range.to, requestNumber, message.msgId]);
}

/**
 * Whether a work row keeps the message it names retained: every row does but a held start range's timer, which ends the
 * hold from the track alone, so the ordering TTL it lives for never extends the message's own lifetime.
 */
export function isALInboundMessageRetainingWork(payload: ALInboundDurableEffect): boolean {
    return payload.kind !== 'renew-gap' || !payload.heldStart;
}

export function isALInboundGapNackIntent(intent: ALInboundEffectIntent): intent is ALInboundGapNackIntent {
    return intent.payload.kind === 'send-nack' && intent.payload.reason === 'gap';
}

/**
 * One timer per range an admitted gap reports with no buffered copy vouching for it, toward the peer its gap NACK goes to and expiring with that NACK. The
 * timer of a held start range lives at least as long as the track's ordering snapshot does from the reveal, whatever
 * the copy's own lifetime, so its last timer runs however late it is claimed and the bounded hold always ends; it
 * names the copy without retaining it.
 */
export function toALInboundGapRenewalEffects(
    input: ToALInboundGapRenewalEffectsInput
): readonly ALInboundEffectIntent[] {
    const { read, gapNack } = input;
    const trackKey = read.plan.orderingRuntime.trackKey;
    if (gapNack === undefined || trackKey === undefined) {
        return [];
    }
    const { toPeerId } = gapNack.payload;
    const standing = resolveALInboundReceiptStanding(read.msg, read.plan, input.selfPeerId);
    const start = toALOrderingTrackStartInput({
        msg: read.msg,
        plan: read.plan,
        selfPeerId: input.selfPeerId,
        observer: read.orderingObserver,
        evictedTrack: read.observations.ordering?.evicted ?? false
    });
    // Only a track that has delivered nothing holds a start; a gap above a position is an ordinary one.
    const holdsStart = (read.orderingSnapshot?.lastContiguousSeq ?? 0) === 0;
    const heldStartExpireAtMs = Math.max(
        gapNack.expireAtTimestamp ?? read.nowMs + read.retention.durableEffectTtlMs,
        read.nowMs + read.orderingTrackTtlMs
    );
    return computeALInboundUnvouchedRanges(read).map((range) => {
        const payload: ALInboundGapRenewalEffect = {
            kind: 'renew-gap',
            trackKey,
            range,
            requestNumber: AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
            toPeerId,
            message: toALInboundMessageReference(read.msg),
            traceId: read.msg.id.traceId,
            signsForRecipient: isALInboundRecipientReceiptIntent(gapNack, standing),
            heldStart: holdsStart && isALOrderingHeldStartRange({ range, start })
        };
        return {
            effectId: toALInboundGapRenewalEffectId(payload),
            expireAtTimestamp: payload.heldStart ? heldStartExpireAtMs : gapNack.expireAtTimestamp,
            carrier: gapNack.carrier,
            payload
        };
    });
}

/** The same row, first claimable at `dueAtMs`. */
export function toALInboundWorkEntryDueAt(
    write: ALInboundDurableEffectWrite,
    dueAtMs: number
): ALInboundDurableEffectWrite {
    const { entry } = write;
    return {
        ...write,
        entry: {
            ...entry,
            dequeueAudit: { ...entry.dequeueAudit, nextTs: Temporal.Instant.fromEpochMilliseconds(dueAtMs) }
        }
    };
}

/** Each timer the bundle writes, due its request's interval after `armedAtMs`. */
export function toALInboundGapRenewalsDueAt(
    bundle: ALInboundCommitBundle,
    armedAtMs: number,
    stretch: number
): ALInboundCommitBundle {
    return {
        ...bundle,
        durableEffects: bundle.durableEffects.flatMap((effect) => {
            if (effect.payload.kind !== 'renew-gap') {
                return [effect];
            }
            const delayMs = computeALGapRenewalDelayMs(effect.payload.requestNumber, stretch);
            return delayMs === undefined ? [] : [toALInboundWorkEntryDueAt(effect, armedAtMs + delayMs)];
        })
    };
}
