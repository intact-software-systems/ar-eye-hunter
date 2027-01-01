// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { useCourtMatch } from '@shared-react/temporary-game/use-court-match.ts';
import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import { ViewPushBrowser } from '../../shared-web/api/view-push-browser.ts';

const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'court' };
const guest: AuthSession = {
    clientId: 'guest',
    username: 'guest',
    sessionId: 'guest-session',
    accessToken: 'proof',
    guestRoom: roomRef,
    expiresAtEpochMs: 9_999_999_999_999
};
const seat = {
    roomRef,
    sessionId: guest.sessionId,
    invitationSecret: undefined,
    court: { activity: 'checkers', matchId: 'match', returnUrl: 'https://night.example/' }
};
const options = { rulesId: 'rules@1', computeRanks: () => null };

const page = vi.hoisted(() => ({ rallar: {} }));
vi.mock('@shared-web/browser/rallar.ts', () => page);

afterEach(() => vi.unstubAllGlobals());

function Court() {
    const match = useCourtMatch(seat, options);
    return createElement(
        'div',
        {},
        match?.view.error,
        match?.reconnect && createElement('button', { onClick: match.reconnect }, 'Play here')
    );
}

it('offers the way back after another tab took the connection, until the sign-in of the seat ends', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    configureApiClient({ apiBaseUrl: '' });
    vi.stubGlobal('fetch', async () => Response.json({ list: null, moves: [] }));
    let session: AuthSession | undefined = guest;
    const authListeners = new Set<(state: RallarAuthState) => void>();
    const browser = new ViewPushBrowser(() => session);
    Object.assign(page.rallar, {
        session: () => session,
        auth: {
            onChange: (listener: (state: RallarAuthState) => void) => {
                authListeners.add(listener);
                return () => authListeners.delete(listener);
            }
        },
        deadlineAfter: (ms: number) => ms,
        messages: browser.messages,
        ws: { ...browser.ws, status: () => ({ isOpen: true }) },
        rooms: { ...browser.rooms, session: () => ({ snapshot: () => undefined }) }
    });
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(createElement(Court)));
    expect(container.textContent).toBe('');
    await act(async () => browser.reopen('disconnected'));
    expect(container.textContent).toBe('Play here');
    await act(async () => {
        session = undefined;
        authListeners.forEach((listener) => listener({ session, reason: 'expired' } as RallarAuthState));
    });
    expect(container.textContent).toContain('Your seat has ended.');
    expect(container.textContent).not.toContain('Play here');
    await act(async () => root.unmount());
});
