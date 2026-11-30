import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import { AUTH_PASSWORD_ALGORITHM, type AuthPasswordVerifier } from '../credentials/auth-password-verifier.ts';
import {
    assertExactAuthPersistenceKeys,
    decodeAuthPersistenceObject,
    decodeAuthPersistenceString,
    decodeAuthPersistenceTimestamp,
    decodePositiveAuthPersistenceInteger
} from '../persistence/auth-persistence-value-decoding.ts';
import type { AuthUserVerifierUpgradeExpected } from './auth-mutation-contracts.ts';

export function decodeAuthUserVerifierUpgradeExpected(input: JsonWireValue): AuthUserVerifierUpgradeExpected {
    const expected = decodeAuthPersistenceObject(input, 'Auth verifier upgrade expectation');
    assertExactAuthPersistenceKeys(
        expected,
        ['clientId', 'normalizedUsername', 'userRevision', 'passwordHash'],
        'Auth verifier upgrade expectation'
    );
    return {
        clientId: decodeAuthPersistenceString(expected.clientId, 'Auth verifier upgrade clientId'),
        normalizedUsername: decodeAuthPersistenceString(
            expected.normalizedUsername,
            'Auth verifier upgrade normalizedUsername'
        ),
        userRevision: decodeAuthPersistenceTimestamp(expected.userRevision, 'Auth verifier upgrade userRevision'),
        passwordHash: decodeAuthPersistenceString(expected.passwordHash, 'Auth verifier upgrade passwordHash')
    };
}

export function decodeAuthPasswordVerifier(input: JsonWireValue): AuthPasswordVerifier {
    const verifier = decodeAuthPersistenceObject(input, 'Auth password verifier');
    assertExactAuthPersistenceKeys(
        verifier,
        ['passwordHash', 'passwordSalt', 'passwordAlgorithm', 'passwordIterations'],
        'Auth password verifier'
    );
    if (verifier.passwordAlgorithm !== AUTH_PASSWORD_ALGORITHM) {
        throw new TypeError('Auth password verifier algorithm is invalid');
    }
    return {
        passwordHash: decodeAuthPersistenceString(verifier.passwordHash, 'Auth password verifier hash'),
        passwordSalt: decodeAuthPersistenceString(verifier.passwordSalt, 'Auth password verifier salt'),
        passwordAlgorithm: verifier.passwordAlgorithm,
        passwordIterations: decodePositiveAuthPersistenceInteger(
            verifier.passwordIterations,
            'Auth password verifier iterations'
        )
    };
}
