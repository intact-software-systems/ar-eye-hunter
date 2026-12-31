import type { JsonWireObject } from '../../protocol/json-wire-identity.ts';
import { decodeAuthPersistenceString } from '../persistence/auth-persistence-value-decoding.ts';
import { decodePersistedAuthSession } from '../persistence/persisted-auth-session.ts';
import { decodeNormalizedAuthUsername } from './decode-auth-account-access.ts';
import { decodeAuthPasswordVerifier } from './decode-auth-user-verifier-upgrade.ts';

/** Checks the fields that the intent and the command to change the own password have in common. */
export function decodeAuthPasswordChange(input: JsonWireObject): void {
    decodePersistedAuthSession(input.session);
    decodeAuthPersistenceString(input.provedPasswordHash, 'Auth password change provedPasswordHash');
    decodeAuthPasswordVerifier(input.verifier);
}

/** Checks the fields that the intent and the command to set a password with a code have in common. */
export function decodeAuthPasswordReset(input: JsonWireObject): void {
    decodeNormalizedAuthUsername(input.normalizedUsername, 'Auth password reset username');
    decodeAuthPersistenceString(input.codeDigest, 'Auth password reset codeDigest');
    decodeAuthPasswordVerifier(input.verifier);
}
