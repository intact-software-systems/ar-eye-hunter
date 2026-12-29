import type { AuthSession, LoginRequest } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { validateAuthoritativeClientSnapshot } from '@shared/api/authoritative-state-validation.ts';
import { requireEpoch, requireExactKeys, requireString } from '@shared/api/exact-object-decoding.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { assertValidRallarRouteId } from '@shared/api/rallar-validation.ts';
import type { StateScope, UpsertClientPrincipalRequest } from '@shared/api/state-types.ts';

import { isolatedAccountRequest, sendApiHttpRequest } from '../api/send-api-http-request.ts';
import { toStateScopeHttpPath } from '../api/state-http-path.ts';
import { loginToApi, logoutFromApi } from './session-http-api.ts';

export interface IsolatedAccountDestination {
    readonly baseUrl: string;
    readonly scope: StateScope;
}

/** This proof never activates a session in the tab or opens a connection as the account. */
export async function signInIsolatedAccount(
    { baseUrl, scope }: IsolatedAccountDestination,
    request: LoginRequest,
    signal: AbortSignal
): Promise<AuthSession> {
    const account = await loginToApi(request, { authSession: null, requestId: crypto.randomUUID(), signal }, baseUrl);
    requireExactKeys(
        { ...account },
        ['clientId', 'username', 'sessionId', 'accessToken', 'expiresAtEpochMs'],
        'Account'
    );
    requireString(account.username, 'Username');
    requireString(account.sessionId, 'Session');
    requireString(account.accessToken, 'Account access');
    requireEpoch(account.expiresAtEpochMs, 'Expiry');
    const principal = encodeURIComponent(assertValidRallarRouteId(account.clientId));
    try {
        signal.throwIfAborted();
        const path = toStateScopeHttpPath(scope) + '/clients/' + principal + '/principal';
        const snapshot = await sendApiHttpRequest<UpsertClientPrincipalRequest, ApiJsonValue>({
            baseUrl,
            isolated: isolatedAccountRequest,
            path: toApiMutationRequestPath(path, crypto.randomUUID()),
            method: 'PUT',
            body: { username: account.username },
            options: { signal, authSession: account }
        });
        signal.throwIfAborted();
        validateAuthoritativeClientSnapshot(snapshot, scope);
        if (snapshot.principal.status !== 'active' || snapshot.principal.principalId !== account.clientId) {
            throw new TypeError('Account unavailable');
        }
        return account;
    }
    catch (error) {
        void signOutIsolatedAccount(baseUrl, account);
        throw error;
    }
}

export async function signOutIsolatedAccount(baseUrl: string, account: AuthSession): Promise<boolean> {
    try {
        return (await logoutFromApi({
            authSession: account,
            requestId: crypto.randomUUID(),
            signal: AbortSignal.timeout(5000)
        }, baseUrl)).loggedOut;
    }
    catch {
        return false;
    }
}
