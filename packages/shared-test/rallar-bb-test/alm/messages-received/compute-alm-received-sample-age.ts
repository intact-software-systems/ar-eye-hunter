import { AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS } from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';
import { assertBoundedHistogram } from '@shared/measurement/assert-bounded-histogram.ts';
import { computeBoundedHistogramRecorded } from '@shared/measurement/bounded-histogram.ts';

import {
    RALLAR_BLACK_BOX_CLOCK_OFFSET_MAX_UNCERTAINTY_MS,
    type RallarBlackBoxClockReading
} from '../../clock/compute-rallar-black-box-clock-offset.ts';
import { isJsonRecordValue } from '../../schema/json-schema-validation.ts';
import type { AlmReceivedSampleAge, AlmReceivedSampleAgeClock } from '../rallar-black-box-alm-result-values.ts';

import type { AlmMatchingArrival } from './observe-alm-matching-messages.ts';

/** The ages as the histogram takes them, and what `clockFrom` adds to the reading; `undefined` without it. */
interface ReferencedAges {
    readonly agesMs: readonly number[];
    readonly clock: AlmReceivedSampleAgeClock | undefined;
}

/**
 * A copy whose payload holds no number at `from` has no age, and one stamped after it arrived a negative one: the
 * histogram refuses both, so each is counted as unrecorded instead of being clamped into a bucket. `clock` is the
 * agent's measured clock where the stamp is on the API's, `undefined` where both ends are read as they are.
 */
export function computeAlmReceivedSampleAge(
    arrivals: readonly AlmMatchingArrival[],
    from: string,
    clock: RallarBlackBoxClockReading | undefined
): AlmReceivedSampleAge {
    const agesMs = arrivals.map(({ atEpochMs, copy }) => {
        const sentAtEpochMs = isJsonRecordValue(copy.payload) ? copy.payload[from] : undefined;
        return typeof sentAtEpochMs === 'number' ? atEpochMs - sentAtEpochMs : Number.NaN;
    });
    const referenced = clock === undefined ? { agesMs, clock: undefined } : toReferencedAges(agesMs, clock);
    const recorded = computeBoundedHistogramRecorded(
        assertBoundedHistogram(AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS, 'AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS'),
        referenced.agesMs
    );
    return {
        from,
        ageMs: recorded.histogram,
        unrecordedSamples: recorded.unrecordedSamples,
        ...(referenced.clock === undefined ? {} : { clock: referenced.clock })
    };
}

/**
 * No copy arrives before it is sent, so on one clock an age is below zero by no more than the two agents' offsets are
 * wrong: this agent's uncertainty, which it knows, and the sender's, of which it knows the bound. Such an age is read as
 * 0 and counted. One further below is no measurement error and stays negative, for the histogram to refuse.
 */
function toReferencedAges(
    ownAgesMs: readonly number[],
    { offsetMs, uncertaintyMs }: RallarBlackBoxClockReading
): ReferencedAges {
    const toleranceMs = uncertaintyMs + RALLAR_BLACK_BOX_CLOCK_OFFSET_MAX_UNCERTAINTY_MS;
    const agesMs = ownAgesMs.map((ageMs) => ageMs + offsetMs);
    const isZeroed = (ageMs: number): boolean => ageMs < 0 && ageMs >= -toleranceMs;
    const statedAgesMs = agesMs.filter(Number.isFinite);
    return {
        agesMs: agesMs.map((ageMs) => isZeroed(ageMs) ? 0 : ageMs),
        clock: {
            toleranceMs,
            zeroedSamples: agesMs.filter(isZeroed).length,
            lowestAgeMs: statedAgesMs.length === 0
                ? null
                : statedAgesMs.reduce((lowest, ageMs) => Math.min(lowest, ageMs))
        }
    };
}
