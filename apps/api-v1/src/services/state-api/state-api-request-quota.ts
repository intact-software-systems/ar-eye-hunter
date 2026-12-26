import { readRateLimiter, readRequestClientKey } from '@shared-server/http/rate-limit-service.ts';
import { getAcceptedClientId, readBearerToken } from '@shared-server/http/request-auth-service.ts';
import { ROOM_GUEST_TOKEN_PREFIX } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { computeSha256CanonicalJson } from '@shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { RateLimiter, RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';

import type { ApiV1StateApiRateLimits } from '../../configuration/api-v1-configuration.ts';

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

interface LoginAdmissionInput {
    readonly policies: StateApiQuotaPolicies;
    readonly clientIdsByLogin: LatestRepository<string, string>;
    /** A hash of the token, so no token is kept. */
    readonly loginKey: string;
    readonly isGuestLogin: boolean;
    readonly request: StateApiQuotaRequest;
}

export const MAX_KNOWN_LOGINS = 50_000;
/** Counted from the login's last accepted call. */
const KNOWN_LOGIN_RETENTION_MS = 10 * 60_000;
const COUNTED_ON_ADMISSION: StateApiAdmission = { settle: () => undefined };

/**
 * A call is counted by the client a login check accepted it for, else by the address it comes from. Only a login check
 * makes a login known here, so a token it never accepted leaves nothing behind.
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
    const clientIdsByLogin = new LatestRepository<string, string>();
    return {
        admit: (request) => {
            const token = readBearerToken(request.header('authorization'));
            if (token === undefined || isAnonymousRoomRequest(request)) {
                return readAddressLimiter(policies, request).allow() ? COUNTED_ON_ADMISSION : undefined;
            }
            const login: LoginAdmissionInput = {
                policies,
                clientIdsByLogin,
                loginKey: computeSha256CanonicalJson(token),
                isGuestLogin: token.startsWith(ROOM_GUEST_TOKEN_PREFIX),
                request
            };
            const clientId = clientIdsByLogin.readAt(login.loginKey, Date.now());
            return clientId === undefined ? admitUnknownLogin(login) : admitKnownLogin(login, clientId);
        }
    };
}

function admitKnownLogin(login: LoginAdmissionInput, clientId: string): StateApiAdmission | undefined {
    const { policies, clientIdsByLogin, loginKey, isGuestLogin, request } = login;
    if (!readClientLimiter(policies, clientId, request.path).allow()) {
        return undefined;
    }
    return {
        settle: (response) => {
            if (getAcceptedClientId(request) !== undefined) {
                rememberLogin(login, clientId);
                return;
            }
            if (response?.status !== 401) {
                return;
            }
            readRefusedLoginLimiter(policies, request).allow();
            // An account refused under its own id has ended, so its next calls are not that client's. A guest reads 401
            // on routes for accounts while its seat is valid.
            if (!isGuestLogin && request.header('x-client-id') === clientId) {
                clientIdsByLogin.delete(loginKey);
            }
        }
    };
}

/** The address pays before the check, so calls sent at once cannot pass it together, and is paid back on acceptance. */
function admitUnknownLogin(login: LoginAdmissionInput): StateApiAdmission | undefined {
    const { policies, request } = login;
    const refusedLogins = readRefusedLoginLimiter(policies, request);
    if (!refusedLogins.allow()) {
        return undefined;
    }
    return {
        settle: (response) => {
            const clientId = getAcceptedClientId(request);
            if (clientId !== undefined) {
                rememberLogin(login, clientId);
            }
            // A client over its quota leaves the call on the address, so new logins give it no calls for nothing.
            const isPaidByClient = clientId !== undefined &&
                readClientLimiter(policies, clientId, request.path).allow();
            if (isPaidByClient || response === undefined) {
                refusedLogins.giveBackAt(Date.now());
            }
        }
    };
}

/** While the store is full a new login stays unknown: each of its calls passes the address first and is paid back. */
function rememberLogin({ clientIdsByLogin, loginKey }: LoginAdmissionInput, clientId: string): void {
    const nowEpochMs = Date.now();
    clientIdsByLogin.evictExpiredWhenAllowed(nowEpochMs);
    if (clientIdsByLogin.has(loginKey) || clientIdsByLogin.size() < MAX_KNOWN_LOGINS) {
        clientIdsByLogin.acceptAt({
            key: loginKey,
            value: clientId,
            nowEpochMs,
            expireAtEpochMs: nowEpochMs + KNOWN_LOGIN_RETENTION_MS
        });
    }
}

/** The client id is hashed because limiter keys ignore letter case and client ids do not. */
function readClientLimiter(policies: StateApiQuotaPolicies, clientId: string, path: string): RateLimiter {
    const clientKey = computeSha256CanonicalJson(clientId);
    return isEventListRequest(path)
        ? readRateLimiter(`${policies.namespace}:client:events`, clientKey, policies.eventList)
        : readRateLimiter(`${policies.namespace}:client`, clientKey, policies.request);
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
