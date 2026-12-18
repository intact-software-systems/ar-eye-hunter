import type { JsonComparisonObject, JsonValue } from '../../../../json-compare/compare-json-values.ts';
import {
    isClosedRecord,
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import { isJsonObject } from '../decode-mixed-rtc-evidence.ts';
import type { DurationSummary } from './compute-duration-summary.ts';
import type { FleetTiming } from './compute-fleet-timing.ts';

export function decodeFleetTiming(value: JsonValue | undefined, planned: number): FleetTiming | undefined {
    if (!isJsonObject(value) || !isClosedRecord(value, ['connectionMs', 'layoutMs', 'deliveryMs'])) {
        return undefined;
    }
    const { connectionMs, layoutMs, deliveryMs } = value;
    if (
        !isDurationSummary(connectionMs, planned) || !isDurationSummary(layoutMs, connectionMs.measured) ||
        !isDurationSummary(deliveryMs, layoutMs.measured)
    ) {
        return undefined;
    }
    return { connectionMs, layoutMs, deliveryMs };
}

function isDurationSummary(
    value: JsonValue | undefined,
    limit: number
): value is DurationSummary & JsonComparisonObject {
    if (
        !isJsonObject(value) || !isClosedRecord(value, ['measured', 'median', 'p95', 'max']) ||
        !isNonnegativeInteger(value.measured) || value.measured > limit
    ) {
        return false;
    }
    const { measured, median, p95, max } = value;
    if (measured === 0) {
        return median === null && p95 === null && max === null;
    }
    return isNonnegativeNumber(median) && isNonnegativeInteger(p95) && isNonnegativeInteger(max) && median <= p95 &&
        p95 <= max;
}
