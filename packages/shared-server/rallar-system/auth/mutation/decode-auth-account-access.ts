import type { JsonWireObject, JsonWireValue } from '../../protocol/json-wire-identity.ts';
import { normalizeAuthUsername } from '../credentials/normalize-auth-username.ts';
import {
    assertExactAuthPersistenceKeys,
    decodeAuthPersistenceObject,
    decodeAuthPersistenceString
} from '../persistence/auth-persistence-value-decoding.ts';
import { decodePersistedAuthSession } from '../persistence/persisted-auth-session.ts';

/** Checks the fields that the intent and the command to block or unblock an account have in common. */
export function decodeAuthAccountAccess(input: JsonWireObject): void {
    decodeAuthAdministeredAccount(input);
    if (input.status !== 'active' && input.status !== 'disabled') {
        throw new TypeError('Auth account status is invalid');
    }
}

/** Checks the administrator and the account that each of their commands names. */
export function decodeAuthAdministeredAccount(input: JsonWireObject): void {
    decodePersistedAuthSession(input.administrator);
    decodeAuthAccountTarget(input.target);
}

export function decodeNormalizedAuthUsername(input: JsonWireValue, label: string): string {
    const username = decodeAuthPersistenceString(input, label);
    if (normalizeAuthUsername(username) !== username) {
        throw new TypeError(`${label} is not normalized`);
    }
    return username;
}

function decodeAuthAccountTarget(input: JsonWireValue): void {
    const target = decodeAuthPersistenceObject(input, 'Auth account target');
    if (target.kind === 'client-id') {
        assertExactAuthPersistenceKeys(target, ['kind', 'clientId'], 'Auth account target');
        decodeAuthPersistenceString(target.clientId, 'Auth account target clientId');
        return;
    }
    if (target.kind !== 'username') {
        throw new TypeError('Auth account target kind is invalid');
    }
    assertExactAuthPersistenceKeys(target, ['kind', 'normalizedUsername'], 'Auth account target');
    decodeNormalizedAuthUsername(target.normalizedUsername, 'Auth account target username');
}
