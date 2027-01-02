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
    expect(connection.getState()).toEqual({ connection: { kind: 'steady' }, isReturning: false, returns: 1, hasMissedLobby: false });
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

it.each([
    ['before the lobby could be asked for its contents', (page: GuestLobbyPage) => page.hide(), (page: GuestLobbyPage) => page.show()],
    ['while the lobby was first read', () => {}, (page: GuestLobbyPage) => {
        page.hide();
        page.show();
    }]
])('a guest whose tab was hidden %s is back in the lobby', async (_, before, during) => {
    const page = new GuestLobbyPage(view);
    page.read = 'unreachable';
    before(page);
    const lifetime = new AbortController();
    onTestFinished(() => lifetime.abort());
    const starting = startGuestEvent(lobby, lifetime.signal);
    await passTime(200);
    during(page);
    page.read = 'answered';
    await passTime(SOME_ATTEMPTS_MS);
    const { connection, event } = await starting;
    expect(page.joins).toEqual([lobby]);
    expect(event.getState().view).toEqual(view);
    expect(connection.getState()).toMatchObject({ connection: { kind: 'steady' }, isReturning: false });
});

it('ends the way back once the guest is in the room, also when the socket dropped and reopened on the way', async () => {
    const { page, started: { connection } } = await openLobby();
    page.hide();
    page.join = 'unreachable';
    page.show();
    await passTime(100);
    page.cut();
    page.reopen();
    await passTime(SOME_ATTEMPTS_MS);
    expect(page.joins).toEqual([lobby]);
    expect(connection.getState()).toEqual({ connection: { kind: 'steady' }, isReturning: false, returns: 1, hasMissedLobby: false });
});

it('waits for the platform when the socket is closed as the guest comes back into the room', async () => {
    const { page, started: { connection } } = await openLobby();
    page.hide();
    page.join = 'unreachable';
    page.show();
    await passTime(100);
    page.cut();
    page.join = 'answered';
    await passTime(5_000);
    expect(page.joins).toEqual([lobby]);
    expect(connection.getState()).toMatchObject({ isReturning: true, returns: 0 });
    page.reopen();
    expect(connection.getState()).toMatchObject({ isReturning: false, returns: 1 });
});

it.each([
    ['at once', 0],
    ['after the network failed once more on the way', 2_000]
])('goes on to the lobby when the table was released on the way back, %s', async (_, failureMs) => {
    const { page, started: { connection } } = await openLobby();
    page.enter(court.groupId);
    const told: string[] = [];
    connection.onChange(() => told.push(connection.getState().connection.kind));
    page.cut();
    page.failReopening();
    page.connect = 'unreachable';
    await passTime(failureMs);
    page.restoreNetwork();
    await passTime(SOME_ATTEMPTS_MS);
    expect(page.joins).toEqual([lobby]);
    expect(rallar.session()?.guestRoom).toEqual(lobby);
    expect(told).not.toContain('lost');
    expect(connection.getState()).toEqual({ connection: { kind: 'steady' }, isReturning: false, returns: 1, hasMissedLobby: false });
});

it('goes on to the lobby when the table was released just before the guest enters its room', async () => {
    const { page, started: { connection } } = await openLobby();
    page.enter(court.groupId);
    page.view = { ...view, offer: seat };
    page.hide();
    page.onConnect = () => {
        page.view = view;
        page.join = 403;
        page.onConnect = () => page.join = 'answered';
    };
    page.show();
    await passTime(SOME_ATTEMPTS_MS);
    expect(page.joins).toEqual([lobby]);
    expect(connection.getState()).toEqual({ connection: { kind: 'steady' }, isReturning: false, returns: 1, hasMissedLobby: false });
});

it('tells nothing of an old cut once the guest is in the lobby after the table was released', async () => {
    const { page, started: { connection } } = await openLobby();
    page.enter(court.groupId);
    page.hide();
    page.join = 'unreachable';
    page.view = { ...view, offer: seat };
    page.show();
    await passTime(100);
    page.cut();
    await passTime(8_000);
    expect(connection.getState().connection.kind).toBe('returning');
    page.view = view;
    page.restoreNetwork();
    await passTime(SOME_ATTEMPTS_MS);
    expect(page.joins).toEqual([lobby]);
    expect(connection.getState()).toMatchObject({ connection: { kind: 'steady' }, isReturning: false });
});

