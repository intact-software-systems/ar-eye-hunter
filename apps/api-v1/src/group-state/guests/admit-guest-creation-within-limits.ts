import type { Context } from 'hono';

import { readRateLimiter, readRequestClientAddress } from '@shared-server/http/rate-limit-service.ts';
import type { GuestEventPolicy, TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';

import { toApiMutationRateLimitResponse } from '../../routes/api-mutation-route-failure.ts';

interface AdmitGuestCreationWithinLimitsInput {
    readonly context: Context;
    readonly scope: StateScope;
    readonly kind: 'temporary-room' | 'guest-event';
    readonly policy: TemporaryRoomPolicy | GuestEventPolicy;
}

/**
 * Refuses a new room or event that would exceed either creation cap, returning the 429 response or null to
 * proceed. The per-address cap is checked first so a request it refuses never spends an application place; where
 * no trusted reverse-proxy header names the caller, only the per-application cap applies. A refused creation
 * answers a readable, player-facing message and the limiter's real wait.
 */
export function admitGuestCreationWithinLimits(input: AdmitGuestCreationWithinLimitsInput): Response | null {
    const { context, scope, kind, policy } = input;
    const window = policy.creationWindowMs;
    const appLimiter = readRateLimiter(
        kind + '-creation',
        scope.applicationId,
        new RateLimiterPolicy(window, policy.creationLimit)
    );
    const address = readRequestClientAddress(context.req);
    const addressLimiter = address === undefined ? null : readRateLimiter(
        kind + '-creation-address',
        address,
        new RateLimiterPolicy(window, policy.creationLimitPerAddress)
    );
    const startedThing = kind === 'guest-event' ? 'events' : 'rooms';
    const busyMessage = `Many ${startedThing} are being started right now. Try again in a moment.`;
    if (addressLimiter && !addressLimiter.allow()) {
        return toApiMutationRateLimitResponse(context, busyMessage, addressLimiter.computeWaitMsAt(Date.now(), 1));
    }
    if (!appLimiter.allow()) {
        addressLimiter?.giveBackAt(Date.now());
        return toApiMutationRateLimitResponse(context, busyMessage, appLimiter.computeWaitMsAt(Date.now(), 1));
    }
    return null;
}
