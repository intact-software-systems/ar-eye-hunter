import { readRateLimiter } from '@shared-server/http/rate-limit-service.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';
import type { ApiV1GroupAdmissionConfiguration } from '../configuration/api-v1-configuration.ts';

export type GroupAdmissionRateLimitFamily = 'join-admission' | 'presence-connect' | 'quick-join';

export interface GroupAdmissionRateLimitFamilyPolicies {
    readonly principal: RateLimiterPolicy;
    readonly group: RateLimiterPolicy;
}

export interface GroupAdmissionRateLimitConfig {
    readonly joinAdmission: GroupAdmissionRateLimitFamilyPolicies;
    readonly presenceConnect: GroupAdmissionRateLimitFamilyPolicies;
}

export interface GroupAdmissionQuota {
    require(input: GroupAdmissionQuotaInput): void;
}

export type GroupAdmissionQuotaInput =
    | Readonly<{ family: 'join-admission' | 'presence-connect'; groupRef: GroupRef; principalId: string; }>
    | Readonly<{ family: 'quick-join'; scope: StateScope; principalId: string; }>;

export type GroupAdmissionRateLimitDecisionInput =
    & GroupAdmissionQuotaInput
    & Readonly<{ config: GroupAdmissionRateLimitConfig; }>;

export type GroupAdmissionRateLimitDecision =
    | Readonly<{ kind: 'allowed'; }>
    | Readonly<{ kind: 'over-limit'; retryAfterMs: number; }>;

export class GroupAdmissionRateLimitedError extends Error {
    override readonly name = 'GroupAdmissionRateLimitedError';
    readonly status = 429;
    readonly code = 'group-admission-rate-limited';
    readonly retryAfterSeconds: number;
    readonly family: GroupAdmissionRateLimitFamily;

    constructor(family: GroupAdmissionRateLimitFamily, retryAfterSeconds: number) {
        super(`Too many group ${family} requests`);
        this.family = family;
        this.retryAfterSeconds = retryAfterSeconds;
    }
}

export function isGroupAdmissionRateLimitedError(
    error: unknown
): error is GroupAdmissionRateLimitedError {
    return error instanceof GroupAdmissionRateLimitedError;
}

export function createGroupAdmissionQuota(
    configuration: ApiV1GroupAdmissionConfiguration
): GroupAdmissionQuota {
    const config = toGroupAdmissionRateLimitConfig(configuration);
    return {
        require: (input) => {
            const decision = readGroupAdmissionRateLimitDecision({
                ...input,
                config
            });
            if (decision.kind === 'over-limit') {
                throw new GroupAdmissionRateLimitedError(input.family, Math.ceil(decision.retryAfterMs / 1_000));
            }
        }
    };
}

export function toGroupAdmissionRateLimitConfig(
    configuration: ApiV1GroupAdmissionConfiguration
): GroupAdmissionRateLimitConfig {
    return {
        joinAdmission: {
            principal: toWindowPolicy(configuration.windowMs, configuration.joinPrincipal),
            group: toWindowPolicy(configuration.windowMs, configuration.joinGroup)
        },
        presenceConnect: {
            principal: toWindowPolicy(configuration.windowMs, configuration.presencePrincipal),
            group: toWindowPolicy(configuration.windowMs, configuration.presenceGroup)
        }
    };
}

export function readGroupAdmissionRateLimitDecision(
    input: GroupAdmissionRateLimitDecisionInput
): GroupAdmissionRateLimitDecision {
    const policies = input.family === 'presence-connect'
        ? input.config.presenceConnect
        : input.config.joinAdmission;
    const partition = input.family === 'quick-join'
        ? [input.scope.applicationId, input.scope.workspaceId]
        : [input.groupRef.applicationId, input.groupRef.workspaceId, input.groupRef.groupId];
    const principalLimiter = readRateLimiter(
        `group-admission:${input.family}:principal`,
        JSON.stringify([...partition, input.principalId]),
        policies.principal
    );
    const groupLimiter = readRateLimiter(
        `group-admission:${input.family}:group`,
        JSON.stringify(partition),
        policies.group
    );
    const nowEpochMs = Date.now();
    const retryAfterMs = Math.max(
        principalLimiter.computeWaitMsAt(nowEpochMs, 1),
        groupLimiter.computeWaitMsAt(nowEpochMs, 1)
    );
    if (retryAfterMs > 0) {
        return { kind: 'over-limit', retryAfterMs };
    }
    principalLimiter.allowAt(nowEpochMs);
    groupLimiter.allowAt(nowEpochMs);
    return { kind: 'allowed' };
}

function toWindowPolicy(windowMs: number, maxNumberToAllow: number): RateLimiterPolicy {
    return new RateLimiterPolicy(windowMs, maxNumberToAllow);
}
