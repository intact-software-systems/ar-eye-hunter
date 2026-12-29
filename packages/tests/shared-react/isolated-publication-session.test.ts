// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
    expect,
    it,
    vi
} from 'vitest';

import { AccountSignIn } from '@shared-react/game-publication/account-sign-in.tsx';
import { useGamePublication } from '@shared-react/game-publication/use-game-publication.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { createClientSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const baseUrl = 'https://game.example';
const scope = { applicationId: 'game', workspaceId: 'pilot' };
const path = '/api/games/game/pilot/publications';

interface ListingsProps {
    readonly session: AuthSession;
    readonly onUnauthorized: (rejected: AuthSession) => void;
}

function decode(value: ApiJsonValue) {
    if (typeof value !== 'string') {
        throw new TypeError();
    }
    return value;
}

function Listings({ session, onUnauthorized }: ListingsProps) {
    return useGamePublication({ session, baseUrl, path, decode, onUnauthorized }) ?? 'Unavailable';
}

async function signIn(container: HTMLElement) {
    const [username, password] = Array.from(container.querySelectorAll('input'));
    username.value = 'player';
    password.value = 'example';
    await act(async () => container.querySelector('button')?.click());
}

it('only a current unauthorized read ends the isolated sign-in, even after the same account signs back in', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const late = Promise.withResolvers<Response>();
    const account = { username: 'player', clientId: 'member', accessToken: 'test', expiresAtEpochMs: 500 };
    const principal = createClientSnapshotFixture({ ...scope, principalId: 'member' });
    vi.stubGlobal(
        'fetch',
        vi.fn()
            .mockResolvedValueOnce(Response.json({ ...account, sessionId: 'old' }))
            .mockResolvedValueOnce(Response.json(principal))
            .mockReturnValueOnce(late.promise)
            .mockResolvedValueOnce(Response.json({ loggedOut: true }))
            .mockResolvedValueOnce(Response.json({ ...account, sessionId: 'current' }))
            .mockResolvedValueOnce(Response.json(principal))
            .mockResolvedValueOnce(Response.json('Live'))
            .mockResolvedValueOnce(new Response('', { status: 403 }))
            .mockResolvedValueOnce(new Response('', { status: 401 }))
            .mockResolvedValueOnce(Response.json({ loggedOut: true }))
    );
    try {
        await act(() =>
            root.render(createElement(AccountSignIn, {
                baseUrl,
                scope,
                children: (session, onUnauthorized) => createElement(Listings, { session, onUnauthorized })
            }))
        );
        await signIn(container);
        expect(container.textContent).toContain('Signed in as player');
        await act(async () => container.querySelector('button')?.click());
        await signIn(container);
        await act(async () => late.resolve(new Response('', { status: 401 })));
        expect(container.textContent).toContain('Live');
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(container.textContent).toContain('Unavailable');
        expect(container.textContent).toContain('Signed in as player');
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(container.textContent).toContain('Sign in');
        expect(container.textContent).not.toContain('Signed in as player');
    }
    finally {
        await act(() => root.unmount());
        container.remove();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
