import type { AuthCredentialIssuer } from '../credentials/auth-credential-issuer.ts';
import { hashAuthSecret } from '../credentials/hash-auth-secret.ts';
import { hashPasswordResetCode } from '../credentials/password-reset-code.ts';
import type {
    AuthMutationCommand,
    AuthMutationIntent,
    AuthMutationPublicResult,
    AuthMutationResult
} from './auth-mutation-contracts.ts';
import { deriveAuthMutationId } from './derive-auth-mutation-id.ts';
import { toAuthAccountTargetIdentity } from './to-auth-account-target-identity.ts';

type AuthMutationPublicResultRequest = AuthMutationIntent | AuthMutationCommand;

export async function toAuthMutationPublicResult(
    request: AuthMutationPublicResultRequest,
    result: AuthMutationResult,
    credentialIssuer: AuthCredentialIssuer
): Promise<AuthMutationPublicResult> {
    switch (request.kind) {
        case 'register-user':
            return toRegisteredUserPublicResult(result);
        case 'upgrade-user-verifier':
            return {
                outcome: requireResultKind(result, 'user-verifier-upgrade').outcome,
                passwordHash: request.verifier.passwordHash
            };
        case 'logout-session':
            return toLoggedOutPublicResult(result);
        case 'issue-session':
            return await toIssuedSessionPublicResult(request, result, credentialIssuer);
        case 'issue-ws-ticket':
            return await toIssuedWebSocketTicketPublicResult(request, result, credentialIssuer);
        case 'consume-agent-ticket':
            return await toConsumedAgentTicketPublicResult(result, credentialIssuer);
        case 'issue-agent-tickets':
            return await toIssuedAgentTicketsPublicResult(request, result, credentialIssuer);
        case 'set-account-access': {
            const receipt = requireResultKind(result, 'account-access-set');
            return {
                clientId: receipt.clientId,
                username: receipt.username,
                blocked: receipt.status === 'disabled',
                endedSessionCount: receipt.endedSessionCount
            };
        }
        case 'issue-password-reset':
            return await toIssuedPasswordResetPublicResult(request, result, credentialIssuer);
        case 'change-password':
        case 'reset-password': {
            const { username, status, endedSessionCount } = requireResultKind(result, 'password-replaced');
            return { username, blocked: status === 'disabled', endedSessionCount };
        }
    }
}

function toRegisteredUserPublicResult(result: AuthMutationResult): AuthMutationPublicResult {
    if (!('registeredAtEpochMs' in result)) {
        throw new Error('Auth registration result kind differs');
    }
    return {
        clientId: result.clientId,
        username: result.username,
        displayName: result.displayName,
        registeredAtEpochMs: result.registeredAtEpochMs
    };
}

function toLoggedOutPublicResult(result: AuthMutationResult): AuthMutationPublicResult {
    if (!('loggedOut' in result)) {
        throw new Error('Auth logout result kind differs');
    }
    return { loggedOut: result.loggedOut };
}

async function toIssuedSessionPublicResult(
    request: Extract<AuthMutationPublicResultRequest, { kind: 'issue-session'; }>,
    result: AuthMutationResult,
    credentialIssuer: AuthCredentialIssuer
): Promise<AuthMutationPublicResult> {
    const receipt = requireResultKind(result, 'session-issued');
    const expected = 'session' in request
        ? request.session
        : {
            clientId: request.clientId,
            username: request.username,
            sessionId: await deriveAuthMutationId('session', [
                request.requestId,
                request.authority.normalizedUsername,
                request.clientId
            ])
        };
    if (
        receipt.clientId !== expected.clientId ||
        receipt.username !== expected.username ||
        receipt.sessionId !== expected.sessionId
    ) {
        throw new Error('Auth session result identity differs');
    }
    const accessToken = await resolveAccessToken(
        credentialIssuer,
        receipt.sessionId,
        receipt.accessTokenDigest
    );
    return {
        clientId: receipt.clientId,
        username: receipt.username,
        accessToken,
        sessionId: receipt.sessionId,
        expiresAtEpochMs: receipt.expiresAtEpochMs
    };
}

