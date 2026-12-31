// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { useGamePublication } from '@shared-react/game-publication/use-game-publication.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

const session = { clientId: 'viewer', username: 'viewer', sessionId: 'first', accessToken: 'example', expiresAtEpochMs: 1000 };
const baseUrl = 'https://game.example';
const path = '/api/games/game/default/publications';
function decode(value: ApiJsonValue) {
    if (typeof value !== 'string') {
        throw new TypeError();
    }
    return value;
}
function Listings({ account }: { readonly account: AuthSession; }) {
    return useGamePublication({ session: account, baseUrl, path, decode }) ?? 'Unavailable';
}

it('drops stale reads across offline recovery, account replacement, lost permission and history restoration', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const container = document.createElement('div');
    const root = createRoot(container);
    const late = Promise.withResolvers<Response>();
    const fetch = vi.fn().mockResolvedValueOnce(Response.json('Live')).mockReturnValueOnce(late.promise)
        .mockResolvedValueOnce(Response.json('New')).mockResolvedValueOnce(new Response('', { status: 403 }))
        .mockResolvedValueOnce(Response.json('Rechecked')).mockResolvedValueOnce(new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    try {
        await act(async () => root.render(createElement(Listings, { account: session })));
        expect(container.textContent).toBe('Live');
        await act(async () => {
            window.dispatchEvent(new Event('offline'));
        });
        expect(container.textContent).toBe('Unavailable');
        await act(async () => {
            window.dispatchEvent(new Event('online'));
        });
        await act(async () => root.render(createElement(Listings, { account: { ...session, sessionId: 'replacement' } })));
        expect(container.textContent).toBe('New');
        await act(async () => late.resolve(Response.json('Stale')));
        expect(container.textContent).toBe('New');
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(container.textContent).toBe('Unavailable');
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(container.textContent).toBe('Rechecked');
        await act(async () => {
            window.dispatchEvent(new Event('pagehide'));
        });
        expect(container.textContent).toBe('Unavailable');
        await act(async () => {
            window.dispatchEvent(new Event('pageshow'));
        });
        expect(container.textContent).toBe('Unavailable');
    }
    finally {
        await act(() => root.unmount());
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
