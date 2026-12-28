import { isApiJsonObject, type ApiJsonValue } from '../../../../shared/api/api-json-value.ts';
import { isNonnegativeNumber } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';

export interface PoolLease {
    readonly kind: 'transaction' | 'reserve';
    readonly at: number;
    readonly ms: number;
}

/** The wait for a database connection that a row of an API process's pool journal tells of, if it is one. */
export function decodePoolLease(row: ApiJsonValue): PoolLease | undefined {
    if (!isApiJsonObject(row) || row.kind !== 'lease') {
        return undefined;
    }
    const { leaseKind: kind, waitedMs: ms, atEpochMs: at } = row;
    return (kind === 'transaction' || kind === 'reserve') && isNonnegativeNumber(ms) && isNonnegativeNumber(at)
        ? { kind, at, ms }
        : undefined;
}
