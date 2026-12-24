// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';

import { GuestSeatEndedNotice } from '@shared-react/disconnection/guest-seat-ended-notice.tsx';
import type { RallarAuthChangeListener, RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

const PLAYER: AuthSession = {
    clientId: 'player',
    sessionId: 'player-session',
    accessToken: 'token',
    username: 'Player',
    expiresAtEpochMs: 1
};
const GUEST: AuthSession = {
    ...PLAYER,
    guestRoom: { applicationId: 'game', workspaceId: 'default', groupId: 'room' }
};

/** The notice on a page whose app hears the session's changes as the platform tells them. */
async function openPage(session: AuthSession) {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const listeners = new Set<RallarAuthChangeListener>();
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    const auth = {
        onChange: (listener: RallarAuthChangeListener) => {
            listeners.add(listener);
            void listener({ authenticated: true, reason: 'current', session });
            return () => listeners.delete(listener);
        }
    };
    onTestFinished(async () => {
        await act(async () => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });
    await act(async () => root.render(createElement(GuestSeatEndedNotice, { auth, roomNoun: 'expedition' })));
    const tell = (state: RallarAuthState) =>
        act(async () => {
            for (const listener of listeners) {
                void listener(state);
            }
        });
    return { tell, dialog: () => container.querySelector('dialog') };
}

it.each(['expired', 'unauthorized'] as const)('tells a guest that the seat has ended when the session ends as %s', async (reason) => {
    const { tell, dialog } = await openPage(GUEST);
    expect(dialog()).toBeNull();

    await tell({ authenticated: false, reason });
    expect(dialog()?.open).toBe(true);
    expect(dialog()?.textContent).toContain('Your seat in this expedition has ended.');

    await act(async () => dialog()?.querySelector('button')?.click());
    expect(dialog()).toBeNull();
});

it('goes when the guest takes another seat', async () => {
    const { tell, dialog } = await openPage(GUEST);
    await tell({ authenticated: false, reason: 'expired' });
    await tell({ authenticated: true, reason: 'login', session: GUEST });
    expect(dialog()).toBeNull();
});

it('tells a guest who leaves, and a registered player, nothing', async () => {
    const guest = await openPage(GUEST);
    await guest.tell({ authenticated: false, reason: 'logout' });
    expect(guest.dialog()).toBeNull();
    const player = await openPage(PLAYER);
    await player.tell({ authenticated: false, reason: 'expired' });
    expect(player.dialog()).toBeNull();
});
