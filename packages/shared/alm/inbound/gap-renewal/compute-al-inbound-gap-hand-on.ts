import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import { AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER } from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import type { ALBufferedOrderedMessageSnapshot } from '../../al-runtime-state-snapshots.ts';
import { computeALOrderingMissingRanges } from '../../compute-al-ordering-observation.ts';
import { computeALInboundWaitedSeq } from '../admission/al-inbound-delivery-progress.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundGapRenewalEffect } from '../al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import { computeALInboundWorkEntry, type ALInboundDurableEffectWrite } from '../al-inbound-work-entry.ts';
import {
    computeALGapRenewalDelayMs,
    computeALInboundStillMissingRanges,
    toALInboundGapRenewalEffectId,
    toALInboundWorkEntryDueAt
} from './compute-al-inbound-gap-renewal.ts';
import type { ALInboundLiveGapTimer } from './read-al-inbound-live-gap-timers.ts';

export interface ToALInboundUntimedRunRowsInput {
    readonly namespace: string;
    /** The timer each first timer copies its track and audience from, and its message when no live copy is behind. */
    readonly payload: ALInboundGapRenewalEffect;
    readonly carrier: ALDeliveryCarrier;
    readonly untimed: readonly ALSeqRange[];
    readonly buffered: readonly ALBufferedOrderedMessageSnapshot[];
    readonly orderingTrackTtlMs: number;
    readonly stretch: number;
    readonly nowMs: number;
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

/** Whether a live timer has run, or is running, its last request: the gap it covers may be given up now. */
export function isALInboundGapTimerPastLast(timer: ALInboundLiveGapTimer, stretch: number): boolean {
    return timer.due && computeALGapRenewalDelayMs(timer.payload.requestNumber + 1, stretch) === undefined;
}

/** Whether a live copy's record steps over `seq`: the sender said it is another page's, so it is not missing here. */
export function isALInboundSeqSteppedOver(
    seq: number,
    live: readonly Pick<ALBufferedOrderedMessageSnapshot, 'seq' | 'plan'>[]
): boolean {
    return live.some((copy) => computeALInboundWaitedSeq(copy.plan.orderingRuntime, copy.seq) < seq && seq < copy.seq);
}

/** The runs of `missing` that none of `timed` covers and no live copy's record steps over. */
export function computeALInboundUntimedRanges(
    missing: readonly ALSeqRange[],
    timed: readonly ALSeqRange[],
    live: readonly Pick<ALBufferedOrderedMessageSnapshot, 'seq' | 'plan'>[]
): readonly ALSeqRange[] {
    return missing.flatMap((run) => {
        const covered = new Set<number>();
        for (let seq = run.from; seq <= run.to; seq += 1) {
            if (timed.some((range) => range.from <= seq && range.to >= seq) || isALInboundSeqSteppedOver(seq, live)) {
                covered.add(seq);
            }
        }
        return computeALOrderingMissingRanges(run.from, run.to + 1, covered);
    });
}

/**
 * A first timer over each untimed run, due as an arrival's first. It names the lowest live copy held behind the run, or
 * with none the message `payload` names, only as the copy its requests name: the timer reads the track by its key.
 */
export function toALInboundUntimedRunRows(
    input: ToALInboundUntimedRunRowsInput
): readonly ALInboundDurableEffectWrite[] {
    const dueAtMs = input.nowMs + computeALGapRenewalDelayMs(AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER, input.stretch)!;
    return input.untimed.map((range) => {
        const behind = input.buffered.filter((copy) =>
            copy.seq > range.to
        ).sort((left, right) => left.seq - right.seq)[0];
        const first: ALInboundGapRenewalEffect = {
            ...input.payload,
            range,
            requestNumber: AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
            ...(behind === undefined ? {} : {
                message: toALInboundMessageReference(behind.msg),
                traceId: behind.msg.id.traceId
            })
        };
        const row = computeALInboundWorkEntry({
            namespace: input.namespace,
            effectId: toALInboundGapRenewalEffectId(first),
            payload: first,
            observedAtMs: input.nowMs,
            expireAtTimestamp: input.nowMs + input.orderingTrackTtlMs,
            carrier: input.carrier,
            signsForRecipient: false
        });
        return toALInboundWorkEntryDueAt(row, dueAtMs);
    });
}
