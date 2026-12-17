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
 * The ranges a held arrival reveals for the first time: those above everything the track already held, since every
 * lower one was revealed by the arrival that first passed it and has its own timer. At the WS server the sequences the
 * arrival found missing. At a session every sequence below the arrival, also those its record says are for others: such
 * a sequence is missing again once the copy whose record said so is gone, and its timer then already runs (D1109).
 */
export function computeALInboundNewlyMissingRanges(
    previous: ALOrderingTrackSnapshot | undefined,
    observation: ALOrderingObservation,
    observer: ALOrderingObserver
): readonly ALSeqRange[] {
    if (observation.status !== 'gap' || observation.seq === undefined) {
        return [];
    }
    const heldThrough = Math.max(previous?.lastContiguousSeq ?? 0, ...(previous?.bufferedSeqs ?? []));
    const revealed = observer === 'every-track' ? observation.missingRanges : [{ from: 1, to: observation.seq - 1 }];
    return revealed.flatMap((range) =>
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

/**
 * A timer's row id. A timer a session's last timer hands its wait to also names the fixed time it lives to, which lies
 * past the time the handing timer lives to, so it is never the handing row, though it may name the same copy; the same
 * hand-over run again writes the same row.
 */
export function toALInboundGapRenewalEffectId(payload: ALInboundGapRenewalEffect, handedUntilMs?: number): string {
    const { trackKey, range, requestNumber, message } = payload;
    const id = ['renew-gap', trackKey, range.from, range.to, requestNumber, message.msgId];
    return toALInboundEffectId(handedUntilMs === undefined ? id : [...id, handedUntilMs]);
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
 * The runs of a session's still missing `missing` its timer asks for: those a live held copy that asks for repair found
 * missing when it arrived, whichever copy armed the timer. A copy without repair never causes a request, a later copy
 * that asks for repair is asked for by the timer already running, and a sequence no arrival found missing (one a record
 * said was not this session's) is never asked for (D1109).
 */
export function computeALInboundRepairAskedRanges(
    missing: readonly ALSeqRange[],
    live: readonly Pick<ALBufferedOrderedMessageSnapshot, 'plan'>[]
): readonly ALSeqRange[] {
    const found = live.flatMap((copy) =>
        copy.plan.effective.repair.algo === 'none' ? [] : copy.plan.orderingRuntime.missingRanges
    );
    return missing.flatMap((run) => {
        const unasked = Array.from({ length: run.to - run.from + 1 }, (_, offset) => run.from + offset)
            .filter((seq) => !found.some((range) => range.from <= seq && seq <= range.to));
        return computeALOrderingMissingRanges(run.from, run.to + 1, new Set(unasked));
    });
}

/**
 * One timer per range an admitted gap reveals, toward the peer a gap NACK goes to and expiring with the arrival. An
 * arrival that planned a gap NACK arms it, and at a browser session so does every arrival held behind the gap, whether
 * or not it asks for repair, since there the timer gives the gap up. A timer that ends a hold (every timer at a browser
 * session, a held start range's at the WS server) lives at least as long as the track's ordering snapshot does from the
 * reveal, whatever the copy's own lifetime, so its last timer runs however late it is claimed and the hold always ends;
 * it names the copy without retaining it.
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
    return computeALInboundNewlyMissingRanges(read.orderingSnapshot, read.plan.orderingRuntime, read.orderingObserver)
        .map((range) => {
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
