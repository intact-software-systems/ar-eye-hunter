import type { AuthSession } from '@shared/api/api-config.ts';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';

import { resolveBlackBoxControlToken, type BlackBoxControlTokenSession } from '../../../control-operator-token.ts';
import type {
    ControlEndpointRequest,
    ControlRunManagerFetch
} from '../../../control-run-manager/control-endpoint-request.ts';
import {
    TRUSTED_RECIPE_CONSOLE_CONTROL_CREDENTIAL_POLICY,
    type RecipeConsoleControlCredentialPolicy
} from '../../../recipe-console/control/control-credential-policy.ts';

/** With what the runner's panels ask the control server for the signed-in operator. */
interface RunnerControlAccess {
    readonly apiBaseUrl: string;
    /** Undefined while nobody is signed in. */
    readonly authSession: AuthSession | undefined;
    /** From the address the page was opened with. */
    readonly credentialPolicy: RecipeConsoleControlCredentialPolicy;
}

interface RunnerControlContext {
    readonly credentialPolicy: RecipeConsoleControlCredentialPolicy;
    readonly fetchFn: ControlRunManagerFetch;
}

/** Outside the page nobody is signed in, so no token is asked for. */
const RunnerControlAccessContext = createContext<RunnerControlContext>({
    credentialPolicy: TRUSTED_RECIPE_CONSOLE_CONTROL_CREDENTIAL_POLICY,
    fetchFn: (input, init) => fetch(input, init)
});

/** The panels below it share one operator token. */
export function RunnerControlAccessProvider(
    { apiBaseUrl, authSession, credentialPolicy, children }: RunnerControlAccess & { readonly children?: ReactNode; }
) {
    const context = useMemo(
        () => ({ credentialPolicy, fetchFn: createRunnerControlFetch({ apiBaseUrl, authSession, credentialPolicy }) }),
        [apiBaseUrl, authSession, credentialPolicy]
    );
    return <RunnerControlAccessContext value={context}>{children}</RunnerControlAccessContext>;
}

export function useRunnerControlCredentialPolicy(): RecipeConsoleControlCredentialPolicy {
    return useContext(RunnerControlAccessContext).credentialPolicy;
}

export function useRunnerControlEndpointRequest(): (
    input: Pick<ControlEndpointRequest, 'baseUrl' | 'token'>
) => ControlEndpointRequest {
    const { fetchFn } = useContext(RunnerControlAccessContext);
    return useCallback(({ baseUrl, token }) => ({ baseUrl, token, fetchFn }), [fetchFn]);
}

/**
 * Sends a request that has no token of its own with the operator token the API gives the signed-in operator, from the
 * moment its control server first asks for one.
 */
export function createRunnerControlFetch(
    { apiBaseUrl, authSession, credentialPolicy }: RunnerControlAccess
): ControlRunManagerFetch {
    const askingOrigins = new Set<string>();
    let issued: BlackBoxControlTokenSession | undefined;

    /** Undefined when the API gives no operator token; the control server's refusal then stands. */
    async function fetchWithOperatorToken(
        ...[input, init]: Parameters<ControlRunManagerFetch>
    ): Promise<Response | undefined> {
        const operator = await resolveBlackBoxControlToken({ apiBaseUrl, authSession, brokeredToken: issued })
            .catch(() => undefined);
        if (operator?.source !== 'brokered') {
            return undefined;
        }
        issued = operator.session;
        const headers = new Headers(init?.headers);
        headers.set('authorization', `Bearer ${operator.token}`);
        return await fetch(input, { ...init, headers });
    }

    return async (input, init) => {
        if (
            new Headers(init?.headers).has('authorization') || authSession === undefined ||
            !credentialPolicy.allowBrokeredToken
        ) {
            return await fetch(input, init);
        }
        const { origin } = new URL(String(input));
        const answered = askingOrigins.has(origin) && issued ? await fetchWithOperatorToken(input, init) : undefined;
        const response = answered ?? await fetch(input, init);
        if (response.status !== 401) {
            return response;
        }
        askingOrigins.add(origin);
        // A kept token can be older than the secret the control server checks it with.
        issued = answered === undefined ? issued : undefined;
        return await fetchWithOperatorToken(input, init) ?? response;
    };
}
