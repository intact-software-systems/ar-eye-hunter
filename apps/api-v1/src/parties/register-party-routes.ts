import { readRateLimiter } from '@shared-server/http/rate-limit-service.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { PartyOfferReader } from '@shared-server/rallar-system/parties/party-offer-reader.ts';
import type { PartyReader } from '@shared-server/rallar-system/parties/party-reader.ts';
import type { PartyService } from '@shared-server/rallar-system/parties/party-service.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { decodePartyRequest } from '@shared/api/parties/party-request.ts';
import { decodeStateScope } from '@shared/api/state-types.ts';
import type { RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { Context } from 'hono';
import type { Hono } from 'hono';
import {
    toApiMutationFailureResponse,
    toApiMutationRateLimitResponse,
    toApiMutationRouteFailure
} from '../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';

export interface PartyRouteDependencies {
    readonly offers: PartyOfferReader | null;
    readonly reader: Pick<PartyReader, 'read'>;
    readonly mutation: Pick<PartyService['mutate'], 'submit'>;
    readonly mutationQuota: RateLimiterPolicy;
    requireSession(request: { header(name: string): string | undefined; }): Promise<IssuedAuthSession>;
}

export function registerPartyRoutes(app: Hono, dependencies: PartyRouteDependencies): void {
    app.get(
        '/api/parties/apps/:applicationId/workspaces/:workspaceId',
        (context) => readParty(context, dependencies, 'party')
    );
    if (dependencies.offers) {
        app.get(
            '/api/parties/apps/:applicationId/workspaces/:workspaceId/offers',
            (context) => readParty(context, dependencies, 'offers')
        );
        app.get(
            '/api/parties/apps/:applicationId/workspaces/:workspaceId/offer-settings',
            (context) => readParty(context, dependencies, 'offer-settings')
        );
    }
    app.post(
        '/api/parties/apps/:applicationId/workspaces/:workspaceId/requests/:requestId',
        (context) => changeParty(context, dependencies)
    );
}

async function readParty(
    context: Context,
    dependencies: PartyRouteDependencies,
    view: 'party' | 'offers' | 'offer-settings'
): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        const session = await dependencies.requireSession(context.req);
        const scope = decodeStateScope({
            applicationId: context.req.param('applicationId'),
            workspaceId: context.req.param('workspaceId')
        });
        if (view === 'offers') {
            return context.json(await dependencies.offers!.readOffers(scope, session.clientId));
        }
        if (view === 'offer-settings') {
            return context.json(await dependencies.offers!.readSettings(scope, session.clientId));
        }
        return context.json(await dependencies.reader.read(scope, session.clientId));
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

async function changeParty(context: Context, dependencies: PartyRouteDependencies): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        const session = await dependencies.requireSession(context.req);
        if (!readRateLimiter('parties-mutation', session.clientId, dependencies.mutationQuota).allow()) {
            return toApiMutationRateLimitResponse(
                context,
                'Too many party requests',
                dependencies.mutationQuota.timebasedFilterMs
            );
        }
        const request = decodePartyRequest(await context.req.json());
        if ('expectedPartyRevision' in request.intent && dependencies.offers === null) {
            throw new TypeError('Party offers are disabled');
        }
        const scope = decodeStateScope({
            applicationId: context.req.param('applicationId'),
            workspaceId: context.req.param('workspaceId')
        });
        if (request.ref.applicationId !== scope.applicationId || request.ref.workspaceId !== scope.workspaceId) {
            throw new TypeError('Party request differs from its HTTP scope');
        }
        const result = await dependencies.mutation.submit({
            command: {
                principalId: session.clientId,
                sessionId: session.sessionId,
                sessionIssuedAtEpochMs: session.issuedAtEpochMs,
                sessionExpiresAtEpochMs: session.expiresAtEpochMs,
                requestId: assertApiMutationRequestId(context.req.param('requestId')!),
                request,
                capturedAtEpochMs: null,
                policy: null
            },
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
