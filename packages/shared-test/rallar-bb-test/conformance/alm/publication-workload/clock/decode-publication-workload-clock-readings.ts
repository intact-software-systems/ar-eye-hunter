import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { RallarBlackBoxClockReading } from '../../../../clock/compute-rallar-black-box-clock-offset.ts';
import { decodeRallarBlackBoxClockReading } from '../../../../clock/decode-rallar-black-box-clock-reading.ts';
import { decodeRecord } from '../../../../runtime/decode-runtime-result-values.ts';

import type { PublicationWorkloadClock } from './validate-publication-workload-clock.ts';

/** The values of a role's two clock commands; both `undefined` for a point on its agents' own clocks. */
export interface PublicationWorkloadClockResults {
    /** The `value` of the `clock.offset` the role ran first. */
    readonly before: ApiJsonValue | undefined;
    /** The `value` of the loop of one child the role ran its second `clock.offset` in. */
    readonly after: ApiJsonValue | undefined;
}

/** An agent's clock against the API's before its window, which its stamps or ages used, and after it. */
export interface PublicationWorkloadClockReadings {
    readonly before: RallarBlackBoxClockReading;
    /** `null` where the second measurement failed, which fails no recipe. */
    readonly after: RallarBlackBoxClockReading | null;
}

/**
 * `null` for a point on its agents' own clocks. The left names the reading that a point on the API's clock lacks or
 * that cannot be read, or readings that a point on its agents' own clocks has.
 */
export function decodePublicationWorkloadClockReadings(
    results: PublicationWorkloadClockResults,
    path: string,
    clock: PublicationWorkloadClock
): Either<readonly string[], PublicationWorkloadClockReadings | null> {
    if (clock.kind === 'own') {
        return results.before === undefined && results.after === undefined
            ? Either.ofRight(null)
            : Either.ofLeft([`${path} must hold no reading: the point's agents keep their own clocks`]);
    }
    const before = decodeRallarBlackBoxClockReading(results.before);
    const after = decodeSecondReading(results.after);
    if (before === undefined || after === undefined) {
        return Either.ofLeft([
            ...(before === undefined ? [`${path}.before must be the value of the role's first clock.offset`] : []),
            ...(after === undefined ? [`${path}.after must be the value of the role's second measurement`] : [])
        ]);
    }
    return Either.ofRight({ before, after });
}

function decodeSecondReading(value: ApiJsonValue | undefined): RallarBlackBoxClockReading | null | undefined {
    const { results } = decodeRecord(value);
    const { ok, value: reading } = decodeRecord(decodeRecord(Array.isArray(results) ? results[0] : undefined).result);
    return ok === false ? null : decodeRallarBlackBoxClockReading(reading);
}
