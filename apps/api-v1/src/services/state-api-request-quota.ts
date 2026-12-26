import { findRateLimiter, readRateLimiter, readRequestClientKey } from '@shared-server/http/rate-limit-service.ts';
import { hasAcceptedLogin, readBearerToken } from '@shared-server/http/request-auth-service.ts';
import { computeSha256CanonicalJson } from '@shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts';
import { RateLimiter, RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';

import type { ApiV1StateApiRateLimits } from '../configuration/api-v1-configuration.ts';

export interface StateApiQuotaRequest {
    readonly method: string;
    readonly path: string;
    header(name: string): string | undefined;
}

export interface StateApiAdmission {
    /** Called once after the call, with `undefined` when it never reached its route. */
    settle(response: Response | undefined): void;
}

export interface StateApiRequestQuota {
    /** `undefined` refuses the call. No admission reads the database. */
    admit(request: StateApiQuotaRequest): StateApiAdmission | undefined;
}

export interface CreateStateApiRequestQuotaInput {
    readonly namespace: string;
    readonly rateLimits: ApiV1StateApiRateLimits;
}

interface StateApiQuotaPolicies {
    readonly namespace: string;
    readonly request: RateLimiterPolicy;
    readonly eventList: RateLimiterPolicy;
    readonly refusedLogin: RateLimiterPolicy;
}

const COUNTED_ON_ADMISSION: StateApiAdmission = { settle: () => undefined };

/**
 * A call is counted by the login it proves, else by the address it comes from; an id it states counts for nothing.
 * A login gets its counters when a check first accepts it, so a token that was never accepted leaves none.
 */
export function createStateApiRequestQuota(
    { namespace, rateLimits }: CreateStateApiRequestQuotaInput
): StateApiRequestQuota {
    const policies: StateApiQuotaPolicies = {
        namespace,
        request: new RateLimiterPolicy(rateLimits.windowMs, rateLimits.request),
        eventList: new RateLimiterPolicy(rateLimits.windowMs, rateLimits.eventList),
        refusedLogin: new RateLimiterPolicy(rateLimits.windowMs, rateLimits.refusedLogin)
    };
    return {
        admit: (request) => {
            const token = readBearerToken(request.header('authorization'));
            if (token === undefined || isAnonymousRoomRequest(request)) {
                return readAddressLimiter(policies, request).allow() ? COUNTED_ON_ADMISSION : undefined;
            }
            const loginKey = computeSha256CanonicalJson(token);
            const limiter = findLoginLimiter(policies, loginKey, request.path);
            return limiter === undefined
                ? admitUnknownLogin(policies, loginKey, request)
                : admitKnownLogin(policies, limiter, request);
        }
    };
}

function admitKnownLogin(
    policies: StateApiQuotaPolicies,
    limiter: RateLimiter,
    request: StateApiQuotaRequest
): StateApiAdmission | undefined {
    if (!limiter.allow()) {
        return undefined;
    }
    return {
        settle: (response) => {
            if (response?.status === 401) {
                readRefusedLoginLimiter(policies, request).allow();
            }
        }
    };
}

/** The address pays before the check, so calls sent at once cannot pass it together, and is paid back on acceptance. */
function admitUnknownLogin(
    policies: StateApiQuotaPolicies,
    loginKey: string,
    request: StateApiQuotaRequest
): StateApiAdmission | undefined {
    const refusedLogins = readRefusedLoginLimiter(policies, request);
    if (!refusedLogins.allow()) {
        return undefined;
    }
    return {
        settle: (response) => {
            if (response === undefined) {
                refusedLogins.giveBackAt(Date.now());
                return;
            }
            if (!hasAcceptedLogin(request)) {
                return;
            }
            readRateLimiter(toLoginNamespace(policies), loginKey, policies.request);
            const limiter = findLoginLimiter(policies, loginKey, request.path);
            // Without room for its counters a login stays on the address's allowance.
            if (limiter !== undefined) {
                refusedLogins.giveBackAt(Date.now());
                limiter.allow();
            }
        }
    };
}

/** Every call of a known login reads its request counter, which keeps the login known while it is in use. */
function findLoginLimiter(
    policies: StateApiQuotaPolicies,
    loginKey: string,
    path: string
): RateLimiter | undefined {
    const requests = findRateLimiter(toLoginNamespace(policies), loginKey, policies.request);
    return requests !== undefined && isEventListRequest(path)
        ? readRateLimiter(`${toLoginNamespace(policies)}:events`, loginKey, policies.eventList)
        : requests;
}

function readAddressLimiter(policies: StateApiQuotaPolicies, request: StateApiQuotaRequest): RateLimiter {
    const address = readRequestClientKey(request);
    if (isAnonymousRoomRequest(request)) {
        return readRateLimiter(`${policies.namespace}:anonymous-room`, address, policies.request);
    }
    return isEventListRequest(request.path)
        ? readRateLimiter(`${policies.namespace}:events`, address, policies.eventList)
        : readRateLimiter(policies.namespace, address, policies.request);
}

function readRefusedLoginLimiter(policies: StateApiQuotaPolicies, request: StateApiQuotaRequest): RateLimiter {
    return readRateLimiter(`${policies.namespace}:refused-login`, readRequestClientKey(request), policies.refusedLogin);
}

function toLoginNamespace(policies: StateApiQuotaPolicies): string {
    return `${policies.namespace}:login`;
}

function isAnonymousRoomRequest({ method, path }: StateApiQuotaRequest): boolean {
    if (method === 'GET') {
        return /\/series\/[^/]+$/.test(path);
    }
    return method === 'POST' &&
        /\/(?:(?:guests|session\/guest)\/preview|event\/guest\/status|(?:guests|temporary-rooms|guest-events|(?:session|event)\/guest)\/requests\/[^/]+)$/
            .test(path);
}

function isEventListRequest(path: string): boolean {
    return path.endsWith('/events') || path.endsWith('/events/page');
}
