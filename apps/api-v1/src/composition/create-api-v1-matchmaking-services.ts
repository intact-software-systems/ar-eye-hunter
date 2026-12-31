import { installMatchmakingDeadline } from '@shared-server/rallar-system/matchmaking/matchmaking-deadline.ts';
import { MatchmakingReader } from '@shared-server/rallar-system/matchmaking/matchmaking-reader.ts';
import type { MatchmakingRepository } from '@shared-server/rallar-system/matchmaking/matchmaking-repository.ts';
import { MatchmakingService } from '@shared-server/rallar-system/matchmaking/matchmaking-service.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { PartyRepository } from '@shared-server/rallar-system/parties/persistence/party-repository.ts';
import type { RuntimeStateRepositoryLike } from '@shared-server/runtime-state/runtime-state-repository.ts';
import { RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';

import type { ApiV1Configuration } from '../configuration/api-v1-configuration.ts';
import { resolveEventMatchScopes } from '../configuration/decode-api-v1-matchmaking.ts';
import type { MatchmakingRouteDependencies } from '../matchmaking/register-matchmaking-routes.ts';
import type { ApiV1Runtime } from './api-v1-runtime.ts';
import { arePartyOffersEnabled } from './create-api-v1-party-services.ts';

export interface ApiV1MatchmakingServicesInput {
    readonly repository: MatchmakingRepository;
    readonly configuration: ApiV1Configuration;
    readonly runtime: ApiV1Runtime;
    readonly runtimeStateRepository: RuntimeStateRepositoryLike;
    readonly invitations: NonNullable<MatchmakingService.Dependencies['invitations']>;
    readonly serviceId: string;
    readonly nowEpochMs: () => number;
    readonly timing: RallarTimingSink | undefined;
}

export function createApiV1MatchmakingServices(
    input: ApiV1MatchmakingServicesInput
): Omit<MatchmakingRouteDependencies, 'requireSession'> {
    const { configuration, runtime, runtimeStateRepository, repository, nowEpochMs } = input;
    const service = new MatchmakingService({
        appInbox: runtime.appInbox,
        repository,
        invitations: input.invitations,
        parties: new PartyRepository(runtimeStateRepository, nowEpochMs),
        clients: runtime.clientsRepository,
        authSessions: runtime.authSessionRepository,
        groups: runtime.topologyServices.groupStateRepository,
        nowEpochMs,
        timing: input.timing
    }, {
        partyOffersEnabled: arePartyOffersEnabled(configuration),
        serviceId: input.serviceId,
        finishedRetentionMs: configuration.appInbox.finishedRetentionMs,
        defaultPolicy: configuration.matchmaking.defaultPolicy,
        lobbyPoliciesByApplication: configuration.group.roomLobbyPoliciesByApplication,
        policiesByApplication: configuration.matchmaking.policiesByApplication
    });
    installMatchmakingDeadline({
        outboxQueueReader: runtime.outboxQueueReader,
        nowEpochMs,
        enqueue: async (command, traceId) => {
            const admitted = await service.expire.enqueue({ command, traceId });
            if (admitted.left !== undefined) {
                throw new Error(admitted.left.message);
            }
        }
    });
    const scopes = Object.entries(configuration.matchmaking.policiesByApplication).flatMap(([applicationId, policy]) =>
        resolveEventMatchScopes(configuration.group, applicationId, policy)
    );
    const { windowMs, request } = configuration.stateApi.rateLimits;
    return {
        ...(scopes.length > 0 && {
            gatherings: {
                scopes,
                service,
                nowEpochMs,
                viewQuota: new RateLimiterPolicy(windowMs, request),
                readSnapshot: (ref) => runtime.groupStateService.readCurrentSnapshot(ref)
            }
        }),
        reader: new MatchmakingReader(repository, nowEpochMs),
        mutation: service.mutate,
        mutationQuota: new RateLimiterPolicy(
            configuration.matchmaking.rateLimit.windowMs,
            configuration.matchmaking.rateLimit.requests
        )
    };
}
