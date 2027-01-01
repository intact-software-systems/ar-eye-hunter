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
        if (kind === 'lobby') {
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
        if (!navigator.onLine) {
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
    const findButton = (label: string) => [...container.querySelectorAll('button')].find((button) => button.textContent === label);
    return {
        page,
        findButton,
        press: (label: string) => act(async () => findButton(label)!.click()),
        pressSquare: (square: string) => act(async () => container.querySelector<HTMLButtonElement>(`[aria-label^="${square} "]`)!.click()),
        hasBoard: () => container.querySelector('[aria-label="Checkers board"]') !== null,
        read: () => container.textContent!,
        readNotices: () => [...container.querySelectorAll('[role=alert], [role=status]')].map((item) => item.textContent)
    };
}

async function openRound() {
    const open = await openLobby(view);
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
