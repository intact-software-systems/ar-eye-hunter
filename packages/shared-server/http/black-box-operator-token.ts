import type { JsonWireValue } from '../rallar-system/protocol/json-wire-identity.ts';
import {
    createRandomTokenId,
    decodeSignedJsonToken,
    isJsonWireObjectWithKeys,
    signJsonToken,
    type SignedJsonTokenRefusal
} from './signed-json-token.ts';

export const RALLAR_BLACK_BOX_OPERATOR_TOKEN_AUDIENCE = 'rallar-black-box-control-server' as const;
export const RALLAR_BLACK_BOX_OPERATOR_TOKEN_SCOPE = 'rallar-black-box:distributed-operator' as const;

export interface RallarBlackBoxOperatorTokenClaims {
    readonly aud: typeof RALLAR_BLACK_BOX_OPERATOR_TOKEN_AUDIENCE;
    readonly scope: typeof RALLAR_BLACK_BOX_OPERATOR_TOKEN_SCOPE;
    readonly sub: string;
    readonly sessionId: string;
    readonly iat: number;
    readonly exp: number;
    readonly jti: string;
}

export interface SignRallarBlackBoxOperatorTokenInput {
    readonly secret: string;
    readonly subject: string;
    readonly sessionId: string;
    readonly issuedAtEpochMs: number;
    readonly expiresAtEpochMs: number;
    readonly tokenId?: string;
}

export interface VerifyRallarBlackBoxOperatorTokenInput {
    readonly token?: string;
    readonly secret?: string;
    readonly nowEpochMs?: number;
}

export type RallarBlackBoxOperatorTokenVerifyResult =
    | Readonly<{ ok: true; claims: RallarBlackBoxOperatorTokenClaims; }>
    | Readonly<{
        ok: false;
        reason:
            | SignedJsonTokenRefusal
            | 'wrong-audience'
            | 'wrong-scope'
            | 'expired'
            | 'invalid-claims';
    }>;

interface DecodedOperatorTokenClaims {
    readonly aud: string;
    readonly scope: string;
    readonly sub: string;
    readonly sessionId: string;
    readonly iat: number;
    readonly exp: number;
    readonly jti: string;
}

export async function signRallarBlackBoxOperatorToken(
    input: SignRallarBlackBoxOperatorTokenInput
): Promise<string> {
    const secret = input.secret.trim();
    const issues = validateOperatorTokenSigningInput(input, secret);
    if (issues.length > 0) {
        throw new TypeError(issues[0]);
    }

    const claims: RallarBlackBoxOperatorTokenClaims = {
        aud: RALLAR_BLACK_BOX_OPERATOR_TOKEN_AUDIENCE,
        scope: RALLAR_BLACK_BOX_OPERATOR_TOKEN_SCOPE,
        sub: input.subject,
        sessionId: input.sessionId,
        iat: input.issuedAtEpochMs,
        exp: input.expiresAtEpochMs,
        jti: input.tokenId ?? createRandomTokenId()
    };
    return signJsonToken(claims, secret);
}

export async function verifyRallarBlackBoxOperatorToken(
    input: VerifyRallarBlackBoxOperatorTokenInput
): Promise<RallarBlackBoxOperatorTokenVerifyResult> {
    return decodeSignedJsonToken(input.token, input.secret).fold<RallarBlackBoxOperatorTokenVerifyResult>(
        (reason) => ({ ok: false, reason }),
        (claims) => toOperatorTokenClaimsVerifyResult(claims, input.nowEpochMs ?? Date.now())
    );
}

function validateOperatorTokenSigningInput(
    input: SignRallarBlackBoxOperatorTokenInput,
    secret: string
): readonly string[] {
    const issues: string[] = [];
    if (secret.length === 0) {
        issues.push('RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET is required');
    }
    if (input.subject.trim().length === 0) {
        issues.push('Operator token subject is required');
    }
    if (input.sessionId.trim().length === 0) {
        issues.push('Operator token session ID is required');
    }
    if (
        !Number.isFinite(input.issuedAtEpochMs) ||
        !Number.isFinite(input.expiresAtEpochMs) ||
        input.issuedAtEpochMs < 0 ||
        input.expiresAtEpochMs <= input.issuedAtEpochMs
    ) {
        issues.push('Operator token validity interval is invalid');
    }
    if (input.tokenId !== undefined && input.tokenId.trim().length === 0) {
        issues.push('Operator token ID must not be empty');
    }
    return issues;
}

function toOperatorTokenClaimsVerifyResult(
    claims: JsonWireValue,
    nowEpochMs: number
): RallarBlackBoxOperatorTokenVerifyResult {
    const parsed = decodeOperatorTokenClaims(claims);
    if (!parsed) {
        return { ok: false, reason: 'invalid-claims' };
    }
    if (parsed.aud !== RALLAR_BLACK_BOX_OPERATOR_TOKEN_AUDIENCE) {
        return { ok: false, reason: 'wrong-audience' };
    }
    if (parsed.scope !== RALLAR_BLACK_BOX_OPERATOR_TOKEN_SCOPE) {
        return { ok: false, reason: 'wrong-scope' };
    }
    if (parsed.exp <= nowEpochMs) {
        return { ok: false, reason: 'expired' };
    }

    return {
        ok: true,
        claims: {
            ...parsed,
            aud: RALLAR_BLACK_BOX_OPERATOR_TOKEN_AUDIENCE,
            scope: RALLAR_BLACK_BOX_OPERATOR_TOKEN_SCOPE
        }
    };
}

function decodeOperatorTokenClaims(
    claims: JsonWireValue
): DecodedOperatorTokenClaims | undefined {
    if (
        !isJsonWireObjectWithKeys(claims, [
            'aud',
            'scope',
            'sub',
            'sessionId',
            'iat',
            'exp',
            'jti'
        ])
    ) {
        return undefined;
    }
    if (
        typeof claims.aud !== 'string' ||
        typeof claims.scope !== 'string' ||
        typeof claims.sub !== 'string' ||
        typeof claims.sessionId !== 'string' ||
        typeof claims.iat !== 'number' ||
        typeof claims.exp !== 'number' ||
        typeof claims.jti !== 'string'
    ) {
        return undefined;
    }
    if (
        claims.sub.trim().length === 0 ||
        claims.sessionId.trim().length === 0 ||
        claims.jti.trim().length === 0 ||
        !Number.isFinite(claims.iat) ||
        !Number.isFinite(claims.exp) ||
        claims.iat < 0 ||
        claims.exp <= claims.iat
    ) {
        return undefined;
    }

    return {
        aud: claims.aud,
        scope: claims.scope,
        sub: claims.sub,
        sessionId: claims.sessionId,
        iat: claims.iat,
        exp: claims.exp,
        jti: claims.jti
    };
}
