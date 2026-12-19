import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { toWaitCountBound } from '../../black-box-runner/expectations/wait-count-bound.ts';
import type {
    RallarBlackBoxTestCommandOutcome,
    RallarBlackBoxTestRuntimeStatus,
    RallarBlackBoxTestWaitCommand,
    RallarBlackBoxTestWaitResultValue
} from '../rallar-black-box-test-contracts.ts';

export const RALLAR_BLACK_BOX_WAIT_COUNT_MISMATCHED = 'RALLAR_BLACK_BOX_WAIT_COUNT_MISMATCHED';

export interface WaitCountJudgement {
    readonly command:
        & RallarBlackBoxTestWaitCommand
        & Readonly<{ count: NonNullable<RallarBlackBoxTestWaitCommand['count']>; }>;
    /** The matching events the wait's history held when its window closed. */
    readonly matchedCount: number;
    readonly nextStatus: RallarBlackBoxTestRuntimeStatus;
}

/**
 * A counting wait's verdict once its window closed: the matching events number its count, or fall in its range. A
 * count that names no bound is refused, as the WS and RTC waits refuse it, since an unbounded range asserts nothing.
 */
export function toWaitCountOutcome(
    { command, matchedCount, nextStatus }: WaitCountJudgement
): RallarBlackBoxTestCommandOutcome {
    const bound = toWaitCountBound(command.count as ApiJsonValue);
    if (bound === undefined) {
        return toWaitCountFailure(command, {
            code: 'RALLAR_BLACK_BOX_WAIT_INVALID',
            message: 'Wait count must be a non-negative integer or {min,max}.',
            matchedCount: undefined
        });
    }
    return matchedCount >= bound.min && matchedCount <= bound.max
        ? {
            status: 'ok',
            value: { matched: true, count: matchedCount } satisfies RallarBlackBoxTestWaitResultValue,
            nextStatus
        }
        : toWaitCountFailure(command, {
            code: RALLAR_BLACK_BOX_WAIT_COUNT_MISMATCHED,
            message:
                'Wait count did not match: the matching runtime events fell outside the count when the window closed.',
            matchedCount
        });
}

interface WaitCountFailure {
    readonly code: string;
    readonly message: string;
    readonly matchedCount: number | undefined;
}

function toWaitCountFailure(
    command: WaitCountJudgement['command'],
    { code, message, matchedCount }: WaitCountFailure
): RallarBlackBoxTestCommandOutcome {
    return {
        status: 'failed',
        value: {
            matched: false,
            ...(matchedCount === undefined ? {} : { count: matchedCount })
        } satisfies RallarBlackBoxTestWaitResultValue,
        error: {
            code,
            message,
            details: { count: command.count, matchedCount, timeoutMs: command.timeoutMs, match: command.match }
        },
        nextStatus: 'failed'
    };
}
