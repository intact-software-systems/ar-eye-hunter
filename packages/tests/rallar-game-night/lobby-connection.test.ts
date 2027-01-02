// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { startGuestEvent } from '@shared-web/browser/rooms/events/guest-lobby.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import type { Entry } from '../../../apps/rallar-game-night/src/evening.ts';
import { GuestLobbyPage } from '../shared-web/rooms/connection/guest-lobby-page.ts';

const lobby = { applicationId: 'rallar-game-night', workspaceId: 'default', groupId: 'night' };
const STILL_TRYING = 'No connection to the room right now. Still trying to connect you…';
const view: RoomEvent.View = {
    principalId: 'bea',
    isOrganizer: false,
    lobby,
    revision: 1,
    closesAt: 9e14,
    closed: false,
    courts: [{ groupId: 'court', occurrence: 1, capacity: 2, availableSeats: 2, activity: 'checkers' }],
    handover: null,
    lastExpiredOffer: null,
    queue: null,
    proposals: [],
    offer: null
};

vi.mock('../../../apps/rallar-game-night/src/evening.ts', () => ({
    readEntry: (): Entry => ({ kind: 'return', lobby }),
    startEvening: async () => {},
    enterEvening: async (_entry: Entry, _name: string, signal: AbortSignal) => ({
        ...await startGuestEvent(lobby, signal),
        lobby,
        displayName: 'Bea',
        invitationSecret: 'secret'
    })
}));

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
    document.body.innerHTML ||= '<div id="night"></div>';
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** The whole page: its module draws it once, and a later link draws it anew. */
async function openPage(prepare: (page: GuestLobbyPage) => void = () => {}): Promise<GuestLobbyPage> {
    const page = new GuestLobbyPage(view);
    prepare(page);
    await act(async () => {
        await import('../../../apps/rallar-game-night/src/game-night.tsx');
        window.dispatchEvent(new Event('hashchange'));
    });
    await passTime(5_000);
    return page;
}

const passTime = (durationMs: number) => act(() => vi.advanceTimersByTimeAsync(durationMs));

const findButton = (label: string) => [...document.querySelectorAll('button')].find((button) => button.textContent === label);
const readPage = () => document.querySelector('main')!.textContent!;
const press = (label: string) => act(async () => findButton(label)!.click());
const readNotices = () => [...document.querySelectorAll('[role=alert], [role=status]')].map((notice) => notice.textContent);

it('shows a seat taken while the tab was hidden for a moment, without a press', async () => {
    const page = await openPage();
    expect(readPage()).toContain('0 of 2 seats taken');
    await act(async () => page.hide());
    page.view = { ...view, revision: 2, courts: [{ ...view.courts[0], availableSeats: 1 }] };
    await act(async () => page.show());
    await passTime(5_000);
    expect(page.joins).toEqual([lobby]);
    expect(readPage()).toContain('1 of 2 seats taken');
    expect(readNotices()).toEqual([]);
});

it('keeps the lobby during a cut, says after 7 s that it still tries, and returns without a press', async () => {
    const page = await openPage();
    await act(async () => page.cut());
    await act(async () => void window.dispatchEvent(new Event('offline')));
    await passTime(6_000);
    expect(readPage()).toContain('0 of 2 seats taken');
    expect(readNotices()).toEqual([]);
    await passTime(2_000);
    expect(readNotices()).toEqual([STILL_TRYING]);
    expect(findButton('Reconnect')).toBeUndefined();
    await act(async () => page.giveUpReconnecting());
    await passTime(60_000);
    expect(readNotices()).toEqual([STILL_TRYING]);
    page.restoreNetwork();
    await passTime(10_000);
    expect(readNotices()).toEqual([]);
    expect(findButton('Play Checkers')?.disabled).toBe(false);
});

it('opens by itself when the lobby is first read without a network', async () => {
    const page = await openPage((closed) => closed.read = 'unreachable');
    expect(readNotices()).toEqual([STILL_TRYING]);
    expect(findButton('Reconnect')).toBeUndefined();
    page.restoreNetwork();
    await passTime(31_000);
    expect(readPage()).toContain('0 of 2 seats taken');
});

it('does not blame the connection for a server that cannot answer, and lets the guest ask again', async () => {
    const page = await openPage((closed) => closed.read = 503);
    expect(readPage()).not.toMatch(/connection/i);
    expect(readNotices()).toEqual(['Could not load Game Night. This page asks again by itself.']);
    page.restoreNetwork();
    await press('Reconnect');
    await passTime(1_000);
    expect(readPage()).toContain('0 of 2 seats taken');
});

