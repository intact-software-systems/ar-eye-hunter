import { afterEach, expect, it, vi } from 'vitest';

import { AdminAccounts } from '@shared-web/browser/admin-accounts/admin-accounts.ts';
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
let owner: AdminAccounts | undefined;

afterEach(() => {
    owner?.stop();
    vi.unstubAllGlobals();
});

it('blocks and unblocks an account by username and shows the answer', async () => {
    const requests: { path: string; body: string; }[] = [];
    const fetch: typeof globalThis.fetch = async (url, init) => {
        requests.push({ path: new URL(String(url)).pathname.replace(/requests\/.*/u, 'requests/'), body: String(init?.body) });
        return Response.json(answer(String(url).includes('/block/')));
    };
    const access = await startAccess(fetch);
    expect(access.getState().view).toEqual({ answer: null });

    await access.act({ kind: 'block', username: 'player' });
    expect(access.getState()).toMatchObject({ view: { answer: { kind: 'access', ...answer(true) } }, error: null });
    await access.act({ kind: 'unblock', username: 'player' });
    expect(access.getState()).toMatchObject({ view: { answer: { kind: 'access', ...answer(false) } }, error: null });

    expect(requests).toEqual([
        { path: '/api/admin/operations/accounts/block/requests/', body: JSON.stringify({ username: 'player' }) },
        { path: '/api/admin/operations/accounts/unblock/requests/', body: JSON.stringify({ username: 'player' }) }
    ]);
});

it('repeats a lost request under the same id', async () => {
    const requested: string[] = [];
    const fetch: typeof globalThis.fetch = async (url) => {
        requested.push(String(url));
        if (requested.length === 1) {
            throw new TypeError('connection lost');
        }
        return Response.json(answer(true));
    };
    const access = await startAccess(fetch);

    await access.act({ kind: 'block', username: 'player' });
    expect(access.getState()).toMatchObject({ retryPending: true, view: { answer: null } });
    await access.retry();

    expect(access.getState()).toMatchObject({ retryPending: false, view: { answer: { kind: 'access', ...answer(true) } } });
    expect(requested).toEqual([requested[0], requested[0]]);
});

it('brings the code of a lost answer again under the same id, and forgets it with the next request', async () => {
    const requests: { path: string; body: string; }[] = [];
    const access = await startAccess(async (url, init) => {
        requests.push({ path: new URL(String(url)).pathname, body: String(init?.body) });
        if (requests.length === 1) {
            throw new TypeError('connection lost');
        }
        return Response.json(requests.length === 2 ? ISSUED : answer(true));
    });

    await access.act({ kind: 'password-reset', username: 'player' });
    expect(access.getState()).toMatchObject({ retryPending: true, view: { answer: null } });
    await access.retry();
    expect(access.getState()).toMatchObject({ retryPending: false, view: { answer: { kind: 'code', ...ISSUED } }, error: null });
    await access.act({ kind: 'block', username: 'player' });

    expect(access.getState().view).toEqual({ answer: { kind: 'access', ...answer(true) } });
    expect(requests[0].path).toMatch(/^\/api\/admin\/operations\/accounts\/password-reset\/requests\/./u);
    expect(requests[0].body).toBe(JSON.stringify({ username: 'player' }));
    expect(requests[1]).toEqual(requests[0]);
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
    expect(access.getState()).toMatchObject({ view: { answer: null }, busy: false, retryPending: false });
    expect(access.getState().error).toContain('An administrator account cannot be blocked or unblocked');
    await access.act({ kind: 'block', username: 'player' });

    expect(access.getState()).toMatchObject({ view: { answer: { kind: 'access', ...answer(true) } }, error: null });
});

async function startAccess(fetch: typeof globalThis.fetch): Promise<AdminAccounts> {
    vi.stubGlobal('fetch', fetch);
    owner = new AdminAccounts({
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
