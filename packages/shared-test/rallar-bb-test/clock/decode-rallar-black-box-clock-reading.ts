import { decodeFiniteNumber, decodeNonNegativeInteger, decodeRecord } from '../runtime/decode-runtime-result-values.ts';

import type { RallarBlackBoxClockReading } from './compute-rallar-black-box-clock-offset.ts';

/** The reading a `clock.offset` returned as its value; `undefined` where the value is none. */
export function decodeRallarBlackBoxClockReading(value: unknown): RallarBlackBoxClockReading | undefined {
    const record = decodeRecord(value);
    const offsetMs = decodeFiniteNumber(record.offsetMs);
    const uncertaintyMs = decodeNonNegativeInteger(record.uncertaintyMs);
    const measuredAtEpochMs = decodeFiniteNumber(record.measuredAtEpochMs);
    return record.reference !== 'api-time' || offsetMs === undefined || uncertaintyMs === undefined ||
            measuredAtEpochMs === undefined
        ? undefined
        : { offsetMs, uncertaintyMs, measuredAtEpochMs };
}
