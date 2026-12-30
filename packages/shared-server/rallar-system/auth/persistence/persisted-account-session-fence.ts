import { decodeJsonWireValue, type JsonWireObject, type JsonWireValue } from '../../protocol/json-wire-identity.ts';
import {
    assertExactAuthPersistenceKeys,
    decodeAuthPersistenceObject,
    decodeAuthPersistenceString,
    decodeAuthPersistenceTimestamp
} from './auth-persistence-value-decoding.ts';

export const AUTH_ACCOUNT_SESSION_FENCES_NAMESPACE = 'auth-users:session-fence';

export interface PersistedAccountSessionFence extends JsonWireObject {
    readonly clientId: string;
    readonly advancedAtEpochMs: number;
}

export function decodePersistedAccountSessionFence(
    expectedClientId: string,
    input: JsonWireValue
): PersistedAccountSessionFence {
    const label = 'Persisted account session fence';
    const fence = decodeAuthPersistenceObject(decodeJsonWireValue(input, label), label);
    assertExactAuthPersistenceKeys(fence, ['clientId', 'advancedAtEpochMs'], label);
    const clientId = decodeAuthPersistenceString(fence.clientId, `${label} clientId`);
    if (clientId !== expectedClientId) {
        throw new TypeError(`${label} names another client`);
    }
    return {
        clientId,
        advancedAtEpochMs: decodeAuthPersistenceTimestamp(fence.advancedAtEpochMs, `${label} advancedAtEpochMs`)
    };
}
