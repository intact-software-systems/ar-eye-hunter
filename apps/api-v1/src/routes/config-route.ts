import { Hono, type Context } from 'hono';

import { signRallarBlackBoxOperatorToken } from '@shared-server/http/black-box-operator-token.ts';
import type { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import type { ApiConfigResponse, PlatformBuild, ServerTimeResponse } from '@shared/api/api-config.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

import type {
    ApiV1AuthenticationConfiguration,
    ApiV1OperatorTokenConfiguration
} from '../configuration/api-v1-configuration.ts';
import { toAuthErrorResponse } from '../services/request-auth-service.ts';
import { toJsonResponse } from './auth/auth-mutation-route-support.ts';
import { registerAuthCredentialMutationRoutes } from './auth/register-auth-credential-mutation-routes.ts';
import { registerAuthUserMutationRoutes } from './auth/register-auth-user-mutation-routes.ts';

export interface ConfigRouteDependencies {
    readonly requireTransportSession?: ConfigRouteDependencies['requireApiAuthSession'];
    readonly requireApiAuthSession: (
        req: { header(name: string): string | undefined; }
    ) => Promise<IssuedAuthSession>;
    readonly now: () => number;
    readonly createTokenId: () => string;
    readonly appAuthInbox: Pick<
        AppAuthInboxService,
        | 'registerUser'
        | 'upgradeUserVerifier'
        | 'issueSession'
        | 'logoutSession'
        | 'replayLogoutSessionWithCredentialProof'
        | 'issueWebSocketTicket'
        | 'issueAgentSessionTickets'
        | 'consumeAgentSessionTicket'
    >;
    /**
     * Closes the socket this process holds for a session whose logout has just committed, so nothing reaches it while
     * its logout frame waits to be delivered. A session whose socket is on another process is closed there, after that
     * process's attempt to write the frame.
     */
    readonly closeLoggedOutSessionSocket: (sessionId: string) => void;
    readonly passwordDerivationAdmission: AuthPasswordDerivationAdmission;
    readonly authUserRepository: AuthUserRepository;
    readonly authentication: Pick<
        ApiV1AuthenticationConfiguration,
        | 'adminClientIds'
        | 'agentSessionTicketTtlMs'
        | 'rateLimits'
        | 'registrationInvitationCode'
        | 'registrationMode'
        | 'sessionTtlMs'
        | 'staticClients'
        | 'webSocketTicketTtlMs'
    >;
    readonly operatorToken: ApiV1OperatorTokenConfiguration;
    readonly publicConfiguration: Omit<ApiConfigResponse, 'wsTopicPolicy'>;
    /** Stated on every clock answer, never on `/api/config`, which a page reads only once per connect. */
    readonly build: PlatformBuild | null;
    /** Read per request: a topic declared after the server was composed is part of the policy. */
    readonly getWsTopicPolicy: () => RallarServerWsTopicPolicy;
}

export function registerConfigRoutes(
    app: Hono,
    dependencies: ConfigRouteDependencies
): void {
    app.get(
        '/api/config',
        (c) =>
            c.json(
                {
                    ...dependencies.publicConfiguration,
                    wsTopicPolicy: dependencies.getWsTopicPolicy()
                } satisfies ApiConfigResponse
            )
    );

    app.get('/api/time', (context) => {
        const observation: ServerTimeResponse = {
            serverPeerId: dependencies.publicConfiguration.clockPeerId ?? dependencies.publicConfiguration.serverPeerId,
            serverNowEpochMs: dependencies.now(),
            build: dependencies.build
        };
        context.header('cache-control', 'no-store');
        return context.json(observation);
    });

    registerAuthUserMutationRoutes(app, dependencies);
    registerAuthCredentialMutationRoutes(app, dependencies);

    app.post(
        '/api/black-box/control-token',
        (context) => issueBlackBoxControlTokenResponse(context, dependencies)
    );
}

async function issueBlackBoxControlTokenResponse(
    context: Context,
    dependencies: ConfigRouteDependencies
): Promise<Response> {
    try {
        const authSession = await dependencies.requireApiAuthSession(context.req);
        const configuration = dependencies.operatorToken;
        if (configuration.mode === 'disabled') {
            return toJsonResponse(
                { error: 'Black-box operator token broker is not configured.' },
                503
            );
        }
        if (
            configuration.allowedClientIds.length > 0 &&
            !configuration.allowedClientIds.includes(authSession.clientId)
        ) {
            throw new Error(
                'Forbidden: black-box operator token is not allowed for this client'
            );
        }

        const ttlMs = configuration.ttlMs;
        const issuedAtEpochMs = dependencies.now();
        const expiresAtEpochMs = issuedAtEpochMs + ttlMs;
        const token = await signRallarBlackBoxOperatorToken({
            secret: configuration.secret,
            subject: authSession.username || authSession.clientId,
            sessionId: authSession.sessionId,
            issuedAtEpochMs,
            expiresAtEpochMs,
            tokenId: dependencies.createTokenId()
        });
        return toJsonResponse(
            {
                tokenType: 'Bearer',
                token,
                issuedAtEpochMs,
                expiresAtEpochMs,
                ttlMs
            } as const
        );
    }
    catch (error) {
        return toAuthRouteErrorResponse(
            context,
            error instanceof Error ? error : new Error(String(error))
        );
    }
}

function toAuthRouteErrorResponse(
    context: Context,
    error: Error
): Response {
    const message = error.message;
    if (message.includes('already exists')) {
        return context.json({ error: message }, 409);
    }
    if (message.startsWith('Bad Request:')) {
        return context.json({ error: message }, 400);
    }
    if (message.startsWith('Forbidden:')) {
        return context.json({ error: message }, 403);
    }

    return toAuthErrorResponse(context, error);
}
