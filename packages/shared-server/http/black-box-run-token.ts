import { Either } from '@shared/resilience/Either.ts';

import type { JsonWireValue } from '../rallar-system/protocol/json-wire-identity.ts';
import {
    decodeSignedJsonToken,
    isJsonWireObjectWithKeys,
    signJsonToken,
    type SignedJsonTokenRefusal
} from './signed-json-token.ts';

/** Its own audience: operator tokens are signed with the same secret, and neither may pass for the other. */
const RUN_TOKEN_AUDIENCE = 'rallar-black-box-control-agent';

/** The one agent of the one run a token is for. The creation time tells the run from a later one of the same name. */
export interface RallarBlackBoxRunTokenSubject {
    readonly runId: string;
    readonly agentId: string;
    readonly runCreatedAtEpochMs: number;
}

export interface SignRallarBlackBoxRunTokenInput {
    readonly secret: string;
    readonly subject: RallarBlackBoxRunTokenSubject;
    readonly issuedAtEpochMs: number;
    readonly expiresAtEpochMs: number;
    readonly tokenId: string;
}

export interface VerifyRallarBlackBoxRunTokenInput {
    /** Undefined when the agent presents none. */
    readonly token: string | undefined;
    readonly secret: string;
    readonly subject: RallarBlackBoxRunTokenSubject;
    readonly nowEpochMs: number;
}

export type RallarBlackBoxRunTokenRefusal = SignedJsonTokenRefusal | 'invalid-claims' | 'wrong-subject' | 'expired';

interface RunTokenClaims extends RallarBlackBoxRunTokenSubject {
    readonly exp: number;
}

export function signRallarBlackBoxRunToken(input: SignRallarBlackBoxRunTokenInput): string {
    return signJsonToken({
        aud: RUN_TOKEN_AUDIENCE,
        runId: input.subject.runId,
        agentId: input.subject.agentId,
        runCreatedAtEpochMs: input.subject.runCreatedAtEpochMs,
        iat: input.issuedAtEpochMs,
        exp: input.expiresAtEpochMs,
        jti: input.tokenId
    }, input.secret);
}

export function verifyRallarBlackBoxRunToken(
    { token, secret, subject, nowEpochMs }: VerifyRallarBlackBoxRunTokenInput
): Either<RallarBlackBoxRunTokenRefusal, RallarBlackBoxRunTokenSubject> {
    return decodeSignedJsonToken(token, secret).flatMap<RallarBlackBoxRunTokenRefusal, RallarBlackBoxRunTokenSubject>(
        (refusal) => Either.ofLeft(refusal),
        (value) => {
            const claims = decodeRunTokenClaims(value);
            if (claims === undefined) {
                return Either.ofLeft('invalid-claims');
            }
            if (
                claims.runId !== subject.runId || claims.agentId !== subject.agentId ||
                claims.runCreatedAtEpochMs !== subject.runCreatedAtEpochMs
            ) {
                return Either.ofLeft('wrong-subject');
            }
            return claims.exp <= nowEpochMs ? Either.ofLeft('expired') : Either.ofRight(subject);
        }
    );
}

function decodeRunTokenClaims(claims: JsonWireValue): RunTokenClaims | undefined {
    if (
        !isJsonWireObjectWithKeys(claims, ['aud', 'runId', 'agentId', 'runCreatedAtEpochMs', 'iat', 'exp', 'jti']) ||
        claims.aud !== RUN_TOKEN_AUDIENCE ||
        typeof claims.runId !== 'string' ||
        typeof claims.agentId !== 'string' ||
        typeof claims.runCreatedAtEpochMs !== 'number' ||
        typeof claims.exp !== 'number'
    ) {
        return undefined;
    }
    return {
        runId: claims.runId,
        agentId: claims.agentId,
        runCreatedAtEpochMs: claims.runCreatedAtEpochMs,
        exp: claims.exp
    };
}
