import type { JsonWireObject } from '../../protocol/json-wire-identity.ts';
import { decodeAuthPersistenceString } from '../persistence/auth-persistence-value-decoding.ts';
import { decodePersistedAuthSession } from '../persistence/persisted-auth-session.ts';
import { decodeAuthPasswordVerifier } from './decode-auth-user-verifier-upgrade.ts';

/** Checks the fields that the intent and the command to change the own password have in common. */
export function decodeAuthPasswordChange(input: JsonWireObject): void {
    decodePersistedAuthSession(input.session);
    decodeAuthPersistenceString(input.provedPasswordHash, 'Auth password change provedPasswordHash');
    decodeAuthPasswordVerifier(input.verifier);
}
