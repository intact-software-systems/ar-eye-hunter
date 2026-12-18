import {
    type ApiJsonObject
} from '../../../../../../shared/api/api-json-value.ts';

import {
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

export interface RenewalAttempt {
    readonly outcome: 'renewed' | 'held' | 'pending' | 'lease-lost' | 'error';
    readonly startAtEpochMs: number;
    readonly intervalMs: number | null;
    readonly intervalDeltaMs: number | null;
    readonly repositoryMs: number | null;
    readonly pendingMs: number | null;
    readonly deadlineMarginMs: number | null;
    readonly driver: DriverTiming | null;
    readonly lateReply: LateReply | null;
}

export interface DriverTiming {
    readonly poolMax: number | null;
    readonly reserved: boolean | null;
    readonly assignmentMs: number | null;
    readonly waiting: number | null;
    readonly queryPreSendMs: number;
    readonly queryResponseMs: number;
    readonly queryCompletionMs: number;
}

interface LateReply {
    readonly outcome: 'renewed' | 'lease-lost' | 'error';
    readonly afterShutdownMs: number;
    readonly repositoryMs: number;
    readonly driver: DriverTiming | null;
}

export interface TimedEvent extends ApiJsonObject {
    readonly atEpochMs: number;
}

interface AttemptInput {
    readonly row: TimedEvent;
    readonly reply: TimedEvent | undefined;
    readonly lateReply: TimedEvent | undefined;
    readonly previousTick: number | null;
    readonly deadline: number | null;
    readonly end: number;
    readonly held: boolean;
}

function computeLateReply(reply: TimedEvent | undefined, start: number, end: number): LateReply | null {
    if (reply?.kind !== 'renew' || reply.atEpochMs < end) {
        return null;
    }
    const { status } = reply;
    if (status !== 'renewed' && status !== 'lease-lost' && status !== 'error') {
        return null;
    }
    return {
        outcome: status,
        afterShutdownMs: reply.atEpochMs - end,
        repositoryMs: reply.atEpochMs - start,
        driver: toDriverTiming(reply)
    };
}

export function computeRenewalAttempt(
    { row, reply, previousTick, deadline, end, held, lateReply }: AttemptInput
): RenewalAttempt {
    const start = row.atEpochMs;
    const intervalMs = previousTick === null ? null : start - previousTick;
    const intervalDeltaMs = intervalMs === null || !isNonnegativeInteger(row.heartbeatIntervalMs)
        ? null
        : intervalMs - row.heartbeatIntervalMs;
    const until = reply?.atEpochMs ?? end;
    let outcome: RenewalAttempt['outcome'] = 'pending';
    if (reply?.status === 'renewed') {
        outcome = held ? 'held' : 'renewed';
    }
    else if (reply) {
        outcome = reply.status === 'lease-lost' ? 'lease-lost' : 'error';
    }
    return {
        outcome,
        startAtEpochMs: start,
        intervalMs,
        intervalDeltaMs,
        repositoryMs: reply ? until - start : null,
        pendingMs: reply ? null : until - start,
        deadlineMarginMs: deadline === null ? null : deadline - until,
        driver: reply ? toDriverTiming(reply) : null,
        lateReply: computeLateReply(lateReply, start, end)
    };
}

function toDriverTiming(reply: ApiJsonObject): DriverTiming | null {
    const { queryPreSendMs, queryResponseMs, queryCompletionMs } = reply;
    return isNonnegativeNumber(queryPreSendMs) && isNonnegativeNumber(queryResponseMs) &&
            isNonnegativeNumber(queryCompletionMs)
        ? {
            poolMax: isNonnegativeInteger(reply.poolMax) && reply.poolMax > 0 ? reply.poolMax : null,
            reserved: typeof reply.reserved === 'boolean' ? reply.reserved : null,
            assignmentMs: isNonnegativeNumber(reply.assignmentMs) && reply.assignmentMs <= queryPreSendMs
                ? reply.assignmentMs
                : null,
            waiting: isNonnegativeInteger(reply.waiting) ? reply.waiting : null,
            queryPreSendMs,
            queryResponseMs,
            queryCompletionMs
        }
        : null;
}
