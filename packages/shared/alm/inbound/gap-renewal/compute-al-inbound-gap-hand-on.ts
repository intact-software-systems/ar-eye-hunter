import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import { AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER } from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import type { ALBufferedOrderedMessageSnapshot } from '../../al-runtime-state-snapshots.ts';
import { computeALOrderingMissingRanges } from '../../compute-al-ordering-observation.ts';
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
    /** The filled timer handing on; each first timer copies its track and audience. */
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

/** A live timer of the gap's lowest run that is due and whose next request would be past the last: its hold ends. */
export function resolveALInboundDueLastGapTimer(
    timers: readonly ALInboundLiveGapTimer[],
    lowest: ALSeqRange,
    stretch: number
): ALInboundLiveGapTimer | undefined {
    return timers.find((timer) =>
        timer.due && timer.payload.range.from <= lowest.to && timer.payload.range.to >= lowest.from &&
        computeALGapRenewalDelayMs(timer.payload.requestNumber + 1, stretch) === undefined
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

/** A first timer over each untimed run, named for the lowest live copy held behind it, due as an arrival's first. */
export function toALInboundUntimedRunRows(
    input: ToALInboundUntimedRunRowsInput
): readonly ALInboundDurableEffectWrite[] {
    const dueAtMs = input.nowMs + computeALGapRenewalDelayMs(AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER, input.stretch)!;
    return input.untimed.flatMap((range) => {
        const behind = input.buffered.filter((copy) =>
            copy.seq > range.to
        ).sort((left, right) => left.seq - right.seq)[0];
        if (behind === undefined) {
            return [];
        }
        const first: ALInboundGapRenewalEffect = {
            ...input.payload,
            range,
            requestNumber: AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER,
            message: toALInboundMessageReference(behind.msg),
            traceId: behind.msg.id.traceId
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
        return [toALInboundWorkEntryDueAt(row, dueAtMs)];
    });
}
