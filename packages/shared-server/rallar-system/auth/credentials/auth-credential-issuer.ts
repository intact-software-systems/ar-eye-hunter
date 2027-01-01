import { toBase64Url } from '@shared/encoding/base64url.ts';

import { toPasswordResetCode } from './password-reset-code.ts';

export interface AuthCredentialIssuer {
    readonly issueAccessToken: (sessionId: string) => Promise<string>;
    readonly issueWebSocketTicket: (requestId: string, sessionId: string) => Promise<string>;
    readonly issueAgentTicket: (requestId: string, agentId: string, sessionId: string) => Promise<string>;
    readonly issuePasswordResetCode: (requestId: string, account: string) => Promise<string>;
}

export function createHmacAuthCredentialIssuer(secret: string): AuthCredentialIssuer {
    if (!isValidAuthCredentialSecret(secret)) {
        throw new Error('RALLAR_AUTH_CREDENTIAL_SECRET must contain at least 32 characters');
    }
    const normalizedSecret = secret.trim();
    return {
        issueAccessToken: async (sessionId) =>
            toBase64Url(await signCredential(normalizedSecret, 'access-token', [sessionId])),
        issueWebSocketTicket: async (requestId, sessionId) =>
            toBase64Url(await signCredential(normalizedSecret, 'ws-ticket', [requestId, sessionId])),
        issueAgentTicket: async (requestId, agentId, sessionId) =>
            toBase64Url(await signCredential(normalizedSecret, 'agent-ticket', [requestId, agentId, sessionId])),
        issuePasswordResetCode: async (requestId, account) =>
            toPasswordResetCode(await signCredential(normalizedSecret, 'password-reset', [requestId, account]))
    };
}

export function isValidAuthCredentialSecret(secret: unknown): secret is string {
    return typeof secret === 'string' && secret.trim().length >= 32;
}

async function signCredential(
    secret: string,
    purpose: string,
    identity: readonly string[]
): Promise<Uint8Array> {
    const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );
    const signature = await crypto.subtle.sign(
        'HMAC',
        key,
        new TextEncoder().encode(
            JSON.stringify({
                domain: 'rallar-auth-credential-v1',
                purpose,
                identity
            })
        )
    );
    return new Uint8Array(signature);
}
