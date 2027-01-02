// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { startGuestEvent } from '@shared-web/browser/rooms/events/guest-lobby.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

import { GuestLobbyPage } from '../../../../packages/tests/shared-web/rooms/connection/guest-lobby-page.ts';
import { checkers } from '../../src/checkers/checkers.ts';
import { ActiveLobby } from '../../src/game-night/active-lobby.tsx';
import type { RoundView } from '../../src/game-night/round.ts';
import { createMatch } from '../../src/table-match.ts';
import { scope } from '../../src/table-participants.ts';

const lobby = { ...scope, groupId: 'night' };
const court = { ...scope, groupId: 'court' };
const visit = { lobby, displayName: 'Bea', invitationSecret: null };
const STILL_TRYING = 'No connection to the room right now. Still trying to connect you…';
const view: RoomEvent.View = {
    principalId: 'bea',
    isOrganizer: false,
    lobby,
    revision: 1,
    closesAt: 9e14,
    closed: false,
    courts: [{ groupId: 'court', occurrence: 1, capacity: 2, availableSeats: 0 }],
    handover: null,
    lastExpiredOffer: null,
    queue: null,
    proposals: [],
    offer: { groupId: 'court', occurrence: 1, offerRevision: 1, partyId: 'pair', deadline: null }
};
const round: RoundView = {
    game: 'checkers',
    seat: 0,
    ready: 2,
    paused: false,
    interrupted: false,
    match: createMatch(checkers, 'match')
};

/** The table's server. It serves a player only while that player is present in the table's room. */
class RoundSocket {
    static opened: RoundSocket[] = [];
    static isPresent = true;
    /** A server that started anew knows a lobby only after one of its guests named it. */
    static knowsLobby = true;
    /** How many of the next openings the network loses, while it carries everything else. */
    static lostOpenings = 0;
    /** The next opening gets no answer, nor an end. */
    static isNextSilent = false;
    readonly sent: string[] = [];
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((message: { readonly data: string; }) => void) | null = null;
    onclose: ((close: { readonly code: number; }) => void) | null = null;

    constructor() {
        RoundSocket.opened.push(this);
        queueMicrotask(() => this.answerOpening());
    }

    send(message: string): void {
        this.sent.push(message);
        const { kind } = JSON.parse(message);
        if (RoundSocket.isNextSilent) {
            RoundSocket.isNextSilent = false;
        }
        else if (kind === 'lobby') {
            RoundSocket.knowsLobby = true;
            this.onmessage?.({ data: JSON.stringify({ game: 'checkers' }) });
        }
        else if (kind === undefined) {
            this.answerTicket();
        }
    }

    close(code = 1000): void {
        this.readyState = 3;
        this.onclose?.({ code });
    }

    private answerOpening(): void {
        if (RoundSocket.lostOpenings > 0) {
            RoundSocket.lostOpenings -= 1;
            this.close(1006);
            return;
        }
        this.readyState = 1;
        this.onopen?.();
    }

    private answerTicket(): void {
        if (!RoundSocket.knowsLobby) {
            this.close(4004);
        }
        else if (RoundSocket.isPresent) {
            this.onmessage?.({ data: JSON.stringify(round) });
        }
        else {
            this.close(4001);
        }
    }
}

