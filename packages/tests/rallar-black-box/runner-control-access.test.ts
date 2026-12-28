import { afterEach, describe, expect, it, vi } from 'vitest';

import { createRunnerControlFetch } from '../../../apps/rallar-black-box/src/legacy/runner/shared/runner-control-access.tsx';
import {
    recipeConsoleControlCredentialPolicyFromSearch,
    TRUSTED_RECIPE_CONSOLE_CONTROL_CREDENTIAL_POLICY
} from '../../../apps/rallar-black-box/src/recipe-console/control/control-credential-policy.ts';
import type { AuthSession } from '../../shared/api/api-config.ts';

const authSession: AuthSession = {
    username: 'operator',
    accessToken: 'session-token',
    clientId: 'operator-client',
    sessionId: 'operator-session',
    expiresAtEpochMs: 1
};
const access = {
    apiBaseUrl: 'https://api.example.test',
    authSession,
    credentialPolicy: TRUSTED_RECIPE_CONSOLE_CONTROL_CREDENTIAL_POLICY
};
const typedToken: HeadersInit = { authorization: 'Bearer typed' };
const noHeaders: HeadersInit = {};
const runsUrl = 'https://control.example.test/runs';

/** The control server accepts `accepted()` only; the API gives `operator-1`, `operator-2` and so on. */
function stubServers(accepted: () => string, apiStatus = 200) {
    const requests: string[] = [];
    let issued = 0;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        if (url.startsWith(access.apiBaseUrl)) {
            requests.push('api');
            issued += 1;
            return Response.json({
                tokenType: 'Bearer',
                token: `operator-${issued}`,
                issuedAtEpochMs: Date.now(),
                expiresAtEpochMs: Date.now() + 86_400_000,
                ttlMs: 86_400_000
            }, { status: apiStatus });
        }
        const authorization = new Headers(init?.headers).get('authorization');
        requests.push(`control ${authorization ?? 'without a token'}`);
        return Response.json({}, { status: authorization === `Bearer ${accepted()}` ? 200 : 401 });
    });
    return requests;
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('requests of the runner panels to the control server', () => {
    it('ask with one operator token of the signed-in operator when the control server wants one', async () => {
        const requests = stubServers(() => 'operator-1');
        const fetchFn = createRunnerControlFetch(access);

        expect((await fetchFn(runsUrl)).status).toBe(200);
        expect((await fetchFn(runsUrl)).status).toBe(200);

        expect(requests).toEqual([
            'control without a token',
            'api',
            'control Bearer operator-1',
            'control Bearer operator-1'
        ]);
    });

    it('give the token of one control server to no other before that asks for one', async () => {
        const requests = stubServers(() => 'operator-1');
        const fetchFn = createRunnerControlFetch(access);
        await fetchFn(runsUrl);
        requests.length = 0;

        await fetchFn('https://other.example.test/runs');

        expect(requests[0]).toBe('control without a token');
    });

    it('get a new operator token when the kept one is no longer accepted', async () => {
        let accepted = 'operator-1';
        stubServers(() => accepted);
        const fetchFn = createRunnerControlFetch(access);
        await fetchFn(runsUrl);

        accepted = 'operator-2';

        expect((await fetchFn(runsUrl)).status).toBe(200);
    });

    it.each([
        { name: 'with a typed token that is refused', access, headers: typedToken },
        { name: 'when nobody is signed in', access: { ...access, authSession: undefined }, headers: noHeaders },
        {
            name: 'when the address of the page names the control server',
            access: {
                ...access,
                credentialPolicy: recipeConsoleControlCredentialPolicyFromSearch('?controlUrl=wss://other.example.test/control')
            },
            headers: noHeaders
        }
    ])('send no operator token $name', async ({ access: given, headers }) => {
        const requests = stubServers(() => 'operator-1');

        expect((await createRunnerControlFetch(given)(runsUrl, { headers })).status).toBe(401);
        expect(requests).toHaveLength(1);
    });

    it('show the refusal of the control server when the API gives no operator token', async () => {
        stubServers(() => 'operator-1', 403);

        expect((await createRunnerControlFetch(access)(runsUrl)).status).toBe(401);
    });
});
