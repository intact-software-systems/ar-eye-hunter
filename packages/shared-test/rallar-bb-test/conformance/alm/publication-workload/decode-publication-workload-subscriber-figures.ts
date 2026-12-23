import { AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS } from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { decodeBoundedHistogramOnBounds, type BoundedHistogram } from '@shared/measurement/bounded-histogram.ts';
import {
    computeBoundedHistogramQuantile,
    type BoundedHistogramQuantile
} from '@shared/measurement/compute-bounded-histogram-quantile.ts';
import { Either } from '@shared/resilience/Either.ts';

import type {
    AlmReceivedSampleAge,
    AlmReceivedSampleAgeClock
} from '../../../alm/rallar-black-box-alm-result-values.ts';
import {
    decodeFiniteNumber,
    decodeNonNegativeInteger,
    decodeRecord
} from '../../../runtime/decode-runtime-result-values.ts';

import {
    decodePublicationWorkloadClockReadings,
    type PublicationWorkloadClockReadings,
    type PublicationWorkloadClockResults
} from './clock/decode-publication-workload-clock-readings.ts';
import type { PublicationWorkloadClock } from './clock/validate-publication-workload-clock.ts';
import {
    computePublicationWorkloadDuplicateArrivals,
    type PublicationWorkloadArrival
} from './compute-publication-workload-churn-figures.ts';
import { decodePublicationWorkloadArrivals } from './decode-publication-workload-arrivals.ts';
import { PUBLICATION_WORKLOAD_SENT_AT_FIELD } from './to-publication-workload-payload.ts';

/** What one subscriber of a room left: a value is `undefined` where the command's result holds none. */
export interface PublicationWorkloadSubscriberResults {
    readonly agentId: string;
    /** The `value` of the result of the subscriber's `messages.received`, whose command named `ageFrom`. */
    readonly received: ApiJsonValue | undefined;
    /**
     * The rows of the recorder's `events.jsonl` that are this agent's frame copies, as
     * `resolvePublicationWorkloadArrivalRows` selects them: every copy the page logged and forwarded, not only those
     * the count saw.
     */
    readonly arrivals: readonly ApiJsonValue[];
    readonly clock: PublicationWorkloadClockResults;
}

export interface PublicationWorkloadSubscriberFigures {
    readonly agentId: string;
    /** Every copy the count matched. More copies than the publishers had frames stay more: nothing clips it to the plan. */
    readonly observed: number;
    /** The matched copies that gave no age; `observed` is these and the recorded samples together. */
    readonly unrecordedSamples: number;
    readonly sampleAgeMs: PublicationWorkloadSampleAge;
    /** The clock this subscriber's arrivals were put on the API's by; `null` where they are on its own. */
    readonly clock: PublicationWorkloadClockReadings | null;
    /**
     * How many of the ages stand as 0 because the clocks could not tell them from it, and how low they went; `null`
     * where the count read both ends as they are.
     */
    readonly sampleAgeClock: AlmReceivedSampleAgeClock | null;
    /** The page's logged copies beyond the first of each frame, a frame named by its sender and sequence number. */
    readonly duplicateArrivals: number;
}

/**
 * Delivered sample ages in milliseconds, of one subscriber or of several together: a subscriber's clock when its event
 * log recorded a copy, less the publisher's clock when its loop resolved that send. An age therefore holds the
 * harness's admission, the publication stage's hold, the transit, the delivery to the page's subscriber and the bridge
 * into the agent's runtime. On the agents' own clocks it holds between two machines their clock offset too; on the API's
 * it is wrong by at most the two agents' uncertainties and what either clock drifted or stepped after its reading. It
 * covers only the copies that arrived, so it is read beside
 * `observed`.
 */
export type PublicationWorkloadSampleAge = PublicationWorkloadNoSampleAge | PublicationWorkloadRecordedSampleAge;

/** No matched copy gave an age. Said outright, because a zero would read as a measured age. */
export interface PublicationWorkloadNoSampleAge {
    readonly kind: 'no-samples';
}

/** Each percentile is the bucket range of `computeBoundedHistogramQuantile`, never one value. */
export interface PublicationWorkloadRecordedSampleAge {
    readonly kind: 'recorded';
    readonly count: number;
    readonly min: number;
    readonly max: number;
    readonly p50: BoundedHistogramQuantile;
    readonly p95: BoundedHistogramQuantile;
    readonly p99: BoundedHistogramQuantile;
}

/** A subscriber's figures beside the histogram they summarise, which a delivered figure merges, and its copies. */
export interface DecodedPublicationWorkloadSubscriber {
    readonly figures: PublicationWorkloadSubscriberFigures;
    readonly ageMs: BoundedHistogram;
    readonly arrivals: readonly PublicationWorkloadArrival[];
}

/**
 * The left names every field that cannot be read, under `<path>.received` a field of the count's value and under
 * `<path>.arrivals` a row of the page's log. The log holds at least the copies the count saw, since the page forwarded
 * every copy it logged; fewer is a log that lost some, and the record refuses it. `<path>.clock` holds the readings and
 * `<path>.received.sampleAge.clock` their use, both exactly where the point's clock is the API's.
 */
