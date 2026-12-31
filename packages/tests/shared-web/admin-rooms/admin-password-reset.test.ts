import { afterEach, expect, it, vi } from 'vitest';

import { AdminPasswordReset } from '@shared-web/browser/admin-accounts/admin-password-reset.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

const admin: AuthSession = {
    clientId: 'admin',
    username: 'admin',
    sessionId: 'admin-session',
    accessToken: 'test-only',
    expiresAtEpochMs: 9999999999999
};
const ISSUED = {
    clientId: 'client-player',
    username: 'Player',
    code: 'ABCD-EFGH-JKMN-PQRS',
    expiresAtEpochMs: 3_600_000
};
let owner: AdminPasswordReset | undefined;

afterEach(() => {
    owner?.stop();
    vi.unstubAllGlobals();
});

it('shows the code of the named account, and brings a lost one again under the same request id', async () => {
    const requests: { url: string; body: string; }[] = [];
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
        requests.push({ url: String(url), body: String(init?.body) });
        if (requests.length === 1) {
            throw new TypeError('connection lost');
        }
        return Response.json(ISSUED);
    });
    owner = new AdminPasswordReset({
        auth: { session: () => admin, onChange: () => () => {} },
        activity: { isActive: () => true, onChange: () => () => {} },
        timers: createDefaultTimers(),
        createId: () => 'reset-request-1'
    }, { apiBaseUrl: 'https://api.example' });
    await owner.start();

    await owner.act({ username: 'player' });
    expect(owner.getState()).toMatchObject({ retryPending: true, view: { issued: null } });
    await owner.retry();

    expect(owner.getState()).toMatchObject({ retryPending: false, view: { issued: ISSUED }, error: null });
    const request = {
        url: 'https://api.example/api/admin/operations/accounts/password-reset/requests/reset-request-1',
        body: JSON.stringify({ username: 'player' })
    };
    expect(requests).toEqual([request, request]);
});
