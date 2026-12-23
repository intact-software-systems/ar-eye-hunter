import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import { decodeFiniteNumber, decodeRecord } from '../../../runtime/decode-runtime-result-values.ts';

import type { PublicationWorkloadClock } from './clock/validate-publication-workload-clock.ts';
import {
    computePublicationWorkloadChurnerSplit,
    type PublicationWorkloadChurnCycleTimes,
    type PublicationWorkloadChurnerSplit,
    type PublicationWorkloadSend
} from './compute-publication-workload-churn-figures.ts';
import {
    decodePublicationWorkloadSubscriber,
    toPublicationWorkloadSampleAge,
    type DecodedPublicationWorkloadSubscriber,
    type PublicationWorkloadSampleAge,
    type PublicationWorkloadSubscriberFigures,
    type PublicationWorkloadSubscriberResults
} from './decode-publication-workload-subscriber-figures.ts';

/** What one churning subscriber left: a subscriber's results, and the results that time each of its cycles. */
export interface PublicationWorkloadChurnerResults extends PublicationWorkloadSubscriberResults {
    /** One entry per cycle of the point's churn, in order. */
    readonly cycles: readonly PublicationWorkloadChurnerCycleResults[];
}

/** Whole command results, as `results.jsonl` keeps them: their start and end are what a cycle is timed by. */
export interface PublicationWorkloadChurnerCycleResults {
    /** The cycle's close, or its unsubscribe. */
    readonly leave: ApiJsonValue | undefined;
    /** The cycle's connect, or its subscribe. */
    readonly rejoin: ApiJsonValue | undefined;
    /** The cycle's accepted-layout gate, or its subscribe again: the command whose end makes the churner back. */
    readonly ready: ApiJsonValue | undefined;
}

export interface PublicationWorkloadChurnerFigures extends PublicationWorkloadSubscriberFigures {
    readonly churn: PublicationWorkloadChurnFigures;
}

/** The split of `computePublicationWorkloadChurnerSplit`, its owed ages read as the family's sample age. */
export interface PublicationWorkloadChurnFigures extends Omit<PublicationWorkloadChurnerSplit, 'owedAgeMs'> {
    /** The age of each owed frame's first copy: the log's clock less the start of the frame's loop child. */
    readonly owedSampleAgeMs: PublicationWorkloadSampleAge;
    /** The owed copies that gave no age: a loop child's start later than the log's clock. */
    readonly owedUnrecordedSamples: number;
}

/** What the churner's room states: every frame its publishers' loops submitted, and the sequence numbers it loses. */
export interface PublicationWorkloadChurnerRoom {
    readonly sends: readonly PublicationWorkloadSend[];
    readonly lostSequenceNumbers: readonly number[];
    /** The point's cycles; `undefined` where the point's churn breaks its bounds, which then holds no count to it. */
    readonly cycleCount: number | undefined;
    readonly clock: PublicationWorkloadClock;
}

export interface DecodedPublicationWorkloadChurner extends Omit<DecodedPublicationWorkloadSubscriber, 'figures'> {
    readonly figures: PublicationWorkloadChurnerFigures;
}

/**
 * The left names every field that cannot be read: a subscriber's, then at `<path>.cycles` another number of cycles
 * than the point's, under `<path>.cycles[k]` a time a result lacks, or at `<path>.cycles[k]` a cycle whose times are
 * out of order.
 */
export function decodePublicationWorkloadChurner(
    churner: PublicationWorkloadChurnerResults,
    path: string,
    room: PublicationWorkloadChurnerRoom
): Either<readonly string[], DecodedPublicationWorkloadChurner> {
    const subscriber = decodePublicationWorkloadSubscriber(churner, path, room.clock);
    const cycles = decodeCycles(churner.cycles, `${path}.cycles`, room.cycleCount);
    if (subscriber.right === undefined || cycles.right === undefined) {
        return Either.ofLeft([...(subscriber.left ?? []), ...(cycles.left ?? [])]);
    }
    const split = computePublicationWorkloadChurnerSplit({
        sends: room.sends,
        arrivals: subscriber.right.arrivals,
        cycles: cycles.right,
        lostSequenceNumbers: room.lostSequenceNumbers
    });
    const { owedAgeMs, ...counts } = split;
    return Either.ofRight({
        ...subscriber.right,
        figures: {
            ...subscriber.right.figures,
            churn: {
                ...counts,
                owedSampleAgeMs: toPublicationWorkloadSampleAge(owedAgeMs.histogram),
                owedUnrecordedSamples: owedAgeMs.unrecordedSamples
            }
        }
    });
}

function decodeCycles(
    cycles: readonly PublicationWorkloadChurnerCycleResults[],
    path: string,
    cycleCount: number | undefined
): Either<readonly string[], readonly PublicationWorkloadChurnCycleTimes[]> {
    if (cycleCount !== undefined && cycles.length !== cycleCount) {
        return Either.ofLeft([
            `${path} must hold ${cycleCount} cycles, one per cycle of the point; it holds ${cycles.length}`
        ]);
    }
    const decoded = cycles.map((cycle, index) => decodeCycle(cycle, `${path}[${index}]`));
    const times = EitherCollectors.toListFoldRights(decoded);
    const issues = [
        ...EitherCollectors.toListFoldLefts(decoded).flat(),
        ...times.flatMap((cycle, index) =>
            isCycleInOrder(cycle, times[index - 1])
                ? []
                : [`${path}[${index}] must leave, rejoin and turn ready in that order, after the cycle before it`]
        )
    ];
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(times);
}

function decodeCycle(
    cycle: PublicationWorkloadChurnerCycleResults,
    path: string
): Either<readonly string[], PublicationWorkloadChurnCycleTimes> {
    const leftAtEpochMs = decodeFiniteNumber(decodeRecord(cycle.leave).startedAtEpochMs);
    const leftEndedAtEpochMs = decodeFiniteNumber(decodeRecord(cycle.leave).endedAtEpochMs);
    const rejoinStartedAtEpochMs = decodeFiniteNumber(decodeRecord(cycle.rejoin).startedAtEpochMs);
    const readyAtEpochMs = decodeFiniteNumber(decodeRecord(cycle.ready).endedAtEpochMs);
    if (
        leftAtEpochMs === undefined || leftEndedAtEpochMs === undefined || rejoinStartedAtEpochMs === undefined ||
        readyAtEpochMs === undefined
    ) {
        return Either.ofLeft([
            ...(leftAtEpochMs === undefined ? [`${path}.leave.startedAtEpochMs must be a finite number`] : []),
            ...(leftEndedAtEpochMs === undefined ? [`${path}.leave.endedAtEpochMs must be a finite number`] : []),
            ...(rejoinStartedAtEpochMs === undefined
                ? [`${path}.rejoin.startedAtEpochMs must be a finite number`]
                : []),
            ...(readyAtEpochMs === undefined ? [`${path}.ready.endedAtEpochMs must be a finite number`] : [])
        ]);
    }
    return Either.ofRight({ leftAtEpochMs, leftEndedAtEpochMs, rejoinStartedAtEpochMs, readyAtEpochMs });
}

function isCycleInOrder(
    cycle: PublicationWorkloadChurnCycleTimes,
    previous: PublicationWorkloadChurnCycleTimes | undefined
): boolean {
    return (previous === undefined || previous.readyAtEpochMs <= cycle.leftAtEpochMs) &&
        cycle.leftAtEpochMs <= cycle.leftEndedAtEpochMs && cycle.leftEndedAtEpochMs <= cycle.rejoinStartedAtEpochMs &&
        cycle.rejoinStartedAtEpochMs <= cycle.readyAtEpochMs;
}
