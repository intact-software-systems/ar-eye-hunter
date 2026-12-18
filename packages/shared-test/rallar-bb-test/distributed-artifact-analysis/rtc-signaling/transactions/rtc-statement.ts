import { isApiJsonObject, type ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';

import { isNonnegativeNumber } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isOneOf } from '../../artifact-json-value-guards.ts';

export const rtcStatementOperations = [
    'begin',
    'commit',
    'rollback',
    'plan-custom',
    'plan-default',
    'state-insert',
    'state-update',
    'state-delete',
    'state-guard',
    'work-lock',
    'work-insert',
    'work-update',
    'unknown'
] as const;

export interface RtcStatement {
    readonly operation: typeof rtcStatementOperations[number];
    readonly queuedMs: number;
    readonly sentMs: number;
    readonly firstByteMs: number;
    readonly completeMs: number;
}

export function decodeRtcStatements(
    value: ApiJsonValue | undefined,
    count: number,
    heldMs: number
): readonly RtcStatement[] | null | undefined {
    if (value === null) {
        return null;
    }
    if (!Array.isArray(value) || !value.length || value.length !== count) {
        return;
    }
    const result: RtcStatement[] = [];
    for (const entry of value) {
        if (!isApiJsonObject(entry)) {
            return;
        }
        const { operation, queuedMs, sentMs, firstByteMs, completeMs } = entry;
        if (
            !isOneOf(operation, rtcStatementOperations) || !isNonnegativeNumber(queuedMs) ||
            !isNonnegativeNumber(sentMs) || !isNonnegativeNumber(firstByteMs) || !isNonnegativeNumber(completeMs) ||
            queuedMs > sentMs || sentMs > firstByteMs || firstByteMs > completeMs || completeMs > heldMs
        ) {
            return;
        }
        result.push({ operation, queuedMs, sentMs, firstByteMs, completeMs });
    }
    return result.sort((a, b) => a.queuedMs - b.queuedMs);
}