beforeEach(() => {
    RoundSocket.opened = [];
    RoundSocket.isPresent = true;
    RoundSocket.knowsLobby = true;
    RoundSocket.lostOpenings = 0;
    RoundSocket.isNextSilent = false;
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('WebSocket', Object.assign(RoundSocket, { OPEN: 1 }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function openLobby(shown: RoomEvent.View, read: GuestLobbyPage['read'] = 'answered') {
    const page = new GuestLobbyPage(shown);
    page.read = read;
    await saveEventGuestAccess(guestRoomProofKey(lobby), {
        clientId: 'bea',
        sessionId: 'night-seat',
        accessToken: 'fixture',
        issuedAtEpochMs: 1,
        expiresAtEpochMs: 1 + ROOM_GUEST_LIFETIME_MS
    });
    const lifetime = new AbortController();
    // The first read is tried again for some seconds before the lobby opens without it.
    const [started] = await Promise.all([startGuestEvent(lobby, lifetime.signal), passTime(5_000)]);
    const container = document.createElement('div');
    const root = createRoot(container);
    onTestFinished(async () => {
        lifetime.abort();
        await act(async () => root.unmount());
    });
    await act(async () => root.render(<ActiveLobby kind="active" game="checkers" visit={visit} {...started} />));
    const findButtons = (label: string) => [...container.querySelectorAll('button')].filter((button) => button.textContent === label);
    const findButton = (label: string) => findButtons(label).at(0);
    return {
        page,
        findButton,
        findButtons,
        refresh: () => act(() => started.event.refresh()),
        press: (label: string) => act(async () => findButton(label)!.click()),
        pressSquare: (square: string) => act(async () => container.querySelector<HTMLButtonElement>(`[aria-label^="${square} "]`)!.click()),
        hasBoard: () => container.querySelector('[aria-label="Checkers board"]') !== null,
        read: () => container.textContent!,
        readNotices: () => [...container.querySelectorAll('[role=alert], [role=status]')].map((item) => item.textContent)
    };
}

async function openRound(shown = view) {
    const open = await openLobby(shown);
    await open.press('Resume seat');
    await passTime(1_000);
    expect(open.read()).toContain('Your turn');
    open.page.joins.length = 0;
    return open;
}

const passTime = (durationMs: number) => act(() => vi.advanceTimersByTimeAsync(durationMs));

/** The network goes, and with it the page's own socket and the table's. */
async function cutNetwork(page: GuestLobbyPage): Promise<void> {
    await act(async () => {
        page.cut();
        RoundSocket.opened.at(-1)!.close(1006);
    });
}

it('opens a running round again by itself after a short cut, and keeps the board meanwhile', async () => {
    const { page, hasBoard, read, findButton } = await openRound();
    await cutNetwork(page);
    await passTime(6_000);
    expect(hasBoard()).toBe(true);
    expect(read()).toContain('Reconnecting…');
    expect(findButton('Reconnect')).toBeUndefined();
    await act(async () => page.reopen());
    await passTime(1_000);
    expect(RoundSocket.opened).toHaveLength(2);
    expect(read()).toContain('Your turn');
    expect(hasBoard()).toBe(true);
});

it('opens the round again only after the player is back at the table from a hidden tab', async () => {
    const { page, read, hasBoard } = await openRound();
    RoundSocket.isPresent = false;
    await act(async () => {
        page.hide();
        RoundSocket.opened.at(-1)!.close(4001);
    });
    page.connect = 'unreachable';
    await act(async () => page.show());
    await passTime(3_000);
    expect(read()).not.toContain('Could not verify access.');
    expect(hasBoard()).toBe(true);
    expect(RoundSocket.opened).toHaveLength(1);
    page.restoreNetwork();
    RoundSocket.isPresent = true;
    await passTime(10_000);
    expect(page.joins).toEqual([court]);
    expect(RoundSocket.opened).toHaveLength(2);
    expect(read()).toContain('Your turn');
});

it('opens the round again by itself when the first opening after a return is lost', async () => {
    const { page, read, hasBoard, findButton } = await openRound();
    await cutNetwork(page);
    RoundSocket.lostOpenings = 3;
    await act(async () => page.reopen());
    await passTime(200);
    expect(read()).toContain('Connecting…');
    expect(hasBoard()).toBe(true);
    await passTime(5_000);
    expect(read()).toContain('Your turn');
    expect(findButton('Reconnect')).toBeUndefined();
    expect(RoundSocket.opened.filter(({ readyState }) => readyState === 1)).toHaveLength(1);
});

it('closes an opening that got no answer before it opens the round again', async () => {
    const { page, read } = await openRound();
    await cutNetwork(page);
    RoundSocket.isNextSilent = true;
    await act(async () => page.reopen());
    await passTime(31_000);
    expect(read()).toContain('Your turn');
    expect(RoundSocket.opened.filter(({ readyState }) => readyState === 1)).toHaveLength(1);
});

it('opens no round any more once the player has left it', async () => {
    const { page, press } = await openRound();
    await cutNetwork(page);
    RoundSocket.lostOpenings = 3;
    page.view = { ...view, revision: 2, offer: null };
    await act(async () => page.reopen());
    await passTime(1_000);
    const openings = RoundSocket.opened.length;
    await passTime(20_000);
    expect(RoundSocket.opened).toHaveLength(openings);
    await press('Play next');
});

it('keeps the lobby in view when the platform ends the seat during a cut', async () => {
    const { page, read } = await openRound();
    await cutNetwork(page);
    await passTime(12_000);
    page.view = { ...view, revision: 2, courts: [{ ...view.courts[0], availableSeats: 2 }], offer: null };
    await act(async () => page.endSeat());
    const shown = new Set<string>();
    for (let sample = 0; sample < 40; sample++) {
        shown.add(read());
        await passTime(250);
        if (sample === 4) {
            page.restoreNetwork();
        }
    }
    expect([...shown].filter((text) => !text.includes('Table 1'))).toEqual([]);
    expect(read()).toContain('0 of 2 seats taken');
    expect(page.joins).toEqual([lobby]);
});

it('says that it could not return to the lobby yet when the host releases the table and the entry fails', async () => {
    const { page, read } = await openRound();
    await cutNetwork(page);
    page.restoreNetwork();
    page.join = 'unreachable';
    page.view = { ...view, revision: 2, courts: [{ ...view.courts[0], availableSeats: 2 }], offer: null };
    await act(async () => page.endSeat());
    await passTime(1_000);
    expect(read()).toContain('Could not return to the lobby yet. This page keeps trying by itself.');
    page.restoreNetwork();
    await passTime(20_000);
    expect(page.joins).toEqual([lobby]);
    expect(read()).not.toContain('Could not return to the lobby');
});

/** The host releases the own table: the server does so, its answer is lost, and the platform ends the host's seat. */
async function loseReleaseAnswer() {
    const hosted = { ...view, isOrganizer: true };
    const open = await openRound(hosted);
    const { page, press } = open;
    page.change = 'unreachable';
    await press('Release table');
    await press('Confirm release');
    await cutNetwork(page);
    page.restoreNetwork();
    page.view = { ...hosted, revision: 2, courts: [{ ...view.courts[0], availableSeats: 2 }], offer: null };
    await act(async () => page.endSeat());
    await passTime(10_000);
    return open;
}

it('asks the host for the press that an unconfirmed release needs, and does not claim to go on by itself', async () => {
    const { page, press, readNotices, findButton } = await loseReleaseAnswer();
    expect(readNotices()).toContain('The server has not confirmed releasing the table yet.');
    expect(readNotices().join()).not.toMatch(/by itself|Still trying/);
    expect(findButton('Retry releasing the table')?.disabled).toBe(false);
    await press('Retry releasing the table');
    await passTime(1_000);
    expect(page.joins).toEqual([lobby]);
    expect(findButton('Play next')?.disabled).toBe(false);
    expect(readNotices().join()).not.toMatch(/confirm|return to the lobby/i);
});

it('does not say that the server refused a release whose first answer was lost', async () => {
    const { page, press, read, findButton } = await loseReleaseAnswer();
    page.change = 403;
    await press('Retry releasing the table');
    await passTime(1_000);
    expect(read()).toContain('Could not confirm releasing the table.');
    expect(read()).not.toContain('did not accept');
    expect(page.joins).toEqual([lobby]);
    expect(findButton('Play next')?.disabled).toBe(false);
});

it.each([
    ['the host releases the table', async ({ page, refresh }: Awaited<ReturnType<typeof openRound>>) => {
        page.view = { ...view, revision: 2, offer: null };
        await refresh();
    }],
    ['the table server started anew', async ({ press }: Awaited<ReturnType<typeof openRound>>) => {
        await act(async () => RoundSocket.opened.at(-1)!.close(4004));
        await press('Reopen lobby');
    }]
])('enters the lobby by itself, at the shared pace, when %s and only the entry fails', async (_, leave) => {
    const open = await openRound();
    const { page, read } = open;
    page.join = 'unreachable';
    vi.mocked(rallar.rooms.join).mockClear();
    await leave(open);
    await passTime(60_000);
    const entries = vi.mocked(rallar.rooms.join).mock.calls.length;
    expect(entries).toBeGreaterThan(5);
    // The shared waits double from at least 0.25 s to at least 4 s.
    expect(entries).toBeLessThan(21);
    page.restoreNetwork();
    await passTime(10_000);
    expect(page.joins).toEqual([lobby]);
    expect(read()).not.toContain('Could not return to the lobby');
});

it('goes to the lobby once when the table was released while the tab was hidden', async () => {
    const { page, read } = await openRound();
    await act(async () => page.hide());
    page.view = { ...view, revision: 2, courts: [{ ...view.courts[0], availableSeats: 2 }], offer: null };
    await act(async () => page.show());
    await passTime(10_000);
    expect(page.joins).toEqual([lobby]);
    expect(read()).toContain('0 of 2 seats taken');
});

it('enters the lobby once when the table is released between two attempts of the way back', async () => {
    const { page, refresh } = await openRound();
    await act(async () => page.hide());
    page.join = 'unreachable';
    await act(async () => page.show());
    await passTime(100);
    page.join = 'answered';
    page.view = { ...view, revision: 2, offer: null };
    await refresh();
    await passTime(20_000);
    expect(page.joins).toEqual([lobby]);
});

it.each([
    ['during the way back', (page: GuestLobbyPage) => {
        page.hide();
        page.join = 'unreachable';
        page.show();
    }],
    ['while the connection stands', () => {}]
])('gets to the lobby by itself when the table is released %s and the network fails', async (_, prepare) => {
    const { page, read, refresh, findButton } = await openRound();
    await act(async () => prepare(page));
    await passTime(100);
    page.connect = page.join = 'unreachable';
    page.view = { ...view, revision: 2, courts: [{ ...view.courts[0], availableSeats: 2 }], offer: null };
    await refresh();
    await passTime(1_000);
    page.restoreNetwork();
    await passTime(20_000);
    expect(read()).not.toContain('Reload to recover your place.');
    expect(page.joins).toEqual([lobby]);
    expect(findButton('Play next')?.disabled).toBe(false);
});

it('comes back to the table when the connection fails as the player takes the seat', async () => {
    const { page, press, read } = await openLobby(view);
    page.connect = 'unreachable';
    await press('Resume seat');
    await passTime(1_000);
    expect(read()).toContain('Your seat is not confirmed yet.');
    page.restoreNetwork();
    await passTime(10_000);
    expect(page.joins).toEqual([court]);
    expect(read()).not.toContain('Your seat is not confirmed yet.');
});

const offered = { ...view, offer: { ...view.offer!, deadline: 9e14 } };

/** A lobby with a seat to take, on a page that knows the server's time. */
function openOffer() {
    vi.spyOn(rallar, 'deadlineAfter').mockImplementation((durationMs) => Date.now() + durationMs);
    return openLobby(offered);
}

it('does not say that the seat was refused when the page is hidden while its player takes it', async () => {
    const { page, press, read } = await openOffer();
    page.view = view;
    page.onConnect = () => {
        page.onConnect = () => {};
        page.hide();
        // What a connect rejects with when the platform has ended it meanwhile.
        throw new Error('Rallar connection was cancelled because auth ended.');
    };
    await press('Take seat');
    await passTime(1_000);
    expect(read()).toContain('Your seat is not confirmed yet.');
    expect(read()).not.toContain('Could not take that seat.');
    await act(async () => page.show());
    await passTime(10_000);
    expect(page.joins).toEqual([court]);
    expect(read()).not.toContain('Your seat is not confirmed yet.');
});

it.each([
    ['the server refuses it', (page: GuestLobbyPage) => page.change = 409],
    ['the seat was offered anew meanwhile', (page: GuestLobbyPage) => {
        page.view = { ...offered, revision: 2, offer: { ...offered.offer, offerRevision: 2 } };
    }]
])('says that the player could not take the seat when %s', async (_, prepare) => {
    const { page, press, read } = await openOffer();
    prepare(page);
    await press('Take seat');
    await passTime(1_000);
    expect(read()).toContain('Could not take that seat. Check your current offer and try again.');
});

it('does not say that a taken seat is still pending while it returns to the lobby', async () => {
    const { page, readNotices, findButton } = await openRound();
    const joining = Promise.withResolvers<never>();
    vi.mocked(rallar.rooms.join).mockReturnValueOnce(joining.promise);
    await act(async () => page.hide());
    page.view = { ...view, revision: 2, offer: null };
    await act(async () => page.show());
    await passTime(1_000);
    expect(findButton('Play next')?.disabled).toBe(true);
    expect(readNotices()).not.toContain('Pending taking your seat…');
});

it.each([
    ['another tab took the connection', (page: GuestLobbyPage) => page.openInAnotherTab()],
    ['the server refused the way back', (page: GuestLobbyPage) => {
        page.connect = 403;
        page.hide();
        page.show();
    }]
])('does not blame the access at the board when %s', async (_, end) => {
    const { page, read, findButtons } = await openRound();
    await act(async () => {
        end(page);
        RoundSocket.opened.at(-1)!.close(4001);
    });
    await passTime(1_000);
    expect(findButtons('Reconnect')).toHaveLength(1);
    expect(read()).not.toContain('Could not verify access.');
});

it('opens one round for each return, however often the connection flaps', async () => {
    const { page, read } = await openRound();
    for (let flap = 0; flap < 5; flap++) {
        await cutNetwork(page);
        await act(async () => page.cut());
        await act(async () => page.reopen());
        await passTime(500);
    }
    expect(RoundSocket.opened).toHaveLength(6);
    expect(RoundSocket.opened.filter(({ readyState }) => readyState === 1)).toHaveLength(1);
    expect(read()).toContain('Your turn');
});

it('takes no move while the player is not present at the table, because the table would refuse it', async () => {
    const { page, read, pressSquare } = await openRound();
    await act(async () => page.cut());
    await pressSquare('a3');
    await pressSquare('b4');
    expect(read()).toContain('Reconnecting…');
    expect(RoundSocket.opened[0].sent.filter((message) => message.includes('"turn"'))).toEqual([]);
    await act(async () => page.reopen());
    await pressSquare('a3');
    await pressSquare('b4');
    expect(RoundSocket.opened[1].sent.filter((message) => message.includes('"turn"'))).toHaveLength(1);
});

it('sends a move once when the cut takes its answer', async () => {
    const { page, read, pressSquare } = await openRound();
    await pressSquare('a3');
    await pressSquare('b4');
    await cutNetwork(page);
    await act(async () => page.reopen());
    await passTime(1_000);
    const turns = RoundSocket.opened.flatMap(({ sent }) => sent).filter((message) => message.includes('"turn"'));
    expect(turns).toHaveLength(1);
    expect(read()).toContain('Your turn');
});

it('says after 7 s that it still tries, without a button that has no effect', async () => {
    const { page, readNotices, findButton } = await openRound();
    await cutNetwork(page);
    await passTime(8_000);
    expect(readNotices()).toContain(STILL_TRYING);
    expect(findButton('Reconnect')).toBeUndefined();
    expect(findButton('Retry')).toBeUndefined();
});

it('leaves the press to the player when only the table refuses while the room connection stands', async () => {
    const { read, findButton, press } = await openRound();
    await act(async () => RoundSocket.opened.at(-1)!.close(4001));
    await passTime(20_000);
    expect(read()).toContain('Could not verify access.');
    expect(RoundSocket.opened).toHaveLength(1);
    expect(findButton('Reconnect')).toBeDefined();
    await press('Reconnect');
    await passTime(500);
    expect(read()).toContain('Your turn');
});

it('shows no old board to a refused player who asks again, until the table has answered', async () => {
    const { read, hasBoard, press } = await openRound();
    await act(async () => RoundSocket.opened.at(-1)!.close(4001));
    expect(hasBoard()).toBe(false);
    RoundSocket.isNextSilent = true;
    await press('Reconnect');
    await passTime(500);
    expect(read()).toContain('Connecting…');
    expect(hasBoard()).toBe(false);
    await passTime(31_000);
    expect(read()).toContain('Your turn');
    expect(hasBoard()).toBe(true);
});

it('leads back to the round through the lobby, in the page, after the table server started anew', async () => {
    const { read, hasBoard, press } = await openRound();
    const reload = vi.spyOn(location, 'reload').mockImplementation(() => {});
    RoundSocket.knowsLobby = false;
    await act(async () => RoundSocket.opened.at(-1)!.close(1006));
    await press('Reconnect');
    await passTime(1_000);
    expect(read()).toContain('Round unavailable.');
    await press('Reopen lobby');
    await passTime(1_000);
    await press('Resume seat');
    await passTime(1_000);
    expect(hasBoard()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
});

it('gets back to the round when the network fails on the way from a round that is gone', async () => {
    const { page, hasBoard, press, findButton } = await openRound();
    RoundSocket.knowsLobby = false;
    await act(async () => RoundSocket.opened.at(-1)!.close(4004));
    page.connect = 'unreachable';
    await press('Reopen lobby');
    await passTime(1_000);
    page.connect = 'answered';
    await passTime(10_000);
    expect(page.joins.length).toBeGreaterThan(0);
    await press('Resume seat');
    await passTime(1_000);
    await press('Reopen lobby');
    await passTime(1_000);
    await press('Resume seat');
    await passTime(1_000);
    expect(hasBoard()).toBe(true);
    expect(findButton('Reconnect')).toBeUndefined();
});

it('keeps a lobby first opened in a cut, also when its player presses Retry meanwhile', async () => {
    const reload = vi.spyOn(location, 'reload').mockImplementation(() => {});
    const { page, read, press, findButton } = await openLobby({ ...view, offer: null }, 'unreachable');
    await passTime(1_000);
    expect(findButton('Retry')).toBeDefined();
    await press('Retry');
    await passTime(5_000);
    page.restoreNetwork();
    await passTime(31_000);
    expect(read()).toContain('Table 1');
    expect(reload).not.toHaveBeenCalled();
});

it('says that it still tries when a lobby that the server could not show loses its connection', async () => {
    const { page, readNotices, findButton } = await openLobby({ ...view, offer: null }, 503);
    await passTime(1_000);
    expect(readNotices()).toEqual(['Could not load Game Night. This page asks again by itself.']);
    page.connect = 'unreachable';
    await act(async () => page.hide());
    await act(async () => page.show());
    await passTime(2_000);
    expect(readNotices()).toEqual([STILL_TRYING]);
    expect(findButton('Retry')).toBeUndefined();
});

it('says only that another tab took the connection of a lobby that the server could not show', async () => {
    const { page, readNotices, findButton } = await openLobby({ ...view, offer: null }, 503);
    await act(async () => page.openInAnotherTab());
    await passTime(2_000);
    expect(readNotices()).toEqual(['Game Night is open in another tab, which took over the connection.']);
    expect(findButton('Retry')).toBeUndefined();
});

it('leaves the connection with the other tab when the table is released, until its player asks', async () => {
    const { page, refresh, press, readNotices, findButton, findButtons } = await openRound();
    await act(async () => page.openInAnotherTab());
    const { connects } = page;
    page.view = { ...view, revision: 2, courts: [{ ...view.courts[0], availableSeats: 2 }], offer: null };
    await refresh();
    await passTime(60_000);
    expect(page.connects).toBe(connects);
    expect(readNotices()).toEqual(['Game Night is open in another tab, which took over the connection.']);
    expect(findButtons('Reconnect')).toHaveLength(1);
    await press('Reconnect');
    await passTime(1_000);
    expect(page.joins).toEqual([lobby]);
    expect(readNotices()).toEqual([]);
    expect(findButton('Play next')?.disabled).toBe(false);
});

it('does not say any more that another tab has the connection once its player resumes the seat here', async () => {
    const { page, press, read, readNotices } = await openLobby(view);
    await act(async () => page.openInAnotherTab());
    await press('Resume seat');
    await passTime(1_000);
    expect(page.joins).toEqual([court]);
    expect(read()).toContain('Your turn');
    expect(readNotices().join()).not.toContain('another tab');
});

it('tells a removed guest that the access has ended, and offers no way to reconnect', async () => {
    const { page, read, findButton } = await openLobby({ ...view, offer: null });
    await act(async () => page.endAccess());
    await passTime(1_000);
    expect(read()).toContain('Game Night is closed or your access has ended.');
    expect(findButton('Retry')).toBeUndefined();
    expect(findButton('Reconnect')).toBeUndefined();
});

it('says that the server refused an action without blaming the connection', async () => {
    const { page, press, read } = await openLobby({ ...view, offer: null });
    page.change = 409;
    await press('Play next');
    await passTime(1_000);
    expect(read()).toContain('The server did not accept joining the queue.');
    expect(read()).not.toMatch(/check your connection/i);
});