async function toIssuedWebSocketTicketPublicResult(
    request: Extract<AuthMutationPublicResultRequest, { kind: 'issue-ws-ticket'; }>,
    result: AuthMutationResult,
    credentialIssuer: AuthCredentialIssuer
): Promise<AuthMutationPublicResult> {
    const receipt = requireResultKind(result, 'ws-ticket-issued');
    const expectedSessionId = 'authority' in request ? request.authority.sessionId : request.ticketRecord.sessionId;
    if (receipt.sessionId !== expectedSessionId) {
        throw new Error('Auth websocket ticket result identity differs');
    }
    const ticket = await credentialIssuer.issueWebSocketTicket(request.requestId, receipt.sessionId);
    await requireCredentialDigest(ticket, receipt.ticketDigest);
    return {
        ticket,
        sessionId: receipt.sessionId,
        expiresAtEpochMs: receipt.expiresAtEpochMs
    };
}

async function toIssuedPasswordResetPublicResult(
    request: Extract<AuthMutationPublicResultRequest, { kind: 'issue-password-reset'; }>,
    result: AuthMutationResult,
    credentialIssuer: AuthCredentialIssuer
): Promise<AuthMutationPublicResult> {
    const { clientId, username, codeDigest, expiresAtEpochMs } = requireResultKind(result, 'password-reset-issued');
    const code = await credentialIssuer.issuePasswordResetCode(
        request.requestId,
        toAuthAccountTargetIdentity(request.target)
    );
    if (await hashPasswordResetCode(code) !== codeDigest) {
        throw new Error('Auth password reset result code digest differs');
    }
    return { clientId, username, code, expiresAtEpochMs };
}

async function toConsumedAgentTicketPublicResult(
    result: AuthMutationResult,
    credentialIssuer: AuthCredentialIssuer
): Promise<AuthMutationPublicResult> {
    const receipt = requireResultKind(result, 'agent-ticket-consumed');
    const accessToken = await resolveAccessToken(
        credentialIssuer,
        receipt.sessionId,
        receipt.accessTokenDigest
    );
    return {
        clientId: receipt.clientId,
        username: receipt.username,
        accessToken,
        sessionId: receipt.sessionId,
        issuedAtEpochMs: receipt.issuedAtEpochMs,
        expiresAtEpochMs: receipt.expiresAtEpochMs
    };
}

async function toIssuedAgentTicketsPublicResult(
    request: Extract<AuthMutationPublicResultRequest, { kind: 'issue-agent-tickets'; }>,
    result: AuthMutationResult,
    credentialIssuer: AuthCredentialIssuer
): Promise<AuthMutationPublicResult> {
    const receipt = requireResultKind(result, 'agent-tickets-issued');
    const expectedTickets = 'agentIds' in request
        ? await Promise.all(
            request.agentIds.map(async (agentId) => ({
                agentId,
                sessionId: await deriveAuthMutationId('agent-session', [
                    request.requestId,
                    request.authority.clientId,
                    agentId
                ])
            }))
        )
        : request.tickets;
    if (
        receipt.tickets.length !== expectedTickets.length ||
        receipt.tickets.some(
            (ticket, index) =>
                ticket.agentId !== expectedTickets[index]?.agentId ||
                ticket.sessionId !== expectedTickets[index]?.sessionId
        )
    ) {
        throw new Error('Auth agent ticket result identity differs');
    }
    return {
        tickets: await Promise.all(
            receipt.tickets.map(async (ticket) => {
                const plaintext = await credentialIssuer.issueAgentTicket(
                    request.requestId,
                    ticket.agentId,
                    ticket.sessionId
                );
                await requireCredentialDigest(plaintext, ticket.ticketDigest);
                return {
                    agentId: ticket.agentId,
                    ticket: plaintext,
                    sessionId: ticket.sessionId,
                    expiresAtEpochMs: ticket.expiresAtEpochMs
                };
            })
        )
    };
}

function requireResultKind<K extends Extract<AuthMutationResult, { kind: string; }>['kind']>(
    result: AuthMutationResult,
    kind: K
): Extract<AuthMutationResult, { kind: K; }> {
    if (
        typeof result !== 'object' ||
        result === null ||
        !('kind' in result) ||
        result.kind !== kind
    ) {
        throw new Error(`Auth AppInbox result kind differs: ${kind}`);
    }
    return result as Extract<AuthMutationResult, { kind: K; }>;
}

async function resolveAccessToken(
    credentialIssuer: AuthCredentialIssuer,
    sessionId: string,
    expectedDigest: string
): Promise<string> {
    const derived = await credentialIssuer.issueAccessToken(sessionId);
    await requireCredentialDigest(derived, expectedDigest);
    return derived;
}

async function requireCredentialDigest(plaintext: string, expectedDigest: string): Promise<void> {
    if ((await hashAuthSecret(plaintext)) !== expectedDigest) {
        throw new Error('Auth AppInbox result credential digest differs');
    }
}
