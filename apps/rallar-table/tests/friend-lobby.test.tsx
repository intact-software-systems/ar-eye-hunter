// @vitest-environment happy-dom
import { act, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { toTemporaryGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { NearbyAdvertisement } from '@shared-web/browser/rooms/nearby/nearby-advertisement.ts';
import { Either } from '@shared/resilience/Either.ts';

import { blackHole } from '../src/black-hole/black-hole.ts';
import { catalogue } from '../src/catalogue.ts';
import { FriendLobby } from '../src/friend-lobby.tsx';
import { gameNightNavigation } from '../src/game-night/game-night-navigation.ts';
import { openPrivateTable } from '../src/private/open-private-table.ts';
import { rulesChangedNotice } from '../src/private/private-table-rules.ts';
import { invitationBase } from '../src/read-invitation.ts';
import type { TableRoom } from '../src/table-room.ts';

vi.mock('../src/game-night/table-rollout.ts', () => ({ tableRollout: { nearby: true, parties: false, matchmaking: false } }));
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
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function renderLobby(link: string) {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    function render() {
        root.render(<Suspense>{left ? <p>Library</p> : <FriendLobby link={link} leave={leave} />}</Suspense>);
    }
    function leave() {
        left = true;
        render();
    }
    await act(async () => render());
    await act(() => vi.dynamicImportSettled());
}

/** A player back at their private table. */
async function openTable({ creator, privateSeat }: { creator: boolean; privateSeat: 'waiting' | 'playing'; }) {
    const game = catalogue.find(({ id }) => id === 'black-hole')!;
    const room: Partial<TableRoom['room']> = {
        roomRef,
        leave: async () => {
            seatFreed = true;
        }
    };
    vi.mocked(openPrivateTable).mockResolvedValue(
        Either.ofRight({ game, room: room as TableRoom['room'], count: 2, creator, temporary: {} })
    );
    gameNightNavigation.rememberFriendTable({ groupId: 'room', principalId: 'guest', series: 'series', privateSeat });
    await renderLobby('');
}

function findButton(name: string) {
    return Array.from(container.querySelectorAll('button')).find((item) => item.textContent?.includes(name));
}

async function press(name: string) {
    await act(async () => findButton(name)!.click());
}

/** What the referee tells the page, with or without a match. */
async function receive(match?: object) {
    await act(async () =>
        TableSocket.current.onmessage!({
            data: JSON.stringify({ game: blackHole.id, series: 'series', ready: match ? 2 : 1, seat: 0, votes: 0, match })
        })
    );
    await act(() => vi.dynamicImportSettled());
}

const newMatch = { id: 'match', position: blackHole.rules(2).initial(), history: [], revision: 0 };

describe('a guest at a private table', () => {
    beforeEach(() => openTable({ creator: false, privateSeat: 'playing' }));

    it('tells the player who stays why a private table closed, until they choose the library', async () => {
        await act(async () => TableSocket.current.onclose!({ code: 4004, reason: 'left' }));
        await act(async () => {});
        expect(seatFreed).toBe(true);
        expect(guestSession).toBe('ended');
        expect(page).toBe('same');
        expect(container.querySelector('[role=status]')?.textContent).toBe('Your friend left. The table has closed.');
        expect(gameNightNavigation.friendTable).toBeUndefined();

        await press('Game library');
        // The fresh page signs the stored account in again after the guest session ended.
        expect(page).toBe('fresh');
    });

    it('keeps the player who leaves a private table on the leaving screen until the library can load with their login', async () => {
        const ending = Promise.withResolvers<void>();
        disconnect.mockReturnValue(ending.promise);
        await press('Game library');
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
            await press('Game library');
            await vi.advanceTimersByTimeAsync(2_900);
            expect(page).toBe('same');
            await vi.advanceTimersByTimeAsync(200);
            expect(page).toBe('fresh');
        }
        finally {
            vi.useRealTimers();
        }
    });

    it('offers the guest no place in the list of nearby tables', async () => {
        await receive();
        expect(container.textContent).toContain('Waiting for players');
        expect(container.querySelector('.nearby-panel')).toBeNull();
    });
});

describe('a signed-in player whose private table has other rules', () => {
    beforeEach(() => {
        vi.spyOn(rallar, 'session').mockReturnValue(
            { clientId: 'guest', username: 'ada' } as ReturnType<typeof rallar.session>
        );
        vi.mocked(openPrivateTable).mockImplementation(async () => {
            await rallar.disconnect();
            return Either.ofLeft(rulesChangedNotice);
        });
    });

    async function expectOnlyTheNotice() {
        expect(container.textContent).toContain(rulesChangedNotice);
        expect(container.textContent).not.toContain('ada');
        expect(container.querySelectorAll('input')).toHaveLength(0);
        expect(Array.from(container.querySelectorAll('button'), ({ textContent }) => textContent))
            .toEqual(['← Game library']);
        await press('Game library');
        expect(page).toBe('fresh');
    }

    it('sees only the notice and the way back after following a link', async () => {
        vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
        const link = toTemporaryGameLink(invitationBase().href, roomRef, { kind: 'join', secret: 'a'.repeat(64) });
        await renderLobby(link);
        await press('Join private table');
        await expectOnlyTheNotice();
    });

    it('sees only the notice and the way back after returning to the table', async () => {
        gameNightNavigation.rememberFriendTable({
            groupId: 'room',
            principalId: 'guest',
            series: '',
            privateSeat: 'waiting'
        });
        await renderLobby('');
        await expectOnlyTheNotice();
    });
});

describe('the host of a private table', () => {
    const handle = 'ab12cd'.padEnd(64, '0');
    const start = vi.fn<typeof NearbyAdvertisement.start>();
    let withdrawn: number;

    beforeEach(() => {
        withdrawn = 0;
        vi.stubGlobal('fetch', async () => Response.json([]));
        start.mockReset().mockImplementation(({ onChange }) => {
            queueMicrotask(() => onChange({ status: 'active', handle, expiresAtEpochMs: Date.now() + 60_000 }));
            return async () => {
                withdrawn++;
                return { status: 'stopped' };
            };
        });
        vi.spyOn(NearbyAdvertisement, 'start').mockImplementation(start);
    });

    function panels() {
        return Array.from(container.querySelectorAll('.nearby-panel'));
    }

    async function turnOn() {
        await press('Let people nearby find this table');
        container.querySelector<HTMLInputElement>('.nearby-panel input')!.value = 'Green sofa';
        await press('Turn on');
        await act(async () => {});
        expect(container.textContent).toContain('Visible nearby as “Green sofa”.');
    }

    it('stays listed after Ready, on the same panel, until the match starts', async () => {
        await openTable({ creator: true, privateSeat: 'waiting' });
        await turnOn();
        const [panel] = panels();

        await press('Ready');
        await act(() => vi.dynamicImportSettled());
        expect(panels()).toEqual([panel]);
        await receive();
        expect(container.textContent).toContain('Waiting for players');
        expect(panels()).toEqual([panel]);
        expect(panel.textContent).toContain('Visible nearby as “Green sofa”.');
        expect(start).toHaveBeenCalledOnce();
        expect(withdrawn).toBe(0);

        await receive(newMatch);
        expect(panels()).toEqual([]);
        expect(withdrawn).toBe(1);
        expect(start).toHaveBeenCalledOnce();
    });

    it('can list the table again after a reload while players are awaited, and not during a match', async () => {
        await openTable({ creator: true, privateSeat: 'playing' });
        expect(panels()).toEqual([]);
        await receive();
        expect(panels()).toHaveLength(1);
        expect(panels()[0].textContent).toContain('This table is hidden.');
        await receive(newMatch);
        expect(panels()).toEqual([]);
        await receive();
        expect(panels()).toEqual([]);
    });
});
