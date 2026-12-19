import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../../../../shared/api/api-json-value.ts';

import {
    isNonnegativeInteger
} from '../../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import { computeRenewalAttempt, type RenewalAttempt, type TimedEvent } from './compute-renewal-attempt.ts';

interface LeaseInput {
    readonly events: readonly ApiJsonValue[];
    readonly hold: ApiJsonValue;
    readonly firstCleanupAtEpochMs: number | null;
}

interface LeaseWindow {
    readonly rows: readonly TimedEvent[];
    readonly end: number;
    readonly failure: TimedEvent | undefined;
    readonly heldAt: number | null;
    readonly heldReply: TimedEvent | undefined;
}

interface LeaseTimeline {
    readonly registered: boolean;
    readonly attempts: readonly RenewalAttempt[];
    readonly end: number;
    readonly failure: ApiJsonObject | undefined;
    readonly heldAt: number | null;
    readonly expiry: number | null;
    readonly deadline: number | null;
    readonly pendingMs: number | null;
}

export function computeLeaseTimeline(input: LeaseInput): LeaseTimeline | null {
    const window = computeLeaseWindow(input);
    if (!window) {
        return null;
    }
    const { rows, failure, end, heldAt, heldReply } = window;
    const attempts: RenewalAttempt[] = [];
    let sent: number | null = null;
    let previousTick: number | null = null;
    let expiry: number | null = null;
    let deadline: number | null = null;
    let registered = false;

    for (const [index, row] of rows.entries()) {
        if (row === failure) {
            break;
        }
        if (row.status !== 'started') {
            continue;
        }
        sent = row.atEpochMs;
        const next = rows[index + 1];
        const reply = next?.kind === row.kind && next.status !== 'started' && next.atEpochMs <= end ? next : undefined;
        const held = reply !== undefined && reply === heldReply;
        if (row.kind === 'renew') {
            const lateReply = failure && next === failure ? rows[index + 2] : undefined;
            attempts.push(computeRenewalAttempt({ row, reply, previousTick, deadline, end, held, lateReply }));
            previousTick = sent;
        }
        if (!reply) {
            break;
        }
        sent = null;
        if (reply.status === 'registered') {
            registered = true;
            previousTick = reply.atEpochMs;
        }
        else if (reply.status !== 'renewed') {
            continue;
        }
        expiry = isNonnegativeInteger(reply.leaseExpiresAtEpochMs) ? reply.leaseExpiresAtEpochMs : null;
        if (!held && isNonnegativeInteger(row.leaseDurationMs)) {
            deadline = row.atEpochMs + row.leaseDurationMs;
        }
    }
    return {
        registered,
        attempts,
        end,
        failure,
        heldAt,
        deadline,
        expiry,
        pendingMs: sent === null ? null : end - sent
    };
}

function computeLeaseWindow({ events, hold, firstCleanupAtEpochMs: cutoff }: LeaseInput): LeaseWindow | null {
    if (cutoff === null) {
        return null;
    }
    const rows = events.filter((r): r is TimedEvent =>
        isApiJsonObject(r) && isNonnegativeInteger(r.atEpochMs) && r.atEpochMs < cutoff
    );
    const failure = rows.find((r) => r.kind === 'shutdown');
    const end = failure?.atEpochMs ?? cutoff;
    const heldAt = isApiJsonObject(hold) && isNonnegativeInteger(hold.atEpochMs) && hold.atEpochMs < end
        ? hold.atEpochMs
        : null;
    const heldReply = heldAt === null
        ? undefined
        : rows.findLast((r) => r.status === 'renewed' && r.atEpochMs <= heldAt);
    return { rows, failure, end, heldAt, heldReply };
}
