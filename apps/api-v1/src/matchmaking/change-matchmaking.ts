import type { Context } from 'hono';

import { readRateLimiter } from '@shared-server/http/rate-limit-service.ts';
import type { MatchmakingCommand } from '@shared-server/rallar-system/matchmaking/matchmaking-command.ts';
import { decodeEventMatchRequest } from '@shared/api/matchmaking/event-match.ts';
import { decodeMatchmakingRequest } from '@shared/api/matchmaking/matchmaking-request.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    toApiMutationFailureResponse,
    toApiMutationRateLimitResponse,
    toApiMutationRouteFailure
} from '../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import { readMatchmakingActor, type MatchmakingRouteActor } from './read-matchmaking-actor.ts';
import type { MatchmakingRouteDependencies } from './register-matchmaking-routes.ts';

export async function changeMatchmaking(
    context: Context,
    dependencies: MatchmakingRouteDependencies
): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        const actor = await readMatchmakingActor(context, dependencies);
        if (!readRateLimiter('matchmaking-mutation', actor.session.clientId, dependencies.mutationQuota).allow()) {
            return toApiMutationRateLimitResponse(
                context,
                'Too many matchmaking requests',
                dependencies.mutationQuota.timebasedFilterMs
            );
        }
        const result = await dependencies.mutation.submit({
            command: await readMatchmakingCommand(context, actor),
            traceId: readApiRequestTraceId(context)
        });
        return result.left === undefined
            ? context.json(result.right!)
            : toApiMutationFailureResponse(context, toApiMutationRouteFailure(result.left));
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

async function readMatchmakingCommand(
    context: Context,
    { scope, session, gathering }: MatchmakingRouteActor
): Promise<MatchmakingCommand> {
    const actor = {
        scope,
        principalId: session.clientId,
        sessionId: session.sessionId,
        sessionIssuedAtEpochMs: session.issuedAtEpochMs,
        sessionExpiresAtEpochMs: session.expiresAtEpochMs,
        requestId: assertApiMutationRequestId(context.req.param('requestId')!),
        capturedAtEpochMs: null,
        policy: null,
        serviceId: null
    };
    const body = await context.req.json();
    return gathering
        ? { ...actor, groupId: gathering.source.groupId, request: decodeEventMatchRequest(body) }
        : { ...actor, request: decodeMatchmakingRequest(body) };
}
