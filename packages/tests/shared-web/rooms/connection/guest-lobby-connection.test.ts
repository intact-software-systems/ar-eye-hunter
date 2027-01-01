// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { startGuestEvent } from '@shared-web/browser/rooms/events/guest-lobby.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { GuestLobbyPage } from './guest-lobby-page.ts';

const lobby = { applicationId: 'games', workspaceId: 'default', groupId: 'night' };
const court = { ...lobby, groupId: 'court' };
const seat: RoomEvent.Offer = { groupId: 'court', occurrence: 1, offerRevision: 1, partyId: 'pair', deadline: null };
const view: RoomEvent.View = {
    principalId: 'bea',
    isOrganizer: false,
    lobby,
    revision: 1,
    closesAt: 9e14,
    closed: false,
    courts: [{ groupId: 'court', occurrence: 1, capacity: 2, availableSeats: 2 }],
    handover: null,
    lastExpiredOffer: null,
    queue: null,
    proposals: [],
    offer: null
};

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

type Lobby = Awaited<ReturnType<typeof openLobby>>;

async function openLobby(page = new GuestLobbyPage(view)) {
    const lifetime = new AbortController();
    onTestFinished(() => lifetime.abort());
    const started = await startGuestEvent(lobby, lifetime.signal);
    return { page, leave: () => lifetime.abort(), started };
}

const passTime = (durationMs: number) => vi.advanceTimersByTimeAsync(durationMs);

/** Long enough for several attempts of the way back. */
const SOME_ATTEMPTS_MS = 30_000;

it.each([
    ['its tab was hidden for a moment', (page: GuestLobbyPage) => {
        page.hide();
        page.show();
    }],
    ['the platform gave up reconnecting during a long cut', (page: GuestLobbyPage) => {
        page.cut();
        page.giveUpReconnecting();
        page.restoreNetwork();
    }]
])('a guest is back in the lobby once, as the same player, after %s', async (_, lose) => {
    const { page, started: { event, connection } } = await openLobby();
    const before = rallar.session();
    page.view = { ...view, revision: 2, courts: [{ ...view.courts[0], availableSeats: 1 }] };
    lose(page);
    await passTime(SOME_ATTEMPTS_MS);
    expect(page.joins).toEqual([lobby]);
    expect(page.connects).toBe(1);
    expect(rallar.session()).toBe(before);
    expect(event.getState().view?.courts[0].availableSeats).toBe(1);
    expect(connection.getState()).toEqual({ connection: { kind: 'steady' }, isReturning: false, returns: 1 });
});

it('leaves a short cut to the platform and tells of the return once the guest is present again', async () => {
    const { page, started: { connection } } = await openLobby();
    page.cut();
    expect(connection.getState()).toMatchObject({ isReturning: true, returns: 0 });
    page.reopen();
    await passTime(SOME_ATTEMPTS_MS);
    expect(connection.getState()).toMatchObject({ isReturning: false, returns: 1 });
    expect(page.connects).toBe(0);
    expect(page.joins).toEqual([]);
});

it('takes the page back itself when the platform could not return the guest to the room', async () => {
    const { page, started: { connection } } = await openLobby();
    page.cut();
    page.failReopening();
    await passTime(SOME_ATTEMPTS_MS);
    expect(page.joins).toEqual([lobby]);
    expect(connection.getState()).toMatchObject({ isReturning: false, returns: 1 });
});

it('returns a seated guest to the table, not to the lobby', async () => {
    const { page } = await openLobby();
    page.view = { ...view, offer: seat };
    page.enter(court.groupId);
    page.hide();
    page.show();
    await passTime(SOME_ATTEMPTS_MS);
    expect(page.joins).toEqual([court]);
});

it('returns a guest to the lobby when the table was released meanwhile', async () => {
    const { page } = await openLobby();
    page.enter(court.groupId);
    page.hide();
    page.show();
    await passTime(SOME_ATTEMPTS_MS);
    expect(page.joins).toEqual([lobby]);
    expect(rallar.session()?.guestRoom).toEqual(lobby);
});

it.each([
    ['left', ({ leave }: Lobby) => leave()],
    ['was removed by the host', ({ page }: Lobby) => page.endAccess()],
    ['went on in another tab', ({ page }: Lobby) => page.openInAnotherTab()]
])('does not bring back a guest who %s', async (_, end) => {
    const open = await openLobby();
    open.page.cut();
    open.page.giveUpReconnecting();
    await passTime(SOME_ATTEMPTS_MS);
    end(open);
    expect(open.started.connection.getState()).toMatchObject({ isReturning: false, returns: 0 });
    open.page.restoreNetwork();
    const attempts = open.page.connects;
    open.page.hide();
    open.page.show();
    await passTime(20 * 60_000);
    expect(open.page.connects).toBe(attempts);
    expect(open.page.joins).toEqual([]);
    expect(open.started.connection.getState().isReturning).toBe(false);
});

it('stops at a refusal of the server and says so', async () => {
    const { page, started: { connection } } = await openLobby();
    page.connect = 403;
    page.hide();
    page.show();
    await passTime(20 * 60_000);
    expect(page.connects).toBe(1);
    expect(connection.getState()).toMatchObject({ connection: { kind: 'lost' }, isReturning: false });
});

// A server outage cuts a whole lobby off at once.
it('spreads the attempts of 200 guests and bounds those of each', async () => {
    const connects: number[] = [];
    const attemptsMs: number[] = [];
    for (let guest = 0; guest < 200; guest++) {
        const { page, leave } = await openLobby();
        page.cut();
        const startMs = performance.now();
        page.onConnect = () => attemptsMs.push(Math.round(performance.now() - startMs));
        page.giveUpReconnecting();
        await passTime(60_000);
        connects.push(page.connects);
        leave();
        vi.restoreAllMocks();
    }
    expect(Math.max(...connects)).toBeLessThanOrEqual(20);
    const retries = attemptsMs.filter((atMs) => atMs > 0);
    const busiest = Math.max(...Map.groupBy(retries, (atMs) => Math.floor(atMs / 100)).values().map((same) => same.length));
    expect(busiest).toBeLessThan(120);
});
