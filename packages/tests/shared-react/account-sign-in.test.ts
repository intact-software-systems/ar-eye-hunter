// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { AccountSignIn } from '@shared-react/game-publication/account-sign-in.tsx';
import { AUTH_SESSION_STORAGE_KEY } from '@shared/api/api-config.ts';

import { createClientSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const scope = { applicationId: 'game', workspaceId: 'pilot' };
const account = { username: 'player', clientId: 'member', sessionId: 'proof', accessToken: 'test', expiresAtEpochMs: 500 };
const baseUrl = 'https://api.example';

it('signs in and out independently of the stored guest, creating only the active account principal in the selected scope', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const guest = JSON.stringify({ ...account, sessionId: 'seat', clientId: 'guest', accessToken: 'private' });
    localStorage.setItem(AUTH_SESSION_STORAGE_KEY, guest);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const requests: string[] = [];
    const responses = [account, createClientSnapshotFixture({ ...scope, principalId: 'member' }), { loggedOut: true }];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const headers = new Headers(init.headers);
        requests.push([init.method, url.split('/requests/')[0], headers.get('x-client-id') ?? 'none', init.redirect, init.credentials].join(' '));
        return Response.json(responses.shift());
    });
    try {
        await act(() => root.render(createElement(AccountSignIn, { baseUrl, scope, children: (session) => 'Ready for ' + session.username })));
        const [username, password] = Array.from(container.querySelectorAll('input'));
        username.value = 'player';
        password.value = 'example';
        await act(async () => container.querySelector('button')?.click());
        expect(container.textContent).toContain('Ready for player');
        expect(localStorage.getItem(AUTH_SESSION_STORAGE_KEY)).toBe(guest);
        await act(async () => container.querySelector('button')?.click());
        expect(container.textContent).not.toContain('Ready for player');
        expect(requests).toEqual([
            'POST https://api.example/api/auth/login none error omit',
            'PUT https://api.example/api/state/apps/game/workspaces/pilot/clients/member/principal member error omit',
            'POST https://api.example/api/auth/logout member error omit'
        ]);
        expect(localStorage.getItem(AUTH_SESSION_STORAGE_KEY)).toBe(guest);
        expect(sessionStorage.length).toBe(0);
    }
    finally {
        await act(() => root.unmount());
        container.remove();
        localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
        vi.unstubAllGlobals();
    }
});
