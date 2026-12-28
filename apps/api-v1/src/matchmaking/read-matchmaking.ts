import type { Context } from 'hono';

import { readRateLimiter } from '@shared-server/http/rate-limit-service.ts';
import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { toApiMutationFailureResponse, toApiMutationRateLimitResponse } from '../routes/api-mutation-route-failure.ts';
import { readMatchmakingActor } from './read-matchmaking-actor.ts';
import type { MatchmakingRouteDependencies } from './register-matchmaking-routes.ts';

export async function readMatchmaking(context: Context, dependencies: MatchmakingRouteDependencies): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        const { scope, session, gathering } = await readMatchmakingActor(context, dependencies);
        if (!gathering) {
            return context.json(await dependencies.reader.read({ scope, principalId: session.clientId }));
        }
        const { viewQuota, service } = gathering.routes;
        if (!readRateLimiter('event-match-view', session.clientId, viewQuota).allow()) {
            return toApiMutationRateLimitResponse(
                context,
                'Too many matchmaking requests',
                viewQuota.timebasedFilterMs
            );
        }
        const view = await service.readEventMatch(gathering.source, session.clientId, session.sessionId);
        if (!view) {
            throw authorizationDenied('Only the current gathering manager can read a search.');
        }
        return context.json(view);
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}
