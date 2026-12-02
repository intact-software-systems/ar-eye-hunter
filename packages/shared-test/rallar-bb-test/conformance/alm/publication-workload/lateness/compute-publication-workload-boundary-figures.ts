import { AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS } from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';
import { assertBoundedHistogram } from '@shared/measurement/assert-bounded-histogram.ts';
import { computeBoundedHistogramRecorded } from '@shared/measurement/bounded-histogram.ts';
import { computeNumberExtrema } from '@shared/measurement/compute-number-extrema.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    toPublicationWorkloadSampleAge,
    type PublicationWorkloadSampleAge
} from '../decode-publication-workload-subscriber-figures.ts';
import type {
    PublicationWorkloadLaneEvents,
    PublicationWorkloadOpportunity
} from './decode-publication-workload-lane-events.ts';

/**
 * When a publisher's stage ran its lane's opportunities against when each was due, read from its page's diagnostics in
 * time order. The record judges none of it.
 */
export interface PublicationWorkloadBoundaryFigures {
    /** The lane's opportunities that held a value: an opportunity that found none writes no event. */
    readonly opportunities: number;
    /** Their `selected` added: the values the opportunities handed on, which the stage counts `admitted`. */
    readonly selectedFrames: number;
    /**
     * The opportunities a stage whose boundaries sat on the cadence's grid from the first staged value would have run
     * for the same staged times: the distinct `ceil((stagedAtMs - firstStagedAtMs) / cadenceMs)`.
     */
    readonly gridOpportunities: number;
    /**
     * Each opportunity's lateness, its time less its due time, on the family's age bounds. An opportunity that ran
     * early has a negative lateness, is counted in `shortIntervals`, and is left out of this histogram.
     */
    readonly latenessMs: PublicationWorkloadSampleAge;
    /** Every opportunity's lateness added: the time the lane's boundaries drifted from where each was due. */
    readonly accumulatedLatenessMs: number;
    /** The lateness of each opportunity, in time order. */
    readonly boundaryLatenessMs: readonly number[];
    /** Opportunities less than one cadence after the one before: the stage sent above its cadence there. */
    readonly shortIntervals: number;
    readonly envelopeBytes: PublicationWorkloadEnvelopeBytes;
    readonly firstOpportunityAtMs: number;
    readonly lastOpportunityAtMs: number;
}

/**
 * The envelope bytes an opportunity charged per value it selected, `bytes / selected`, over the opportunities that
 * selected one or more. Said outright where none did, because a zero would read as a measured size.
 */
export type PublicationWorkloadEnvelopeBytes =
    | PublicationWorkloadNoEnvelopeBytes
    | PublicationWorkloadRecordedEnvelopeBytes;

export interface PublicationWorkloadNoEnvelopeBytes {
    readonly kind: 'no-samples';
}

export interface PublicationWorkloadRecordedEnvelopeBytes {
    readonly kind: 'recorded';
    readonly min: number;
    readonly max: number;
}

/**
 * The left says the lane holds no opportunity, or an opportunity and no staged value. The first opportunity is due at
 * the first staged time. Opportunity `k` is due one cadence after opportunity `k - 1`, or later at the oldest value
 * staged after `k - 1` and by `k` where `k - 1` deferred nothing: a lane that `k - 1` emptied opens at once when a value
 * is staged after its next boundary. A value staged in the millisecond `k - 1` ran is taken as staged before it: an
 * idle lane opens in the millisecond its value is staged, and `k - 1` selected that value; one staged after `k - 1`
 * in that millisecond lies before the boundary and leaves `k` due there.
 */
export function computePublicationWorkloadBoundaryFigures(
    events: PublicationWorkloadLaneEvents,
    cadenceMs: number
): Either<string, PublicationWorkloadBoundaryFigures> {
    const { opportunities, stagedAtMs } = events;
    if (opportunities.length === 0 || stagedAtMs.length === 0) {
        return Either.ofLeft(
            opportunities.length === 0
                ? 'must hold an opportunity of the publisher\'s lane: its page logged none'
                : 'must hold a staged value of the publisher\'s lane: its page logged opportunities and no staging'
        );
    }
    const boundaryLatenessMs = opportunities.map((opportunity, index) =>
        opportunity.atMs - computeDueAtMs({ opportunities, stagedAtMs, cadenceMs, index })
    );
    return Either.ofRight({
        opportunities: opportunities.length,
        selectedFrames: opportunities.reduce((total, { selected }) => total + selected, 0),
        gridOpportunities: computeGridOpportunities(stagedAtMs, cadenceMs),
        latenessMs: toPublicationWorkloadSampleAge(
            computeBoundedHistogramRecorded(
                assertBoundedHistogram(AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS, 'AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS'),
                boundaryLatenessMs
            ).histogram
        ),
        accumulatedLatenessMs: boundaryLatenessMs.reduce((total, latenessMs) => total + latenessMs, 0),
        boundaryLatenessMs,
        shortIntervals: opportunities.filter((opportunity, index) =>
            index > 0 && opportunity.atMs - opportunities[index - 1].atMs < cadenceMs
        ).length,
        envelopeBytes: computeEnvelopeBytes(opportunities),
        firstOpportunityAtMs: opportunities[0].atMs,
        lastOpportunityAtMs: opportunities[opportunities.length - 1].atMs
    });
}

/** One opportunity of the lane's time-ordered events, beside the cadence it is due on. */
interface DueOpportunity {
    readonly opportunities: readonly PublicationWorkloadOpportunity[];
    readonly stagedAtMs: readonly number[];
    readonly cadenceMs: number;
    readonly index: number;
}

function computeDueAtMs({ opportunities, stagedAtMs, cadenceMs, index }: DueOpportunity): number {
    if (index === 0) {
        return stagedAtMs[0];
    }
    const previous = opportunities[index - 1];
    const boundaryAtMs = previous.atMs + cadenceMs;
    const oldestStagedAtMs = previous.deferred > 0
        ? undefined
        : stagedAtMs.find((atMs) => atMs > previous.atMs && atMs <= opportunities[index].atMs);
    return oldestStagedAtMs === undefined ? boundaryAtMs : Math.max(boundaryAtMs, oldestStagedAtMs);
}

function computeGridOpportunities(stagedAtMs: readonly number[], cadenceMs: number): number {
    return new Set(stagedAtMs.map((atMs) => Math.ceil((atMs - stagedAtMs[0]) / cadenceMs))).size;
}

function computeEnvelopeBytes(
    opportunities: readonly PublicationWorkloadOpportunity[]
): PublicationWorkloadEnvelopeBytes {
    const extrema = computeNumberExtrema(
        opportunities.filter(({ selected }) => selected > 0).map(({ bytes, selected }) => bytes / selected)
    );
    return extrema === undefined ? { kind: 'no-samples' } : { kind: 'recorded', ...extrema };
}
