// @vitest-environment happy-dom
import { act, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';

import { blackHole } from '../src/black-hole/black-hole.ts';
import { catalogue } from '../src/catalogue.ts';
import { checkers } from '../src/checkers/checkers.ts';
import { FriendLobby } from '../src/friend-lobby.tsx';
import { gameNightNavigation } from '../src/game-night/game-night-navigation.ts';
import { openPrivateTable } from '../src/private/open-private-table.ts';
import type { TableRoom } from '../src/table-room.ts';

vi.mock('../src/private/open-private-table.ts', () => ({ openPrivateTable: vi.fn() }));

const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'room' };

class TableSocket {
    static readonly OPEN = 1;
    static current: TableSocket;
    readyState = 1;
    readonly sent: string[] = [];
    onmessage: ((event: { data: string; }) => void) | null = null;
    onclose: ((event: { code: number; reason: string; }) => void) | null = null;
    constructor() {
        TableSocket.current = this;
    }
    send(message: string) {
        this.sent.push(message);
    }
    close() {}
}

const disconnect = vi.fn<typeof rallar.disconnect>();
let container: HTMLElement;
let root: Root;
let left: boolean;
let seatFreed: boolean;
let guestSession: 'open' | 'ended';
let page: 'same' | 'fresh';
let endSession: () => void;

beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('WebSocket', TableSocket);
    vi.stubGlobal('navigator', {
        locks: {
            request: async (_name: string, _options: object, hold: (lock: object) => Promise<void>) => await hold({})
        }
    });
    vi.spyOn(rallar, 'setup').mockResolvedValue({} as Awaited<ReturnType<typeof rallar.setup>>);
    vi.spyOn(rallar, 'session').mockReturnValue({ clientId: 'guest' } as ReturnType<typeof rallar.session>);
    vi.spyOn(rallar.auth, 'onChange').mockImplementation((listener) => {
        endSession = () => listener({ reason: 'expired', authenticated: false });
        return () => {};
    });
    vi.spyOn(rallar.ws, 'onLifecycle').mockReturnValue(() => {});
    disconnect.mockReset().mockImplementation(async () => {
        guestSession = 'ended';
    });
    vi.spyOn(rallar, 'disconnect').mockImplementation(disconnect);
    vi.spyOn(window.location, 'reload').mockImplementation(() => {
        page = 'fresh';
    });
    left = false;
    seatFreed = false;
    guestSession = 'open';
    page = 'same';
    await openPlayingGuest();
});

