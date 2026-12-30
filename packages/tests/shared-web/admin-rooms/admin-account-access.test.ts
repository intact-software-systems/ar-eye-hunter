import { afterEach, expect, it, vi } from 'vitest';

import { AdminAccountAccess } from '@shared-web/browser/admin-accounts/admin-account-access.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

const admin: AuthSession = {
    clientId: 'admin',
    username: 'admin',
    sessionId: 'admin-session',
    accessToken: 'test-only',
    expiresAtEpochMs: 9999999999999
};
let owner: AdminAccountAccess | undefined;

afterEach(() => {
    owner?.stop();
    vi.unstubAllGlobals();
});

it('blocks and unblocks an account by username and shows the answer', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => Response.json(answer(String(url).includes('/block/'))));
    const access = await startAccess(fetch);
    expect(access.getState().view).toEqual({ outcome: null });

    await access.act({ kind: 'block', username: 'player' });
    expect(access.getState()).toMatchObject({ view: { outcome: answer(true) }, error: null });
    await access.act({ kind: 'unblock', username: 'player' });
    expect(access.getState()).toMatchObject({ view: { outcome: answer(false) }, error: null });

    expect(fetch.mock.calls.map(([url]) => String(url).replace(/requests\/.*/u, 'requests/'))).toEqual([
        'https://api.example/api/admin/operations/accounts/block/requests/',
        'https://api.example/api/admin/operations/accounts/unblock/requests/'
    ]);
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({ username: 'player' });
});

it('repeats a lost request under the same id', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValueOnce(new TypeError('connection lost'));
    fetch.mockImplementation(async () => Response.json(answer(true)));
    const access = await startAccess(fetch);

    await access.act({ kind: 'block', username: 'player' });
    expect(access.getState()).toMatchObject({ retryPending: true, view: { outcome: null } });
    await access.retry();

    expect(access.getState()).toMatchObject({ retryPending: false, view: { outcome: answer(true) } });
    expect(String(fetch.mock.calls[1][0])).toBe(String(fetch.mock.calls[0][0]));
});

it('takes the next account after an administrator was refused as the account', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'auth-mutation-rejected',
        status: 409,
        message: 'An administrator account cannot be blocked or unblocked',
        issues: null,
        denial: null,
        retry: null
    }, { status: 409 }));
    fetch.mockImplementation(async () => Response.json(answer(true)));
    const access = await startAccess(fetch);

    await access.act({ kind: 'block', username: 'operator' });
    expect(access.getState()).toMatchObject({ view: { outcome: null }, busy: false, retryPending: false });
    expect(access.getState().error).toContain('An administrator account cannot be blocked or unblocked');
    await access.act({ kind: 'block', username: 'player' });

    expect(access.getState()).toMatchObject({ view: { outcome: answer(true) }, error: null });
});

async function startAccess(fetch: typeof globalThis.fetch): Promise<AdminAccountAccess> {
    vi.stubGlobal('fetch', fetch);
    owner = new AdminAccountAccess({
        auth: { session: () => admin, onChange: () => () => {} },
        activity: { isActive: () => true, onChange: () => () => {} },
        timers: createDefaultTimers(),
        createId: () => crypto.randomUUID()
    }, { apiBaseUrl: 'https://api.example' });
    await owner.start();
    return owner;
}

function answer(blocked: boolean) {
    return { clientId: 'client-player', username: 'Player', blocked, endedSessionCount: blocked ? 2 : 0 };
}
