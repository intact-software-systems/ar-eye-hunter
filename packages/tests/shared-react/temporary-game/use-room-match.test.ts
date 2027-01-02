// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { englishGameMessages, GameMessagesContext } from '@shared-react/temporary-game/game-messages.ts';
import { gameTranslations } from '@shared-react/temporary-game/game-translations.ts';
import { useRoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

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
    court: { matchId: 'match', returnUrl: 'https://night.example/' }
};
const options = { rulesId: 'rules@1', computeRanks: () => null };

const page = vi.hoisted(() => ({ rallar: {} }));
vi.mock('@shared-web/browser/rallar.ts', () => page);

afterEach(() => vi.unstubAllGlobals());

function Table({ seat: played }: { readonly seat: TemporaryGameSeat; }) {
    const match = useRoomMatch(played, options);
    return createElement(
        'div',
        { 'data-status': match?.view.status },
        match?.view.error,
        match?.seatEnd && createElement('strong', null, match.seatEnd),
        match?.reconnect && createElement('button', { onClick: match.reconnect }, 'Play here')
    );
}

let session: AuthSession | undefined;
const authListeners = new Set<(state: RallarAuthState) => void>();

/** Mounts the page of a seat in a room with this list. */
async function mount(played: TemporaryGameSeat, list: RoomMoveList | null, text = englishGameMessages) {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    configureApiClient({ apiBaseUrl: '' });
    vi.stubGlobal('fetch', async () => Response.json({ list, moves: [] }));
    session = guest;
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
    await act(async () => root.render(createElement(GameMessagesContext.Provider, { value: text }, createElement(Table, { seat: played }))));
    return { browser, container, root };
}

async function endSession() {
    await act(async () => {
        session = undefined;
        authListeners.forEach((listener) => listener({ session, reason: 'expired' } as RallarAuthState));
    });
}

it('offers the way back after another tab took the connection, until the sign-in of the seat ends', async () => {
    const { browser, container, root } = await mount(seat, null);
    expect(container.textContent).toBe('');
    await act(async () => browser.reopen('disconnected'));
    expect(container.textContent).toBe('Play here');
    await endSession();
    expect(container.querySelector('strong')?.textContent).toBe('Your seat at this table has ended.');
    expect(container.textContent).not.toContain('Play here');
    await act(async () => root.unmount());
});

it('tells a player of a private room how long a room lasts once the seat ended', async () => {
    const { container, root } = await mount({ ...seat, court: undefined }, null);
    expect(container.querySelector('strong')).toBeNull();
    await endSession();
    expect(container.querySelector('strong')?.textContent).toBe(
        'Your seat in this room has ended. A room lasts at most 4 hours. Exit the game to host or join another.'
    );
    await act(async () => root.unmount());
});

it('says in the menu language that the seat ended', async () => {
    const ends = [[seat, 'Du har ikke lenger plassen din ved dette bordet.'], [{ ...seat, court: undefined }, 'høyst 4 timer']] as const;
    for (const [played, end] of ends) {
        const { container, root } = await mount(played, null, gameTranslations.nb);
        await endSession();
        expect(container.querySelector('strong')?.textContent).toContain(end);
        await act(async () => root.unmount());
    }
});

it('plays the court’s own match, and in a private room the list that the room has', async () => {
    const list = {
        listId: 'match-after-7',
        rulesId: options.rulesId,
        seats: [{ seat: 1, principalId: guest.clientId }],
        openedAtEpochMs: 8,
        lastNumber: 0,
        result: null
    };
    const shown = { court: 'waiting-for-players', private: 'playing' };
    for (const [place, status] of Object.entries(shown)) {
        const { container, root } = await mount(place === 'court' ? seat : { ...seat, court: undefined }, list);
        await vi.waitFor(() => expect(container.querySelector('div')?.dataset.status).toBe(status));
        await act(async () => root.unmount());
    }
});
