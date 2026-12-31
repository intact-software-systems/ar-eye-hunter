// @vitest-environment happy-dom
import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { logoutFromApi } from '@shared-web/browser/auth/session-http-api.ts';
import type { LogoutRequest } from '@shared/api/api-config.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const SESSION = createDefaultApiMiddlewareTestDouble().session;

beforeEach(() => configureApiClient({ apiBaseUrl: 'https://api.test' }));

afterEach(() => {
    vi.unstubAllGlobals();
    configureApiClient({ apiBaseUrl: '' });
});

it('names the session in the logout body, so a retry whose session is gone can be answered by its key', async () => {
    const sentBodies: LogoutRequest[] = [];
    vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init: RequestInit) => {
            sentBodies.push(JSON.parse(String(init.body)) as LogoutRequest);
            return new Response(JSON.stringify({ loggedOut: true }), {
                status: 200,
                headers: { 'content-type': 'application/json' }
            });
        })
    );

    await expect(logoutFromApi({ requestId: 'logout-request-id-0000-0001', authSession: SESSION })).resolves.toEqual({ loggedOut: true });

    expect(sentBodies).toEqual([{ sessionId: SESSION.sessionId }]);
});
