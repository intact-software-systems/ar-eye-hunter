import { Temporal } from '@js-temporal/polyfill';

import {
    AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
    AL_MESSAGE_RESOURCE_LIMITS
} from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALOrderingObservation, ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ALBufferedOrderedMessageSnapshot } from '../../al-runtime-state-snapshots.ts';
import { computeALOrderingMissingRanges } from '../../compute-al-ordering-observation.ts';
import { toALOrderingTrackStartInput } from '../admission/is-al-ordering-track-start-owed.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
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

export interface ToALInboundGapRenewalEffectsInput {
    readonly read: ALInboundMessageReadDto;
    /** Whether the admission planned a gap NACK: at the WS server an arrival that planned none arms nothing. */
    readonly gapNacked: boolean;
    /** The receiving peer, whose gap NACK the renewal's signing rule is read from. */
    readonly selfPeerId: string;
}

/**
 * The ranges this arrival reveals missing for the first time: those above everything the track already held, since
 * every lower missing sequence was revealed by the arrival that first passed it and has its own timer (at a session
 * whatever that arrival's repair; at the WS server where it asked for repair).
 */
export function computeALInboundNewlyMissingRanges(
    previous: ALOrderingTrackSnapshot | undefined,
    observation: ALOrderingObservation
): readonly ALSeqRange[] {
    if (observation.status !== 'gap') {
        return [];
    }
    const heldThrough = Math.max(previous?.lastContiguousSeq ?? 0, ...(previous?.bufferedSeqs ?? []));
    return observation.missingRanges.flatMap((range) =>
        range.to <= heldThrough ? [] : [{ from: Math.max(range.from, heldThrough + 1), to: range.to }]
    );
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

/**
 * At a session, the span from the first sequence missing above the position to the last below its top held copy: the
 * gap the track holds copies behind. None at the WS server or with nothing held.
 */
export function computeALInboundSessionHeldGap(
    position: ALOrderingTrackSnapshot,
    observer: ALOrderingObserver
): ALSeqRange | undefined {
    if (observer === 'every-track' || position.bufferedSeqs.length === 0) {
        return undefined;
    }
    const missing = computeALInboundStillMissingRanges(
        { from: position.lastContiguousSeq + 1, to: Math.max(...position.bufferedSeqs) },
        position
    );
    return missing.length === 0 ? undefined : { from: missing[0]!.from, to: missing.at(-1)!.to };
}

/** What the renewal's signing rule reads of the gap NACK the timer sends when it asks. */
const GAP_NACK = { kind: 'send-nack', reason: 'gap' } as const;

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
 * Whether a work row keeps the message it names retained: every row does but a timer that ends a hold, which ends it
 * from the track alone, so the ordering TTL it lives for never extends the message's own lifetime.
 */
export function isALInboundMessageRetainingWork(payload: ALInboundDurableEffect): boolean {
    return payload.kind !== 'renew-gap' || !payload.heldStart;
}

export function isALInboundGapNackIntent(intent: ALInboundEffectIntent): boolean {
    return intent.payload.kind === 'send-nack' && intent.payload.reason === 'gap';
}

/**
 * Whether a session's gap timer asks for its range when it renews: while a live copy held behind the range asks for
 * repair and found some of the range missing when it arrived, whichever copy armed the timer. A copy without repair
 * never causes a request, a later copy that asks for repair is asked for by the timer already running, and a sequence
 * no arrival found missing (one a lost record had said was not this session's) is never asked for (D1109).
 */
export function isALInboundGapRepairAsked(
    range: ALSeqRange,
    live: readonly Pick<ALBufferedOrderedMessageSnapshot, 'seq' | 'plan'>[]
): boolean {
    return live.some((copy) =>
        copy.seq > range.to && copy.plan.effective.repair.algo !== 'none' &&
        copy.plan.orderingRuntime.missingRanges.some((missing) => missing.from <= range.to && missing.to >= range.from)
    );
}

/** The runs of `missing` that none of `timed` covers. */
export function computeALInboundUntimedRanges(
    missing: readonly ALSeqRange[],
    timed: readonly ALSeqRange[]
): readonly ALSeqRange[] {
    return missing.flatMap((run) => {
        const covered = new Set<number>();
        for (const range of timed) {
            for (let seq = Math.max(run.from, range.from); seq <= Math.min(run.to, range.to); seq += 1) {
                covered.add(seq);
            }
        }
        return computeALOrderingMissingRanges(run.from, run.to + 1, covered);
    });
}

/**
 * One timer per range an admitted gap reveals, toward the peer a gap NACK goes to and expiring with the arrival. An
 * arrival that planned a gap NACK arms it, and at a browser session so does every arrival held behind the gap, whether
 * or not it asks for repair, since there the timer gives the gap up. A timer that ends a hold (every timer at a browser session, a
 * held start range's at the WS server) lives at least as long as the track's ordering snapshot does from the reveal,
 * whatever the copy's own lifetime, so its last timer runs however late it is claimed and the hold always ends; it
 * names the copy without retaining it.
 */
export function toALInboundGapRenewalEffects(
    input: ToALInboundGapRenewalEffectsInput
): readonly ALInboundEffectIntent[] {
    const { read } = input;
    const trackKey = read.plan.orderingRuntime.trackKey;
    // A browser session ends a hold at any gap, so it times every gap copies are held behind; at the WS server only a
    // track that has delivered nothing holds its start (D1109).
    const session = read.orderingObserver !== 'every-track';
    if (trackKey === undefined || !(input.gapNacked || (session && read.plan.localDelivery.deferred))) {
        return [];
    }
    const carrier = toALDeliveryCarrier(read.source);
    const toPeerId = read.plan.nack.toPeerId ?? read.fromPeerId;
    const arrivalExpireAtMs = resolveALMessageExpireAtMs(read.msg, read.plan.effective);
    const standing = resolveALInboundReceiptStanding(read.msg, read.plan, input.selfPeerId);
    const start = toALOrderingTrackStartInput({
        msg: read.msg,
        plan: read.plan,
        selfPeerId: input.selfPeerId,
        observer: read.orderingObserver,
        evictedTrack: read.observations.ordering?.evicted ?? false
    });
    const holdsStart = (read.orderingSnapshot?.lastContiguousSeq ?? 0) === 0;
    const heldStartExpireAtMs = Math.max(
        arrivalExpireAtMs ?? read.nowMs + read.retention.durableEffectTtlMs,
        read.nowMs + read.orderingTrackTtlMs
    );
    return computeALInboundNewlyMissingRanges(read.orderingSnapshot, read.plan.orderingRuntime).map((range) => {
        const payload: ALInboundGapRenewalEffect = {
            kind: 'renew-gap',
            trackKey,
            range,
            requestNumber: AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
            toPeerId,
            message: toALInboundMessageReference(read.msg),
            traceId: read.msg.id.traceId,
            signsForRecipient: isALInboundRecipientReceiptIntent({ carrier, payload: GAP_NACK }, standing),
            heldStart: session || (holdsStart && isALOrderingHeldStartRange({ range, start }))
        };
        return {
            effectId: toALInboundGapRenewalEffectId(payload),
            expireAtTimestamp: payload.heldStart ? heldStartExpireAtMs : arrivalExpireAtMs,
            carrier,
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