export function decodePublicationWorkloadSubscriber(
    subscriber: PublicationWorkloadSubscriberResults,
    path: string,
    clock: PublicationWorkloadClock
): Either<readonly string[], DecodedPublicationWorkloadSubscriber> {
    const received = decodeReceived(subscriber.received, `${path}.received`, clock);
    const arrivals = decodePublicationWorkloadArrivals(subscriber.arrivals, `${path}.arrivals`);
    const readings = decodePublicationWorkloadClockReadings(subscriber.clock, `${path}.clock`, clock);
    if (received.right === undefined || arrivals.right === undefined || readings.right === undefined) {
        return Either.ofLeft([...(received.left ?? []), ...(arrivals.left ?? []), ...(readings.left ?? [])]);
    }
    const { observed, ageMs, unrecordedSamples, clock: sampleAgeClock } = received.right;
    if (arrivals.right.length < observed) {
        return Either.ofLeft([
            `${path}.arrivals must hold at least the ${observed} copies of ${path}.received.observed; ` +
            `it holds ${arrivals.right.length}`
        ]);
    }
    return Either.ofRight({
        figures: {
            agentId: subscriber.agentId,
            observed,
            unrecordedSamples,
            sampleAgeMs: toPublicationWorkloadSampleAge(ageMs),
            clock: readings.right,
            sampleAgeClock: sampleAgeClock ?? null,
            duplicateArrivals: computePublicationWorkloadDuplicateArrivals(arrivals.right)
        },
        ageMs,
        arrivals: arrivals.right
    });
}

export function toPublicationWorkloadSampleAge(ageMs: BoundedHistogram): PublicationWorkloadSampleAge {
    const p50 = computeBoundedHistogramQuantile(ageMs, 0.5);
    const p95 = computeBoundedHistogramQuantile(ageMs, 0.95);
    const p99 = computeBoundedHistogramQuantile(ageMs, 0.99);
    if (ageMs.min === null || ageMs.max === null || p50 === undefined || p95 === undefined || p99 === undefined) {
        return { kind: 'no-samples' };
    }
    return { kind: 'recorded', count: ageMs.count, min: ageMs.min, max: ageMs.max, p50, p95, p99 };
}

function decodeReceived(
    value: ApiJsonValue | undefined,
    path: string,
    clock: PublicationWorkloadClock
): Either<readonly string[], AlmReceivedSampleAge & Readonly<{ observed: number; }>> {
    const received = decodeRecord(value);
    const observed = decodeNonNegativeInteger(received.observed);
    const sampleAge = decodeSampleAge(received.sampleAge, `${path}.sampleAge`, clock);
    if (observed === undefined || sampleAge.right === undefined) {
        return Either.ofLeft([
            ...(observed === undefined ? [`${path}.observed must be a whole number of at least 0`] : []),
            ...(sampleAge.left ?? [])
        ]);
    }
    const { ageMs, unrecordedSamples } = sampleAge.right;
    return ageMs.count + unrecordedSamples === observed
        ? Either.ofRight({ ...sampleAge.right, observed })
        : Either.ofLeft([
            `${path}.observed must be ${path}.sampleAge.ageMs.count and ${path}.sampleAge.unrecordedSamples together`
        ]);
}

/** An age read from another payload field than the family's send stamp is not the family's delivered age. */
function decodeSampleAge(
    value: unknown,
    path: string,
    pointClock: PublicationWorkloadClock
): Either<readonly string[], AlmReceivedSampleAge> {
    if (!isApiJsonObject(value)) {
        return Either.ofLeft([`${path} must be an object: the count named no ageFrom`]);
    }
    const ageMs = decodeBoundedHistogramOnBounds(value.ageMs, `${path}.ageMs`, AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS);
    const unrecordedSamples = decodeNonNegativeInteger(value.unrecordedSamples);
    const clock = decodeSampleAgeClock(value.clock);
    const issues = [
        ...(value.from === PUBLICATION_WORKLOAD_SENT_AT_FIELD
            ? []
            : [`${path}.from must be ${PUBLICATION_WORKLOAD_SENT_AT_FIELD}, the field of the family's send stamp`]),
        ...(ageMs.left ?? []),
        ...(unrecordedSamples === undefined ? [`${path}.unrecordedSamples must be a whole number of at least 0`] : []),
        ...validateSampleAgeClock(value.clock, `${path}.clock`, pointClock)
    ];
    if (issues.length > 0 || ageMs.right === undefined || unrecordedSamples === undefined) {
        return Either.ofLeft(issues);
    }
    return Either.ofRight({
        from: PUBLICATION_WORKLOAD_SENT_AT_FIELD,
        ageMs: ageMs.right,
        unrecordedSamples,
        ...(clock === undefined ? {} : { clock })
    });
}

/** An age on a clock the point did not name is not the point's age. */
function validateSampleAgeClock(
    value: ApiJsonValue | undefined,
    path: string,
    pointClock: PublicationWorkloadClock
): readonly string[] {
    if (pointClock.kind === 'own') {
        return value === undefined ? [] : [`${path} must be absent: the point's agents keep their own clocks`];
    }
    return decodeSampleAgeClock(value) === undefined
        ? [`${path} must state the toleranceMs, zeroedSamples and lowestAgeMs of ages on the API's clock`]
        : [];
}

function decodeSampleAgeClock(value: ApiJsonValue | undefined): AlmReceivedSampleAgeClock | undefined {
    const record = decodeRecord(value);
    const toleranceMs = decodeNonNegativeInteger(record.toleranceMs);
    const zeroedSamples = decodeNonNegativeInteger(record.zeroedSamples);
    const lowestAgeMs = record.lowestAgeMs === null ? null : decodeFiniteNumber(record.lowestAgeMs);
    return toleranceMs === undefined || zeroedSamples === undefined || lowestAgeMs === undefined
        ? undefined
        : { toleranceMs, zeroedSamples, lowestAgeMs };
}
