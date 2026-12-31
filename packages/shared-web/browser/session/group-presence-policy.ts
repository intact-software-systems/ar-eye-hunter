import type { ApiMiddleware } from '../rallar-connection-facade.ts';

/**
 * Opt-in room presence timing. Each round renews the joined rooms; the authenticated client session keeps its own lease
 * and is renewed only once its last renewal is 20 s old, or sooner when that renewal failed.
 *
 * All pages of one room should use the same policy. A page learns the later leases of the other sessions, and of the
 * room's director, from the answers to its own renewals, so it must renew more often than the shortest lease ends.
 */
export interface RallarGroupPresencePolicy {
    /** The server shortens a lease over 5 minutes to that, so a room must be renewed within 5 minutes. */
    readonly leaseMs: number;
    readonly renewalIntervalMs: number;
    /** Shared deadline for the entire renewal attempt; nested requests inherit its cancellation. */
    readonly requestTimeoutMs: number;
    readonly retryMs: number;
}

/** Capture caller-owned configuration before a running connection can observe later mutations. */
export function captureGroupPresencePolicy(
    policy: RallarGroupPresencePolicy | undefined
): RallarGroupPresencePolicy | undefined {
    if (policy === undefined) {
        return undefined;
    }
    const issues = validateGroupPresencePolicy(policy);
    if (issues.length > 0) {
        throw issues[0];
    }
    return Object.freeze({ ...policy });
}

function validateGroupPresencePolicy(policy: RallarGroupPresencePolicy): readonly Error[] {
    const { leaseMs, renewalIntervalMs, requestTimeoutMs, retryMs } = policy;
    const issues: Error[] = [];
    if (
        ![leaseMs, renewalIntervalMs, requestTimeoutMs, retryMs].every((value) =>
            Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647
        )
    ) {
        issues.push(
            new TypeError(
                'Group presence timings must be positive integer milliseconds within the browser timer range.'
            )
        );
    }
    // Budget the previous completion, a failed renewal and its retry at the same whole-attempt bound.
    if (!canIssueGroupPresenceLease(policy, 0)) {
        issues.push(
            new RangeError(
                'Group presence lease must allow renewal completion, the next attempt and one bounded retry.'
            )
        );
    }
    return issues;
}

/** Clock uncertainty consumes the same lease headroom as renewal work. */
export function canIssueGroupPresenceLease(policy: RallarGroupPresencePolicy, windowWidthMs: number): boolean {
    return policy.leaseMs > windowWidthMs + policy.renewalIntervalMs + 3 * policy.requestTimeoutMs + policy.retryMs;
}

export function readGroupPresenceCreationEpochMs(context: ApiMiddleware): number {
    return context.serverTime.readWindow().fold(
        (failure) => {
            throw failure.cause;
        },
        (window) => {
            const policy = context.middleware.heartbeat.groupPresence;
            if (policy && !canIssueGroupPresenceLease(policy, window.latestEpochMs - window.earliestEpochMs)) {
                throw new TypeError(
                    'Server clock uncertainty leaves insufficient time to renew the group presence lease.'
                );
            }
            return window.earliestEpochMs;
        }
    );
}
