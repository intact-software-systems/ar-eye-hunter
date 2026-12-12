import { Temporal } from '@js-temporal/polyfill';

import {
    AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
    AL_MESSAGE_RESOURCE_LIMITS
} from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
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
import type { ALInboundGapReport } from '../al-inbound-ordering-validation.ts';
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
    /** The ranges the arrival reports (`computeALInboundUnvouchedRanges`), one timer each. */
    readonly reportedRanges: readonly ALSeqRange[];
}

/**
 * The missing ranges this arrival reports, by its gap NACK alone, and arms a renewal for (D1101): every missing sequence
 * no buffered copy vouches for. A copy vouches for the ranges its own arrival reported while the renewal chain that
 * arrival armed may still ask for them: it arrived on this arrival's carrier, whose lane runs its timers; its chain has
 * not yet asked for the last time; and its timers, which end with it or a durable-effect retention after its report
 * where it has no deadline, run through that chain's end, or outlast this arrival's own, or still have a renewal
 * certainly due before they end (`isALInboundGapReportAskingOn`). Once no copy vouches, as after an unanswered chain
 * or a reporter that ends before it asks again, the next arrival reports again and arms a fresh chain. A copy that a
 * newer copy of its key supersedes takes its report with its slot while its chain still runs, so the next arrival
 * reports again and two chains can ask for one sequence until the older one ends.
 */
export function computeALInboundUnvouchedRanges(read: ALInboundMessageReadDto): readonly ALSeqRange[] {
    const observation = read.plan.orderingRuntime;
    if (observation.status !== 'gap') {
        return [];
    }
    const vouched = toALInboundVouchedRanges(read);
    return toALSeqRuns(
        observation.missingRanges.flatMap((range) => toALSeqs(range)).filter((seq) =>
            !vouched.some((range) => range.from <= seq && seq <= range.to)
        )
    );
}

/** What a slot records of its arrival's report: the ranges it armed a chain for, and the latest that chain asks. */
export function toALInboundGapReport(
    renewals: readonly ALInboundEffectIntent[],
    nowMs: number
): ALInboundGapReport | null {
    const missingRanges = renewals.flatMap((intent) =>
        intent.payload.kind === 'renew-gap' ? [intent.payload.range] : []
    );
    return missingRanges.length === 0 ? null : { missingRanges, chainEndsAtMs: nowMs + AL_GAP_RENEWAL_CHAIN_LATEST_MS };
}

/** The ranges buffered copies reported whose chains still ask for them while this arrival needs them asked. */
function toALInboundVouchedRanges(read: ALInboundMessageReadDto): readonly ALSeqRange[] {
    const carrier = toALDeliveryCarrier(read.source);
    const { durableEffectTtlMs } = read.retention;
    const ownTimersEndAtMs = computeALGapTimersEndAtMs(
        { msg: read.msg, plan: read.plan },
        read.nowMs,
        durableEffectTtlMs
    );
    return read.bufferedSnapshots.flatMap((copy) => {
        const report = copy.gapReport;
        if (report === null || copy.carrier !== carrier) {
            return [];
        }
        const reportedAtMs = report.chainEndsAtMs - AL_GAP_RENEWAL_CHAIN_LATEST_MS;
        const asking = isALInboundGapReportAskingOn({
            chainEndsAtMs: report.chainEndsAtMs,
            timersEndAtMs: computeALGapTimersEndAtMs(copy, reportedAtMs, durableEffectTtlMs),
            ownTimersEndAtMs,
            nowMs: read.nowMs
        });
        return asking ? report.missingRanges : [];
    });
}

interface ALInboundGapReportAskingInput {
    readonly chainEndsAtMs: number;
    /** When the reporter's timers expire; a renewal due then never runs. */
    readonly timersEndAtMs: number;
    /** When this arrival's own timers would expire. */
    readonly ownTimersEndAtMs: number;
    readonly nowMs: number;
}

/**
 * Whether a reporter's chain still asks while this arrival needs it to: the chain has not ended, and the reporter's
 * timers run through its end, or outlast this arrival's own, or have a renewal still due after now at its earliest and
 * before they end at its latest. The lane's stretch is not recorded, so each renewal is read across the whole stretch
 * range; a reporter that may already have asked for the last time vouches for nothing, and a burst of copies that live
 * as long as their reporter rides its chain.
 */
function isALInboundGapReportAskingOn(input: ALInboundGapReportAskingInput): boolean {
    const { chainEndsAtMs, timersEndAtMs, nowMs } = input;
    if (chainEndsAtMs <= nowMs) {
        return false;
    }
    const reportedAtMs = chainEndsAtMs - AL_GAP_RENEWAL_CHAIN_LATEST_MS;
    return timersEndAtMs > chainEndsAtMs || timersEndAtMs >= input.ownTimersEndAtMs ||
        AL_GAP_RENEWAL_OFFSETS_MS.some((offsetMs) =>
            reportedAtMs + offsetMs > nowMs && reportedAtMs + offsetMs * gapRenewalMaxStretch < timersEndAtMs
        );
}

/** When the gap timers a copy armed at `reportedAtMs` expire: with the copy, or a durable-effect retention later. */
function computeALGapTimersEndAtMs(
    copy: Pick<ALInboundMessageReadDto, 'msg' | 'plan'>,
    reportedAtMs: number,
    durableEffectTtlMs: number
): number {
    return resolveALMessageExpireAtMs(copy.msg, copy.plan.effective) ?? reportedAtMs + durableEffectTtlMs;
}

const { gapRenewalIntervalsMs, gapRenewalMaxStretch } = AL_MESSAGE_RESOURCE_LIMITS;

/** How long after its report each renewal of a chain is due, unstretched: 1 s, 3 s and 7 s. */
const AL_GAP_RENEWAL_OFFSETS_MS = gapRenewalIntervalsMs.map((_, index) =>
    gapRenewalIntervalsMs.slice(0, index + 1).reduce((sum, intervalMs) => sum + intervalMs, 0)
);

/** The latest a chain's last renewal comes after its report: every interval at its longest stretch (10.5 s). */
const AL_GAP_RENEWAL_CHAIN_LATEST_MS = AL_GAP_RENEWAL_OFFSETS_MS[AL_GAP_RENEWAL_OFFSETS_MS.length - 1] *
    gapRenewalMaxStretch;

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
 * One timer per range an admitted gap reports with no buffered copy vouching for it, toward the peer its gap NACK goes
 * to and expiring with that NACK. The timer of a held start range lives at least as long as the track's ordering
 * snapshot does from the reveal, whatever the copy's own lifetime, so its last timer runs however late it is claimed
 * and the bounded hold always ends; it names the copy without retaining it.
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
    return input.reportedRanges.map((range) => {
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
