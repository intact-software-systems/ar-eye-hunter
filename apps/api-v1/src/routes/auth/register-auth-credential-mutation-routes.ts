import { Hono, type Context } from 'hono';

import { readRateLimiter } from '@shared-server/http/rate-limit-service.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type {
    AgentSessionTicketResponse,
    AuthSession,
    LogoutResponse,
    WebSocketTicketResponse
} from '@shared/api/api-config.ts';
import type { ApiMutationFailureJsonObject } from '@shared/api/mutation/api-mutation-failure.ts';
import { RateLimiter, RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { readApiAuthCredentialProof, RequestAuthFailure } from '../../services/request-auth-service.ts';
import { toApiMutationFailureResponse, toApiMutationRateLimitResponse } from '../api-mutation-route-failure.ts';
import type { ConfigRouteDependencies } from '../config-route.ts';
import { readAuthMutationRequest, requireAuthMutationResult, toJsonResponse } from './auth-mutation-route-support.ts';

export function registerAuthCredentialMutationRoutes(
    app: Hono,
    dependencies: ConfigRouteDependencies
): void {
    registerLogoutRoute(app, dependencies);
    registerWebSocketTicketRoute(
        app,
        dependencies,
        new RateLimiterPolicy(
            dependencies.authentication.rateLimits.windowMs,
            dependencies.authentication.rateLimits.webSocketTicket
        )
    );
    registerAgentTicketIssueRoute(app, dependencies);
    registerAgentTicketConsumeRoute(app, dependencies);
}

function registerLogoutRoute(app: Hono, dependencies: ConfigRouteDependencies): void {
    app.post(
        '/api/auth/logout/requests/:requestId',
        (context) => logoutResponse(context, dependencies)
    );
}

async function logoutResponse(
    context: Context,
    dependencies: ConfigRouteDependencies
): Promise<Response> {
    try {
        const { requestId, traceId, body } = await readAuthMutationRequest(context);
        let authSession: IssuedAuthSession;
        try {
            authSession = await dependencies.requireApiAuthSession(context.req);
        }
        catch (authError) {
            const sessionId = readLogoutSessionId(body);
            const replayed = authError instanceof RequestAuthFailure &&
                    authError.kind === 'authentication' &&
                    sessionId !== undefined
                ? await readReplayedLogout(context, dependencies, { requestId, traceId, sessionId })
                : null;
            if (replayed === null) {
                throw authError;
            }
            return toJsonResponse(replayed);
        }
        const loggedOut = requireAuthMutationResult(
            await dependencies.appAuthInbox.logoutSession({ requestId, traceId, session: authSession })
        ) satisfies LogoutResponse;
        dependencies.closeLoggedOutSessionSocket(authSession.sessionId);
        return toJsonResponse(loggedOut);
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

/**
 * The recorded answer of the logout a request id names, for a caller whose session no longer authenticates and whose
 * credentials are the ones that logout was made with; null when there is none to disclose.
 */
async function readReplayedLogout(
    context: Context,
    dependencies: ConfigRouteDependencies,
    identity: AppAuthInboxService.RequestIdentity & Readonly<{ sessionId: string; }>
): Promise<LogoutResponse | null> {
    const proof = readApiAuthCredentialProof(context.req);
    if (!proof) {
        return null;
    }
    const replay = await dependencies.appAuthInbox
        .replayLogoutSessionWithCredentialProof({ ...identity, ...proof });
    return replay === null ? null : requireAuthMutationResult(replay);
}

/** The session the logout named, which the repeat path needs to read the recorded logout by its whole key. */
function readLogoutSessionId(body: ApiMutationFailureJsonObject): string | undefined {
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    return sessionId.length > 0 ? sessionId : undefined;
}

function registerWebSocketTicketRoute(
    app: Hono,
    dependencies: ConfigRouteDependencies,
    rateLimit: RateLimiterPolicy
): void {
    app.post(
        '/api/auth/ws-ticket/requests/:requestId',
        (context) => webSocketTicketResponse(context, dependencies, rateLimit)
    );
}

async function webSocketTicketResponse(
    context: Context,
    dependencies: ConfigRouteDependencies,
    rateLimit: RateLimiterPolicy
): Promise<Response> {
    try {
        const requireSession = dependencies.requireTransportSession ?? dependencies.requireApiAuthSession;
        const authSession = await requireSession(context.req);
        const { requestId, traceId } = await readAuthMutationRequest(context);
        return await RateLimiter.tryToRunOrDefault<Response>(
            readRateLimiter('auth-ws-ticket', authSession.sessionId, rateLimit),
            async () => {
                return toJsonResponse<WebSocketTicketResponse>(
                    requireAuthMutationResult(
                        await dependencies.appAuthInbox.issueWebSocketTicket({
                            requestId,
                            traceId,
                            session: authSession,
                            ttlMs: dependencies.authentication.webSocketTicketTtlMs
                        })
                    )
                );
            },
            toApiMutationRateLimitResponse(
                context,
                'Too many websocket ticket requests',
                dependencies.authentication.rateLimits.windowMs
            )
        );
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

function registerAgentTicketIssueRoute(
    app: Hono,
    dependencies: ConfigRouteDependencies
): void {
    app.post(
        '/api/auth/agent-session-tickets/requests/:requestId',
        (context) => agentTicketIssueResponse(context, dependencies)
    );
}

async function agentTicketIssueResponse(
    context: Context,
    dependencies: ConfigRouteDependencies
): Promise<Response> {
    try {
        const authSession = await dependencies.requireApiAuthSession(context.req);
        const { requestId, traceId, body } = await readAuthMutationRequest(context);
        const agentIds = readAgentSessionTicketAgentIds(body);
        return toJsonResponse<AgentSessionTicketResponse>(
            requireAuthMutationResult(
                await dependencies.appAuthInbox.issueAgentSessionTickets({
                    requestId,
                    traceId,
                    session: authSession,
                    ticketTtlMs: dependencies.authentication.agentSessionTicketTtlMs,
                    agents: agentIds.map((agentId) => ({ agentId }))
                })
            )
        );
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

function registerAgentTicketConsumeRoute(
    app: Hono,
    dependencies: ConfigRouteDependencies
): void {
    app.post(
        '/api/auth/agent-session-tickets/consume/requests/:requestId',
        (context) => agentTicketConsumeResponse(context, dependencies)
    );
}

async function agentTicketConsumeResponse(
    context: Context,
    dependencies: ConfigRouteDependencies
): Promise<Response> {
    try {
        const { requestId, traceId, body } = await readAuthMutationRequest(context);
        const ticket = readAgentSessionTicket(body);
        return toJsonResponse(
            requireAuthMutationResult(
                await dependencies.appAuthInbox.consumeAgentSessionTicket({
                    requestId,
                    traceId,
                    ticket
                })
            ) satisfies AuthSession
        );
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

function readAgentSessionTicketAgentIds(
    request: ApiMutationFailureJsonObject
): readonly string[] {
    if (!Array.isArray(request.agentIds)) {
        throw new TypeError('agentIds must be a non-empty array');
    }
    const agentIds = request.agentIds
        .map((agentId) => typeof agentId === 'string' ? agentId.trim() : '')
        .filter((agentId) => agentId.length > 0);
    if (agentIds.length === 0) {
        throw new TypeError('agentIds must be a non-empty array');
    }
    if (agentIds.length > 6) {
        throw new TypeError('agentIds cannot contain more than 6 agents');
    }
    if (new Set(agentIds).size !== agentIds.length) {
        throw new TypeError('agentIds must be unique');
    }
    return agentIds;
}

function readAgentSessionTicket(request: ApiMutationFailureJsonObject): string {
    const ticket = typeof request.ticket === 'string' ? request.ticket.trim() : '';
    if (!ticket) {
        throw new TypeError('Agent session ticket is required.');
    }
    return ticket;
}
