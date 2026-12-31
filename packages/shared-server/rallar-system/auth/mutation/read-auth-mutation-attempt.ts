import type { AuthMutationService } from '../auth-mutation-service.ts';
import type { AuthCredentialIssuer } from '../credentials/auth-credential-issuer.ts';
import { hashAuthSecret } from '../credentials/hash-auth-secret.ts';
import { hashPasswordResetCode } from '../credentials/password-reset-code.ts';
import { materializeAuthUserRegistration } from '../login/prepare-auth-user-registration.ts';
import type {
    AuthMutationCommand,
    AuthMutationFacts,
    AuthMutationIntent,
    AuthMutationRead
} from './auth-mutation-contracts.ts';
import { deriveAuthMutationId } from './derive-auth-mutation-id.ts';
import { toAuthAccountTargetIdentity } from './to-auth-account-target-identity.ts';

/** What one handling attempt knows of its own AppInbox row before it reads state. */
export interface AuthMutationAttempt {
    readonly traceId: string;
    /** The row number the inbox gave this request; a WebSocket ticket issue stores it as the ticket's version. */
    readonly inboxRowNumber: number;
}

interface AuthMutationCommandFacts {
    readonly capturedAtEpochMs: number;
    readonly inboxRowNumber: number;
}

interface AuthMutationAttemptRead {
    readonly command: AuthMutationCommand;
    readonly facts: AuthMutationFacts;
    readonly authoritativeState: AuthMutationRead;
}

export async function readAuthMutationAttempt(
    intent: AuthMutationIntent,
    attempt: AuthMutationAttempt,
    dependencies: Readonly<{
        credentialIssuer: AuthCredentialIssuer;
        mutationService: Pick<AuthMutationService, 'read' | 'serviceId'>;
        nowEpochMs: () => number;
    }>
): Promise<AuthMutationAttemptRead> {
    const command = await readAuthMutationCommand(
        intent,
        { capturedAtEpochMs: dependencies.nowEpochMs(), inboxRowNumber: attempt.inboxRowNumber },
        dependencies.credentialIssuer
    );
    return {
        command,
        facts: { kind: command.kind, serviceId: dependencies.mutationService.serviceId, traceId: attempt.traceId },
        authoritativeState: await dependencies.mutationService.read(command)
    };
}

async function readAuthMutationCommand(
    intent: AuthMutationIntent,
    { capturedAtEpochMs, inboxRowNumber }: AuthMutationCommandFacts,
    credentialIssuer: AuthCredentialIssuer
): Promise<AuthMutationCommand> {
    switch (intent.kind) {
        case 'register-user':
            return await readUserRegistrationCommand(intent, capturedAtEpochMs);
        case 'upgrade-user-verifier':
            return {
                version: 1,
                kind: intent.kind,
                requestId: intent.requestId,
                capturedAtEpochMs,
                expected: intent.expected,
                verifier: intent.verifier
            };
        case 'issue-session': {
            const sessionId = await deriveAuthMutationId('session', [
                intent.requestId,
                intent.authority.normalizedUsername,
                intent.clientId
            ]);
            const accessToken = await credentialIssuer.issueAccessToken(sessionId);
            return {
                version: 1,
                kind: intent.kind,
                requestId: intent.requestId,
                capturedAtEpochMs,
                authority: intent.authority,
                session: {
                    clientId: intent.clientId,
                    username: intent.username,
                    sessionId,
                    accessTokenDigest: await hashAuthSecret(accessToken),
                    issuedAtEpochMs: capturedAtEpochMs,
                    expiresAtEpochMs: capturedAtEpochMs + intent.ttlMs
                }
            };
        }
        case 'logout-session':
            return {
                version: 1,
                kind: intent.kind,
                requestId: intent.requestId,
                capturedAtEpochMs,
                expected: intent.expected
            };
        case 'issue-ws-ticket': {
            const ticket = await credentialIssuer.issueWebSocketTicket(
                intent.requestId,
                intent.authority.sessionId
            );
            return {
                version: 1,
                kind: intent.kind,
                requestId: intent.requestId,
                capturedAtEpochMs,
                ticketRecord: {
                    ticketDigest: await hashAuthSecret(ticket),
                    accessTokenDigest: intent.authority.accessTokenDigest,
                    sessionId: intent.authority.sessionId,
                    clientId: intent.authority.clientId,
                    issuedAtEpochMs: capturedAtEpochMs,
                    expiresAtEpochMs: capturedAtEpochMs + intent.ttlMs,
                    generationVersion: inboxRowNumber
                }
            };
        }
        case 'issue-agent-tickets': {
            const tickets = [];
            for (const agentId of intent.agentIds) {
                const sessionId = await deriveAuthMutationId('agent-session', [
                    intent.requestId,
                    intent.authority.clientId,
                    agentId
                ]);
                const accessToken = await credentialIssuer.issueAccessToken(sessionId);
                const ticket = await credentialIssuer.issueAgentTicket(intent.requestId, agentId, sessionId);
                tickets.push({
                    agentId,
                    sessionId,
                    accessTokenDigest: await hashAuthSecret(accessToken),
                    ticketDigest: await hashAuthSecret(ticket),
                    clientId: intent.authority.clientId,
                    username: intent.authority.username,
                    issuedAtEpochMs: capturedAtEpochMs,
                    sessionExpiresAtEpochMs: intent.authority.expiresAtEpochMs,
                    ticketExpiresAtEpochMs: Math.min(
                        intent.authority.expiresAtEpochMs,
                        capturedAtEpochMs + intent.ticketTtlMs
                    )
                });
            }
            return {
                version: 1,
                kind: intent.kind,
                requestId: intent.requestId,
                capturedAtEpochMs,
                authority: intent.authority,
                tickets
            };
        }
        case 'consume-agent-ticket':
            return {
                version: 1,
                kind: intent.kind,
                requestId: intent.requestId,
                capturedAtEpochMs,
                ticketDigest: intent.ticketDigest
            };
        case 'set-account-access':
            return toAccountAccessCommand(intent, capturedAtEpochMs);
        case 'issue-password-reset': {
            const { version, kind, requestId, administrator, target, ttlMs } = intent;
            const code = await credentialIssuer.issuePasswordResetCode(requestId, toAuthAccountTargetIdentity(target));
            return {
                version,
                kind,
                requestId,
                capturedAtEpochMs,
                administrator,
                target,
                codeDigest: await hashPasswordResetCode(code),
                expiresAtEpochMs: capturedAtEpochMs + ttlMs
            };
        }
        case 'change-password':
        case 'reset-password':
            return { ...intent, capturedAtEpochMs };
    }
}

async function readUserRegistrationCommand(
    intent: Extract<AuthMutationIntent, { kind: 'register-user'; }>,
    capturedAtEpochMs: number
): Promise<AuthMutationCommand> {
    return {
        version: 1,
        kind: intent.kind,
        requestId: intent.requestId,
        capturedAtEpochMs,
        user: materializeAuthUserRegistration(intent.registration, {
            clientId: await deriveAuthMutationId('user', [
                intent.requestId,
                intent.registration.normalizedUsername
            ]),
            capturedAtEpochMs
        })
    };
}

function toAccountAccessCommand(
    intent: Extract<AuthMutationIntent, { kind: 'set-account-access'; }>,
    capturedAtEpochMs: number
): AuthMutationCommand {
    return {
        version: 1,
        kind: intent.kind,
        requestId: intent.requestId,
        capturedAtEpochMs,
        administrator: intent.administrator,
        target: intent.target,
        status: intent.status
    };
}
