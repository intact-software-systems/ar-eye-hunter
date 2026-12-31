import { decodeJsonWireValue, type JsonWireObject, type JsonWireValue } from '../../protocol/json-wire-identity.ts';
import { constantTimeAuthDigestEqual } from '../credentials/constant-time-auth-digest-equal.ts';
import {
    assertExactAuthPersistenceKeys,
    decodeAuthPersistenceObject,
    decodeAuthPersistenceString
} from './auth-persistence-value-decoding.ts';
import { decodeAuthPersistenceLifecycle } from './persisted-auth-session.ts';

export const AUTH_PASSWORD_RESETS_NAMESPACE = 'auth-users:password-reset';

/** The one code that can set a new password for this account. The plain code is stored nowhere. */
export interface PersistedPasswordReset extends JsonWireObject {
    readonly clientId: string;
    readonly codeDigest: string;
    readonly issuedAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}

export function decodePersistedPasswordReset(expectedClientId: string, input: JsonWireValue): PersistedPasswordReset {
    const label = 'Persisted password reset';
    const reset = decodeAuthPersistenceObject(decodeJsonWireValue(input, label), label);
    assertExactAuthPersistenceKeys(reset, ['clientId', 'codeDigest', 'issuedAtEpochMs', 'expiresAtEpochMs'], label);
    const clientId = decodeAuthPersistenceString(reset.clientId, `${label} clientId`);
    if (clientId !== expectedClientId) {
        throw new TypeError(`${label} names another client`);
    }
    return {
        clientId,
        codeDigest: decodeAuthPersistenceString(reset.codeDigest, `${label} codeDigest`),
        ...decodeAuthPersistenceLifecycle(reset, label)
    };
}

export function isPasswordResetAccepted(
    reset: PersistedPasswordReset | undefined,
    presented: Readonly<{ codeDigest: string; atEpochMs: number; }>
): boolean {
    return reset !== undefined &&
        constantTimeAuthDigestEqual(reset.codeDigest, presented.codeDigest) &&
        presented.atEpochMs < reset.expiresAtEpochMs;
}