afterEach(async () => {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** A guest back at the private table it was playing at. */
async function openPlayingGuest() {
    const game = catalogue.find(({ id }) => id === 'black-hole');
    const room: Partial<TableRoom['room']> = {
        roomRef,
        leave: async () => {
            seatFreed = true;
        }
    };
    vi.mocked(openPrivateTable).mockResolvedValue(
        { game: game!, room: room as TableRoom['room'], count: 2, authority: 'server', creator: false, temporary: {} }
    );
    gameNightNavigation.rememberFriendTable({ groupId: 'room', principalId: 'guest', series: 'series', privateSeat: 'playing' });
    container = document.createElement('div');
    root = createRoot(container);
    function render() {
        root.render(<Suspense>{left ? <p>Library</p> : <FriendLobby link="" leave={leave} />}</Suspense>);
    }
    function leave() {
        left = true;
        render();
    }
    await act(async () => render());
    await act(() => vi.dynamicImportSettled());
}

async function pressLibrary() {
    const button = Array.from(container.querySelectorAll('button')).find((item) => item.textContent?.includes('Game library'));
    await act(async () => button!.click());
}

it('tells the player who stays why a private table closed, until they choose the library', async () => {
    await act(async () => TableSocket.current.onclose!({ code: 4004, reason: 'left' }));
    await act(async () => {});
    expect(seatFreed).toBe(true);
    expect(guestSession).toBe('ended');
    expect(page).toBe('same');
    expect(container.querySelector('[role=status]')?.textContent).toBe('Your friend left. The table has closed.');
    expect(gameNightNavigation.friendTable).toBeUndefined();

    await pressLibrary();
    // The fresh page signs the stored account in again after the guest session ended.
    expect(page).toBe('fresh');
});

it('keeps the player who leaves a private table on the leaving screen until the library can load with their login', async () => {
    const ending = Promise.withResolvers<void>();
    disconnect.mockReturnValue(ending.promise);
    await pressLibrary();
    // The library would be open for play here, and the reload would end whatever the player opened in it.
    expect(left).toBe(false);
    expect(container.textContent).toBe('Leaving the table…');
    expect(page).toBe('same');
    await act(async () => ending.resolve());
    expect(page).toBe('fresh');
});

it('keeps the finished result when a friend leaves instead of playing again', async () => {
    const result = { winner: 1, reason: 'Lower sum wins.' };
    const match = { id: 'match', position: blackHole.rules(2).initial(), history: [], revision: 3, result };
    await act(async () =>
        TableSocket.current.onmessage!({
            data: JSON.stringify({ game: blackHole.id, authority: 'server', serverClassics: true, series: 'series', ready: 2, seat: 1, votes: 0, match })
        })
    );
    await act(() => vi.dynamicImportSettled());
    await act(async () => TableSocket.current.onclose!({ code: 4004, reason: 'left' }));
    expect(container.textContent).toContain('You won · Lower sum wins.');
    expect(container.textContent).toContain('Your friend left.');
});

it('shows that the table has closed when the server has ended the guest’s seat', async () => {
    await act(async () => endSession());
    expect(container.querySelector('[role=status]')?.textContent).toBe('The table has closed.');
});

it('opens the library after three seconds when the server does not confirm that the player left', async () => {
    vi.useFakeTimers();
    try {
        disconnect.mockReturnValue(new Promise(() => {}));
        await pressLibrary();
        await vi.advanceTimersByTimeAsync(2_900);
        expect(page).toBe('same');
        await vi.advanceTimersByTimeAsync(200);
        expect(page).toBe('fresh');
    }
    finally {
        vi.useRealTimers();
    }
});

async function serverView(fields: object) {
    const view = { game: 'checkers', series: 'series', seat: 0, ready: 2, votes: 0, authority: 'server', serverClassics: true, ...fields };
    await act(async () => TableSocket.current.onmessage!({ data: JSON.stringify(view) }));
    await act(() => vi.dynamicImportSettled());
}

it('resumes a server classic after a switch and sends the move against the confirmed series', async () => {
    const match = { id: 'board', position: checkers.initial(), history: [], revision: 0 };
    await serverView({ match });
    expect(container.textContent).toContain('Your turn');
    for (const square of ['a3', 'b4']) {
        await act(async () => container.querySelector<HTMLButtonElement>('[aria-label^="' + square + ' "]')!.click());
    }
    expect(JSON.parse(TableSocket.current.sent.at(-1)!)).toEqual({
        kind: 'turn',
        id: 'board',
        revision: 0,
        action: ['a3', 'b4'],
        series: 'series'
    });
});

async function clickButton(name: string) {
    const button = Array.from(container.querySelectorAll('button')).find((item) => item.textContent === name);
    await act(async () => button!.click());
}

const finished = {
    game: 'black-hole',
    match: { id: 'end', position: blackHole.rules(2).initial(), history: [], revision: 3, result: { winner: 0, reason: 'Resignation' } }
};

it('keeps Ludo visibly server-only when the next classic would be hosted by a player', async () => {
    await serverView(finished);
    await clickButton('Choose another game');
    const classics = container.querySelector('select')?.closest('fieldset');
    expect(classics?.textContent).toContain('Suggest Chess');
    expect(classics?.textContent).not.toContain('Suggest Ludo');
    const serverOnly = Array.from(container.querySelectorAll('legend')).find((legend) => /server referee only/i.test(legend.textContent));
    expect(serverOnly?.closest('fieldset')?.textContent).toContain('Suggest Ludo');
    await clickButton('Suggest Ludo');
    expect(JSON.parse(TableSocket.current.sent.at(-1)!)).toEqual({
        kind: 'suggest',
        id: 'end',
        revision: 3,
        game: 'ludo',
        version: 1,
        series: 'series'
    });
});

it('offers a server classic only when both seats support it and binds agreement to the proposed referee', async () => {
    await serverView({ ...finished, serverClassics: false });
    await clickButton('Choose another game');
    expect(container.querySelector('select')).toBeNull();
    await serverView(finished);
    const select = container.querySelector('select');
    expect(select?.value).toBe('host');
    await act(async () => {
        select!.value = 'server';
        select!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await clickButton('Suggest Chess');
    const choice = { id: 'end', revision: 3, game: 'chess', version: 1, series: 'series' };
    expect(JSON.parse(TableSocket.current.sent.at(-1)!)).toEqual({ ...choice, kind: 'suggest-server' });
    await serverView({
        ...finished,
        proposal: { id: 'proposal', game: 'chess', version: 1, matchId: 'end', revision: 3, authority: 'server', votes: 1, agreed: false }
    });
    expect(container.textContent).toContain('Server referee');
    await clickButton('Play Chess');
    expect(JSON.parse(TableSocket.current.sent.at(-1)!)).toEqual({ ...choice, kind: 'agree-server', proposal: 'proposal' });
});
