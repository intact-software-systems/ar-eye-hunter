import { computeNumberExtrema } from '@shared/measurement/compute-number-extrema.ts';

import type { AlmSevereTimeSpan } from './alm-severe-run-record.ts';
import type { AlmSevereDelivery, AlmSevereMissingTrace } from './compute-alm-severe-deliveries.ts';
import { isInAlmSevereSpan } from './compute-alm-severe-slots.ts';

/**
 * The missing messages of one row, each in the one part its trace names, so the parts sum to the count. A part says how
 * far a message got by the pages' logs, and none says what stopped it: a datagram the network lost is sent again by
 * the channel itself, which no page logs.
 */
export interface AlmSevereMissingMeasure {
    readonly count: number;
    /** The sender's page never took the message in. */
    readonly neverAdmitted: AlmSevereMissingPart;
    /** The receiver's page refused the message; one entry per reason, in the order of the messages. */
    readonly refused: readonly AlmSevereRefusedPart[];
    /** The receiver's page took the message in and did not hand it over. */
    readonly keptBack: AlmSevereMissingPart;
    /** The sender's page took the message in, and the receiver's page logged nothing of it. */
    readonly noTrace: AlmSevereMissingPart;
}

/**
 * By send time alone: a message still on its way when a stall began was sent outside it. The messages in neither of the
 * two stall counts were sent after a stall had ended.
 */
export interface AlmSevereMissingPart {
    readonly count: number;
    readonly sentDuringStall: number;
    readonly sentBeforeAnyStall: number;
    /** Of those sent after a stall had ended: the longest any was sent after the last one did. */
    readonly longestSinceStallMs: number | 'nothing-to-count';
}

/** A page judges a deadline by its estimate of the server's clock, so it can refuse a message before it by this one. */
export interface AlmSevereRefusedPart extends AlmSevereMissingPart {
    readonly reason: string;
    readonly beforeDeadline: number;
    readonly longestBeforeDeadlineMs: number | 'nothing-to-count';
}

interface MissingDelivery {
    readonly sentAtEpochMs: number;
    readonly trace: AlmSevereMissingTrace;
}

export function computeAlmSevereMissingMeasure(
    deliveries: readonly AlmSevereDelivery[],
    stalls: readonly AlmSevereTimeSpan[]
): AlmSevereMissingMeasure {
    const missing = deliveries.flatMap(({ sentAtEpochMs, fate }): readonly MissingDelivery[] =>
        fate.kind === 'missing' ? [{ sentAtEpochMs, trace: fate.trace }] : []
    );
    const computePart = (kind: AlmSevereMissingTrace['kind']): AlmSevereMissingPart =>
        computeMissingPart(missing.filter(({ trace }) => trace.kind === kind), stalls);
    return {
        count: missing.length,
        neverAdmitted: computePart('never-admitted'),
        refused: computeRefusedParts(missing, stalls),
        keptBack: computePart('kept-back'),
        noTrace: computePart('no-trace')
    };
}

function computeRefusedParts(
    missing: readonly MissingDelivery[],
    stalls: readonly AlmSevereTimeSpan[]
): readonly AlmSevereRefusedPart[] {
    const refused = missing.flatMap(({ sentAtEpochMs, trace }) =>
        trace.kind === 'refused' ? [{ sentAtEpochMs, trace }] : []
    );
    return [...Map.groupBy(refused, ({ trace }) => trace.reason)].map(([reason, ofReason]) => {
        const early = ofReason.map(({ trace }) => trace.beforeDeadlineMs).filter((leadMs) => leadMs > 0);
        return {
            reason,
            ...computeMissingPart(ofReason, stalls),
            beforeDeadline: early.length,
            longestBeforeDeadlineMs: computeNumberExtrema(early)?.max ?? 'nothing-to-count'
        };
    });
}

function computeMissingPart(
    missing: readonly MissingDelivery[],
    stalls: readonly AlmSevereTimeSpan[]
): AlmSevereMissingPart {
    const isDuringStall = ({ sentAtEpochMs }: MissingDelivery): boolean =>
        stalls.some((stall) => isInAlmSevereSpan(sentAtEpochMs, stall));
    const outside = missing.filter((delivery) => !isDuringStall(delivery));
    const sinceStallMs = outside.flatMap(({ sentAtEpochMs }) => {
        const last = stalls.findLast(({ endsAtEpochMs }) => endsAtEpochMs <= sentAtEpochMs);
        return last === undefined ? [] : [sentAtEpochMs - last.endsAtEpochMs];
    });
    return {
        count: missing.length,
        sentDuringStall: missing.length - outside.length,
        sentBeforeAnyStall: outside.length - sinceStallMs.length,
        longestSinceStallMs: computeNumberExtrema(sinceStallMs)?.max ?? 'nothing-to-count'
    };
}
