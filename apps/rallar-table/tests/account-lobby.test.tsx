// @vitest-environment happy-dom
import { act, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { PlayedRoomMatch } from '@shared-react/room-match/use-room-match.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { rallar, type RallarRoomSession } from '@shared-web/browser/rallar.ts';
import { toRoomEntryUrl } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { createApiMutationDenial } from '../../../packages/tests/shared-web/api/create-api-mutation-denial.ts';

import { FriendLobby } from '../src/friend-lobby.tsx';
import { gameNightNavigation } from '../src/game-night/game-night-navigation.ts';
import type { TableRoom } from '../src/table-room.ts';
import { checkers, scope, tableOf } from './kept-table/table-fixture.ts';

const list = vi.hoisted((): { view: RoomMatchView; } => ({ view: {} as RoomMatchView }));
vi.mock('@shared-react/room-match/use-room-match.ts', () => ({
    useRoomMatch: (): PlayedRoomMatch => ({ view: list.view, play: () => {}, reconnect: null })
}));
vi.mock('@shared-web/browser/state-read/state-snapshot-http-api.ts', () => ({ listStateGroups: async () => [] }));

const link = toRoomEntryUrl(location.origin + '/', {
    intent: 'join',
    roomRef: { ...scope, groupId: 'table' },
    joinCode: null,
    participation: 'player'
}).right!.replace('#', '?game=checkers#');
const waiting: RoomMatchView = {
    status: 'waiting-for-players',
    isConnected: true,
    error: null,
    isFull: false,
    seat: null,
    players: [],
    moves: [],
    ownMove: null,
    refusal: null
};
let root: Root;
let container: HTMLElement;
let account: string | undefined;
let snapshot: GroupSnapshot;
/** The rooms that the server holds open. */
let open: string[];
let endSession: () => void;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('navigator', {
        locks: {
            request: async (_name: string, _options: object, hold: (lock: object) => Promise<void>) => await hold({})
        }
    });
    account = 'ada';
    snapshot = tableOf({ sessionIds: ['ada'] });
    open = ['table'];
    list.view = waiting;
    const room = {
        roomRef: { ...scope, groupId: 'table' },
        refresh: async () => room,
        snapshot: () => snapshot
    } as Partial<RallarRoomSession> as RallarRoomSession;
    vi.spyOn(rallar, 'setup').mockResolvedValue({} as Awaited<ReturnType<typeof rallar.setup>>);
    vi.spyOn(rallar, 'isConnected').mockReturnValue(true);
    vi.spyOn(rallar, 'session').mockImplementation(() =>
        account === undefined ? undefined : { clientId: account, username: account } as ReturnType<typeof rallar.session>
    );
    vi.spyOn(rallar, 'disconnect').mockResolvedValue(undefined as Awaited<ReturnType<typeof rallar.disconnect>>);
    vi.spyOn(rallar, 'start').mockImplementation(async () => ({ connected: true, session: rallar.session() }) as Awaited<ReturnType<typeof rallar.start>>);
    vi.spyOn(rallar.auth, 'login').mockImplementation(async ({ username }) => {
        account = username;
        return {} as Awaited<ReturnType<typeof rallar.auth.login>>;
    });
    vi.spyOn(rallar.auth, 'onChange').mockImplementation((listener) => {
        endSession = () => {
            account = undefined;
            listener({ reason: 'expired', authenticated: false });
        };
        return () => {};
    });
    vi.spyOn(rallar.rooms, 'onChange').mockReturnValue(() => {});
    vi.spyOn(rallar.rooms, 'session').mockReturnValue(room);
    vi.spyOn(rallar.rooms, 'enter').mockResolvedValue(room);
    vi.spyOn(rallar.rooms, 'join').mockImplementation(async () => snapshot);
    vi.spyOn(rallar.rooms, 'archive').mockImplementation(async () => {
        open = [];
        return snapshot;
    });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    gameNightNavigation.rememberFriendTable(undefined);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function openLobby(options: { readonly link?: string; readonly game?: TableRoom['game']; }) {
    await act(async () =>
        root.render(
            <Suspense>
                <FriendLobby link="" {...options} leave={() => root.render(<p>Library</p>)} />
            </Suspense>
        )
    );
    await act(() => vi.dynamicImportSettled());
}

async function press(label: string) {
    const button = [...container.querySelectorAll('button')].find(({ textContent }) => textContent === label);
    await act(async () => button!.click());
    await act(() => vi.dynamicImportSettled());
}

function fill(name: string, value: string) {
    container.querySelector<HTMLInputElement>(`input[name=${name}]`)!.value = value;
}

async function joinWithLink() {
    await openLobby({ link });
    fill('code', 'code');
    await press('Join table');
}

it('leaves the table open when its creator comes back with the link', async () => {
    await joinWithLink();
    expect(container.textContent).toContain('Waiting for your friend.');
    expect(open).toEqual(['table']);
});

it('says to a second device with the link that the game is open on another one', async () => {
    vi.mocked(rallar.rooms.join).mockRejectedValue(
        new Error('Joined the room, but entering it failed.', {
            cause: new ApiHttpError('PUT', '/sessions', 403, JSON.stringify(createApiMutationDenial('member-session-limit-reached', 403)))
        })
    );
    await joinWithLink();
    expect(container.querySelector('[role=alert]')?.textContent)
        .toBe('This game is open on another device. Close it there, or try again in two minutes.');
});

it('says that a table is full', async () => {
    vi.mocked(rallar.rooms.join).mockRejectedValue(
        new ApiHttpError('POST', '/join', 409, JSON.stringify(createApiMutationDenial('group-full', 409)))
    );
    await joinWithLink();
    expect(container.querySelector('[role=alert]')?.textContent).toBe('This table is full.');
});

it('leads the player whose sign-in ended at the table through the account form back to it', async () => {
    await joinWithLink();
    await act(async () => endSession());
    expect(container.querySelector('[role=alert]')?.textContent).toBe('Your sign-in has ended. Sign in to continue this game.');
    fill('username', 'ada');
    fill('password', 'secret');
    await press('Sign in');
    expect(container.textContent).toContain('Waiting for your friend.');
    expect(open).toEqual(['table']);
});

it('opens the account form for a player who created the table from the page of its game', async () => {
    gameNightNavigation.rememberFriendTable({ groupId: 'table', principalId: 'ada', series: '' });
    await openLobby({ game: checkers });
    await act(async () => endSession());
    expect(container.querySelector<HTMLInputElement>('input[name=username]')?.closest('details')).toBeNull();
});

it('closes the table that the server created while the player left', async () => {
    const answered = Promise.withResolvers<void>();
    vi.spyOn(rallar.rooms, 'rotateJoinCode').mockImplementation(async (_room, options) => {
        options?.signal?.throwIfAborted();
        return { joinCode: 'code' } as Awaited<ReturnType<typeof rallar.rooms.rotateJoinCode>>;
    });
    vi.spyOn(rallar.rooms, 'create').mockImplementation(async (input) => {
        open = ['created'];
        await answered.promise;
        // The answer to a request that the page gave up never reaches it.
        (input as { readonly signal?: AbortSignal; }).signal?.throwIfAborted();
        return snapshot;
    });
    await openLobby({ game: checkers });
    await press('Create table');
    await press('← Game library');
    expect(container.textContent).toBe('Library');
    await act(async () => answered.resolve());
    expect(open).toEqual([]);
});
