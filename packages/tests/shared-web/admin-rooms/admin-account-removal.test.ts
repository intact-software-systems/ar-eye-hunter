import { afterEach, expect, it, vi } from 'vitest';

import { AdminAccountRemoval } from '@shared-web/browser/admin-accounts/admin-account-removal.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

const admin: AuthSession = {
    clientId: 'admin',
    username: 'admin',
    sessionId: 'admin-session',
    accessToken: 'test-only',
    expiresAtEpochMs: 9999999999999
};
const answer = {
    clientId: 'client-player',
    username: 'Player',
    endedSessionCount: 2,
    removedAtEpochMs: 10,
    historyKeptUntilEpochMs: 20,
    keptRooms: [{ applicationId: 'app', workspaceId: 'main', groupId: 'event-room' }]
};
let owner: AdminAccountRemoval | undefined;

afterEach(() => {
    owner?.stop();
    vi.unstubAllGlobals();
});

it('continues a lost removal under the same id with both names in the request', async () => {
    const requests: { url: string; body: string; }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        requests.push({ url: String(url), body: String(init.body) });
        if (requests.length === 1) {
            throw new TypeError('connection lost');
        }
        return Response.json(answer);
    });
    const removal = await startRemoval();

    await removal.act({ username: 'Player', confirmUsername: 'Player' });
    expect(removal.getState()).toMatchObject({ retryPending: true, view: { outcome: null } });
    await removal.retry();

    expect(removal.getState()).toMatchObject({ retryPending: false, error: null, view: { outcome: answer } });
    expect(requests).toEqual([requests[0], requests[0]]);
    expect(requests[0]?.url).toContain('/api/admin/operations/accounts/remove/requests/');
    expect(JSON.parse(requests[0]?.body ?? '')).toEqual({ username: 'Player', confirmUsername: 'Player' });
});

async function startRemoval(): Promise<AdminAccountRemoval> {
    owner = new AdminAccountRemoval({
        auth: { session: () => admin, onChange: () => () => {} },
        activity: { isActive: () => true, onChange: () => () => {} },
        timers: createDefaultTimers(),
        createId: () => crypto.randomUUID()
    }, { apiBaseUrl: 'https://api.example' });
    await owner.start();
    return owner;
}
