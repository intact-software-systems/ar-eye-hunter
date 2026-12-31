import { requireRecord } from '@shared/api/exact-object-decoding.ts';
import { decodeMatchmakingPolicy, type MatchmakingPolicy } from '@shared/api/matchmaking/matchmaking-policy.ts';
import { assertValidRallarRouteId } from '@shared/api/rallar-validation.ts';

import type { ApiV1GroupConfiguration, ApiV1MatchmakingConfiguration } from './api-v1-configuration.ts';
import type { ApiV1ConfigurationValueDecoder } from './decode-api-v1-configuration-values.ts';

export function decodeApiV1Matchmaking(decoder: ApiV1ConfigurationValueDecoder): ApiV1MatchmakingConfiguration {
    return {
        defaultPolicy: decodeDefaultPolicy(decoder),
        policiesByApplication: decodeApplicationPolicies(decoder),
        rateLimit: {
            windowMs: decoder.integer('matchmaking.rateLimit.windowMs', 1, 3600000),
            requests: decoder.replicaLimitShare('matchmaking.rateLimit.requests', 1, 10000)
        }
    };
}

export function collectEventMatchHostingIssues(
    collector: Pick<ApiV1ConfigurationValueDecoder, 'invariant'>,
    group: ApiV1GroupConfiguration,
    matchmaking: ApiV1MatchmakingConfiguration
): void {
    for (const [applicationId, policy] of Object.entries(matchmaking.policiesByApplication)) {
        if (policy.eventFormats && !resolveEventMatchScopes(group, applicationId, policy).length) {
            collector.invariant(
                'matchmaking.policiesByApplication.' + applicationId + '.eventFormats',
                'event-match-hosting-unavailable',
                'Event matching requires temporary rooms and an invitation workspace that can host every configured layout.'
            );
        }
    }
}

export function resolveEventMatchScopes(
    group: ApiV1GroupConfiguration,
    applicationId: string,
    policy: MatchmakingPolicy
) {
    if (
        !policy.eventFormats ||
        !Object.hasOwn(group.temporaryRoomPoliciesByApplication, applicationId) ||
        !Object.hasOwn(group.guestEventPoliciesByApplication, applicationId)
    ) {
        return [];
    }
    const roomWorkspace = group.temporaryRoomPoliciesByApplication[applicationId]!.workspaceId;
    const { workspaceId, maximumCapacity, maximumCourts } = group.guestEventPoliciesByApplication[applicationId]!;
    if (
        policy.eventFormats.some((format) =>
            format.capacity > maximumCapacity || format.courtCapacities.length > maximumCourts
        )
    ) {
        return [];
    }
    return group.eventInvitationScopes.filter((scope) =>
        scope.applicationId === applicationId && (roomWorkspace === undefined || scope.workspaceId === roomWorkspace) &&
        (workspaceId === undefined || scope.workspaceId === workspaceId)
    );
}

function decodeDefaultPolicy(decoder: ApiV1ConfigurationValueDecoder): MatchmakingPolicy {
    const path = 'matchmaking.defaultPolicy';
    const values = Object.fromEntries(
        ['players', 'searchTimeoutMs', 'confirmationTimeoutMs', 'maxSearching'].map((
            field
        ) => [field, decoder.sourceValue(`${path}.${field}`)])
    );
    try {
        return decodeMatchmakingPolicy(values);
    }
    catch {
        decoder.sourceIssue(path, 'invalid-matchmaking-policy', 'An explicit bounded matchmaking policy is required.');
        // Invalid placeholders only support aggregate configuration diagnostics; throwIfIssues prevents startup.
        return { players: 0, searchTimeoutMs: 0, confirmationTimeoutMs: 0, maxSearching: 0 };
    }
}

function decodeApplicationPolicies(
    decoder: ApiV1ConfigurationValueDecoder
): Readonly<Record<string, MatchmakingPolicy>> {
    const path = 'matchmaking.policiesByApplication';
    try {
        const policies = requireRecord(decoder.sourceValue(path), 'Per-application matchmaking policies');
        return Object.fromEntries(
            Object.entries(policies).map((
                [applicationId, policy]
            ) => [assertValidRallarRouteId(applicationId), decodeMatchmakingPolicy(policy)])
        );
    }
    catch {
        decoder.sourceIssue(
            path,
            'invalid-matchmaking-policies',
            'Each application requires a valid route identity and complete bounded matchmaking policy.'
        );
        return {};
    }
}