it('goes to the lobby when the platform ends the seat during a cut', async () => {
    const { page, started: { connection } } = await openLobby();
    page.enter(court.groupId);
    page.cut();
    await passTime(12_000);
    page.restoreNetwork();
    page.endSeat();
    expect(connection.getState().isReturning).toBe(true);
    await passTime(SOME_ATTEMPTS_MS);
    expect(page.joins).toEqual([lobby]);
    expect(connection.getState()).toMatchObject({ connection: { kind: 'steady' }, isReturning: false, returns: 1 });
});

it('forgets a missed lobby once the guest is there, so that a later cut does not tell of it again', async () => {
    const { page, started: { connection } } = await openLobby();
    page.enter(court.groupId);
    page.join = 'unreachable';
    page.hide();
    page.show();
    await passTime(2_000);
    expect(connection.getState()).toMatchObject({ isReturning: true, hasMissedLobby: true });
    page.restoreNetwork();
    await passTime(SOME_ATTEMPTS_MS);
    page.cut();
    expect(connection.getState()).toMatchObject({ isReturning: true, hasMissedLobby: false });
});

/** Another tab took the connection, and then the player takes the seat in this one. */
async function openReplacedWithSeat() {
    const open = await openLobby();
    const { page, started: { event } } = open;
    page.openInAnotherTab();
    page.view = { ...view, offer: seat };
    await event.refresh();
    return open;
}

it('is back in a replaced tab only once its player is present at the table whose seat was taken there', async () => {
    const { page, started: { event, connection } } = await openReplacedWithSeat();
    page.join = 'unreachable';
    await expect(event.enterCourt()).rejects.toThrow();
    expect(rallar.session()?.guestRoom).toEqual(court);
    expect(connection.getState()).toMatchObject({ isReturning: true, returns: 0 });
    page.restoreNetwork();
    await passTime(SOME_ATTEMPTS_MS);
    // The way back enters the room once more after the seat did.
    expect(new Set(page.joins)).toEqual(new Set([court]));
    expect(connection.getState()).toMatchObject({ connection: { kind: 'steady' }, isReturning: false, returns: 1 });
});

it('forgets a missed lobby also when the player of a replaced tab takes a seat there', async () => {
    const { page, started: { event, connection } } = await openLobby();
    page.enter(court.groupId);
    page.join = 'unreachable';
    page.hide();
    page.show();
    await passTime(2_000);
    expect(connection.getState().hasMissedLobby).toBe(true);
    page.openInAnotherTab();
    page.restoreNetwork();
    page.view = { ...view, offer: seat };
    await event.refresh();
    await event.enterCourt();
    await passTime(SOME_ATTEMPTS_MS);
    page.cut();
    expect(connection.getState()).toMatchObject({ isReturning: true, hasMissedLobby: false });
});

it('leaves the connection with the tab that took it when a seat fails here, until the player asks', async () => {
    const { page, started: { event, connection } } = await openReplacedWithSeat();
    page.connect = 'unreachable';
    await expect(event.enterCourt()).rejects.toThrow();
    const { connects } = page;
    connection.returnIfLost();
    await passTime(SOME_ATTEMPTS_MS);
    expect(page.connects).toBe(connects);
    expect(connection.getState()).toMatchObject({ connection: { kind: 'replaced' }, isReturning: false });
    page.restoreNetwork();
    connection.reconnect();
    await passTime(SOME_ATTEMPTS_MS);
    expect(page.joins).toEqual([court]);
});

it('ends the way back at a refusal also after a cut that the platform could not repair', async () => {
    const { page, started: { connection } } = await openLobby();
    page.cut();
    page.failReopening();
    page.join = 403;
    await passTime(SOME_ATTEMPTS_MS);
    expect(connection.getState()).toMatchObject({ connection: { kind: 'lost' }, isReturning: false });
});

it('tells of no return to a room that no longer lists the guest', async () => {
    const { page, started: { connection } } = await openLobby();
    page.cut();
    page.reopenWithoutRoom();
    await passTime(SOME_ATTEMPTS_MS);
    expect(connection.getState()).toMatchObject({ isReturning: false, returns: 0 });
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
it('spreads the later attempts of 200 guests cut off at once, and bounds those of each', async () => {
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