it('says that it still tries when a lobby that the server could not show loses its connection', async () => {
    const page = await openPage((closed) => closed.read = 503);
    page.connect = 'unreachable';
    await act(async () => page.hide());
    await act(async () => page.show());
    await passTime(2_000);
    expect(readNotices()).toEqual([STILL_TRYING]);
    expect(findButton('Reconnect')).toBeUndefined();
});

it('says only that another tab took the connection of a lobby that the server could not show', async () => {
    const page = await openPage((closed) => closed.read = 503);
    await act(async () => page.openInAnotherTab());
    await passTime(2_000);
    expect(readNotices()).toEqual(['Game Night is open in another tab, which took over the connection.']);
});

it('tells a removed guest that the access has ended, and offers no way to reconnect', async () => {
    const page = await openPage();
    await act(async () => page.endAccess());
    await passTime(1_000);
    expect(readNotices()).toEqual(['Game Night is closed or your access has ended.']);
    expect(readPage()).not.toMatch(/connection|reconnect/i);
    expect(findButton('Reconnect')).toBeUndefined();
});

it('sends an action again under the same request, and keeps the lobby meanwhile', async () => {
    const page = await openPage();
    await act(async () => page.cut());
    await press('Play Checkers');
    await passTime(20_000);
    expect(findButton('Reopen lobby')).toBeUndefined();
    expect(findButton('Retry joining the queue')).toBeDefined();
    expect(readPage()).toContain('0 of 2 seats taken');
    await act(async () => page.reopen());
    await press('Retry joining the queue');
    await passTime(1_000);
    expect(new Set(page.commands.map(({ url, body }) => url + body)).size).toBe(1);
    expect(page.commands.length).toBeGreaterThan(1);
    expect(findButton('Retry joining the queue')).toBeUndefined();
});

it('says that the server refused an action, and shows the lobby as it is now', async () => {
    const page = await openPage();
    page.change = 409;
    page.view = { ...view, revision: 2, courts: [{ ...view.courts[0], availableSeats: 1 }] };
    await press('Play Checkers');
    await passTime(1_000);
    expect(readPage()).toContain('The server did not accept joining the queue.');
    expect(readPage()).not.toMatch(/connection/i);
    expect(readPage()).toContain('1 of 2 seats taken');
    expect(findButton('Play Checkers')?.disabled).toBe(false);
});

it('offers a press where another tab took the connection', async () => {
    const page = await openPage();
    await act(async () => page.openInAnotherTab());
    await passTime(60_000);
    expect(page.connects).toBe(0);
    expect(readNotices()).toEqual(['Game Night is open in another tab, which took over the connection.']);
    await press('Reconnect');
    await passTime(1_000);
    expect(page.joins).toEqual([lobby]);
    expect(readNotices()).toEqual([]);
});

/** A page looked at again reads the lobby, which a page without a connection is not told of. */
async function readLobby(page: GuestLobbyPage, changed: Partial<RoomEvent.View>): Promise<void> {
    page.view = { ...page.view, ...changed, revision: page.view.revision + 1 };
    await act(async () => page.show());
    await passTime(1_000);
}

it.each([
    ['before', async (page: GuestLobbyPage) => {
        await act(async () => page.openInAnotherTab());
        await readLobby(page, { offer: null });
    }],
    ['while', async (page: GuestLobbyPage) => {
        const entry = Promise.withResolvers<never>();
        vi.mocked(rallar.rooms.join).mockReturnValueOnce(entry.promise);
        await readLobby(page, { offer: null });
        await act(async () => page.openInAnotherTab());
        await act(async () => entry.reject(new TypeError('Failed to fetch')));
    }]
])('leaves the connection with a tab that took it %s the page went to the lobby from a released table', async (_, lose) => {
    const page = await openPage();
    page.enter('court');
    await readLobby(page, { offer: { groupId: 'court', occurrence: 1, offerRevision: 1, partyId: 'pair', deadline: null } });
    await lose(page);
    const { connects } = page;
    await passTime(60_000);
    expect(page.connects).toBe(connects);
    expect(page.joins).toEqual([]);
    expect(readNotices()).toEqual(['Game Night is open in another tab, which took over the connection.']);
    await press('Reconnect');
    await passTime(1_000);
    expect(page.joins).toEqual([lobby]);
    expect(readNotices()).toEqual([]);
    expect(findButton('Play Checkers')?.disabled).toBe(false);
});
