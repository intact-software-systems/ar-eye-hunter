// @vitest-environment happy-dom
import { act, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';

import { blackHole } from '../src/black-hole/black-hole.ts';
import { catalogue } from '../src/catalogue.ts';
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

const leaveRoom = vi.fn<TableRoom['room']['leave']>();
const disconnect = vi.fn();
const reload = vi.fn();
let container: HTMLElement;
let root: Root;
let left: boolean;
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
    vi.spyOn(rallar, 'disconnect').mockImplementation(disconnect.mockReset().mockResolvedValue(undefined));
    vi.spyOn(window.location, 'reload').mockImplementation(reload.mockReset());
    left = false;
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
    const room: Partial<TableRoom['room']> = { roomRef, leave: leaveRoom.mockReset() };
    vi.mocked(openPrivateTable).mockResolvedValue(
        { game, room: room as TableRoom['room'], count: 2, creator: false, temporary: {} } as Partial<TableRoom> as TableRoom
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
    expect(leaveRoom).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(container.querySelector('[role=status]')?.textContent).toBe('Your friend left. The table has closed.');
    expect(gameNightNavigation.friendTable).toBeUndefined();

    await pressLibrary();
    // The fresh page signs the stored account in again after the guest session ended.
    expect(reload).toHaveBeenCalledTimes(1);
});

it('keeps the player who leaves a private table on the leaving screen until the library can load with their login', async () => {
    const ending = Promise.withResolvers<void>();
    disconnect.mockReturnValue(ending.promise);
    await pressLibrary();
    // The library would be open for play here, and the reload would end whatever the player opened in it.
    expect(left).toBe(false);
    expect(container.textContent).toBe('Leaving the table…');
    expect(reload).not.toHaveBeenCalled();
    await act(async () => ending.resolve());
    expect(reload).toHaveBeenCalledTimes(1);
});

it('keeps the finished result when a friend leaves instead of playing again', async () => {
    const result = { winner: 1, reason: 'Lower sum wins.' };
    const match = { id: 'match', position: blackHole.rules(2).initial(), history: [], revision: 3, result };
    await act(async () =>
        TableSocket.current.onmessage!({
            data: JSON.stringify({ game: blackHole.id, series: 'series', ready: 2, seat: 1, votes: 0, match })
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
        expect(reload).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(200);
        expect(reload).toHaveBeenCalledTimes(1);
    }
    finally {
        vi.useRealTimers();
    }
});
