// @vitest-environment happy-dom
import { act, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { RoomMatch } from '@shared-react/room-match/use-room-match.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import {
    rallar,
    type RallarCreateRoomInput,
    type RallarRoomJoinPartialFailureError,
    type RallarRoomSession
} from '@shared-web/browser/rallar.ts';
import { toRoomEntryUrl } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { createApiMutationDenial } from '../../../packages/tests/shared-web/api/create-api-mutation-denial.ts';

import { FriendLobby } from '../src/friend-lobby.tsx';
import { gameNightNavigation } from '../src/game-night/game-night-navigation.ts';
import { TappedTableContext } from '../src/kept-table/turn-alerts/tapped-table.tsx';
import type { TableRoom } from '../src/table-room.ts';
import { checkers, chess, scope, tableOf } from './kept-table/table-fixture.ts';

const list = vi.hoisted((): { view: RoomMatchView; } => ({ view: {} as RoomMatchView }));
vi.mock('@shared-react/room-match/use-room-match.ts', () => ({
    useRoomMatch: (): RoomMatch => ({
        view: list.view,
        play: () => {},
        deal: () => {},
        pass: () => {},
        playAgain: () => {},
        reconnect: null,
        seatEnd: null
    })
}));
vi.mock('@shared-web/browser/state-read/state-snapshot-http-api.ts', () => ({ listStateGroups: async () => [] }));

const linkTo = (game: string) =>
    toRoomEntryUrl(location.origin + '/', {
        intent: 'join',
        roomRef: { ...scope, groupId: 'table' },
        joinCode: null,
        participation: 'player'
    }).right!.replace('#', '?game=' + game + '#');
const link = linkTo('checkers');
/** The table of a notification that the player tapped while the lobby was open. */
const tapped = { visit: { groupId: 'other', principalId: 'ada', series: '' }, dismiss: () => {} };
const waiting: RoomMatchView = {
    status: 'waiting-for-players',
    isConnected: true,
    hasRead: true,
    error: null,
    isFull: false,
    seat: null,
    players: [],
    moves: [],
    ownMove: null,
    refusal: null,
    share: null
};
let root: Root;
let container: HTMLElement;
let account: string | undefined;
let snapshot: GroupSnapshot;
/** The rooms that the server holds open. */
let open: string[];
let endSession: () => void;
let isLocked: boolean;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('navigator', { locks: { request: requestLock } });
    isLocked = false;
    account = 'ada';
    snapshot = tableOf({ sessionIds: ['ada'] });
    open = ['table'];
    list.view = waiting;
    const room = roomOf('table');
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
    vi.spyOn(rallar.rooms, 'session').mockImplementation((ref) => roomOf((ref as GroupRef).groupId));
    vi.spyOn(rallar.rooms, 'enter').mockResolvedValue(room);
    vi.spyOn(rallar.rooms, 'join').mockImplementation(async () => snapshot);
    vi.spyOn(rallar.rooms, 'archive').mockImplementation(async (ref) => {
        open = open.filter((groupId) => groupId !== (ref as GroupRef).groupId);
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

/** As Web Locks: one holder at a time. Nobody here waits for the next turn. */
async function requestLock(_name: string, options: LockOptions, hold: (lock: object | null) => Promise<void>) {
    if (isLocked) {
        await (options.ifAvailable ? hold(null) : new Promise(() => {}));
        return;
    }
    isLocked = true;
    try {
        await hold({});
    }
    finally {
        isLocked = false;
    }
}

function roomOf(groupId: string): RallarRoomSession {
    const room: Partial<RallarRoomSession> = {
        roomRef: { ...scope, groupId },
        refresh: async () => roomOf(groupId),
        snapshot: () => snapshot
    };
    return room as RallarRoomSession;
}

interface Lobby {
    readonly link?: string;
    readonly game?: TableRoom['game'];
    readonly tap?: typeof tapped;
}

async function openLobby({ tap, ...options }: Lobby) {
    await act(async () =>
        root.render(
            <TappedTableContext value={tap}>
                <Suspense>
                    <FriendLobby link="" {...options} leave={() => root.render(<p>Library</p>)} />
                </Suspense>
            </TappedTableContext>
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

it('keeps the way back of a player whose sign-in ended when another account signs in', async () => {
    await joinWithLink();
    await act(async () => endSession());
    fill('username', 'ben');
    fill('password', 'secret');
    await press('Sign in');
    expect(container.textContent).toContain('Signed in as ben');
    expect(container.querySelector('[role=alert]')).toBeNull();
    expect(gameNightNavigation.friendTable).toEqual({ groupId: 'table', principalId: 'ada', series: '' });
});

it('opens the account form for a player who created the table from the page of its game', async () => {
    gameNightNavigation.rememberFriendTable({ groupId: 'table', principalId: 'ada', series: '' });
    await openLobby({ game: checkers });
    await act(async () => endSession());
    expect(container.querySelector<HTMLInputElement>('input[name=username]')?.closest('details')).toBeNull();
});

it('opens friend play again while the server still creates a table, and then closes only that one', async () => {
    const answered = Promise.withResolvers<GroupSnapshot>();
    vi.spyOn(rallar.rooms, 'rotateJoinCode')
        .mockResolvedValue({ joinCode: 'code' } as Awaited<ReturnType<typeof rallar.rooms.rotateJoinCode>>);
    vi.spyOn(rallar.rooms, 'create').mockImplementationOnce(async (input) => {
        const created = await answered.promise;
        // The answer to a request that the page gave up never reaches it.
        (input as RallarCreateRoomInput).signal?.throwIfAborted();
        return created;
    }).mockImplementation(async () => {
        open.push('next');
        return tableOf({ groupId: 'next', sessionIds: ['ada'] });
    });
    await openLobby({ game: checkers });
    await press('Create table');
    await press('← Game library');
    await openLobby({ game: checkers });
    expect(container.querySelector('[role=alert]')).toBeNull();
    await press('Create table');
    open.push('late');
    await act(async () => answered.resolve(tableOf({ groupId: 'late', sessionIds: ['ada'] })));
    expect(open).toEqual(['table', 'next']);
    expect(container.textContent).toContain('Waiting for your friend.');
});

it('closes a table that the server created but the page could not enter', async () => {
    vi.spyOn(rallar.rooms, 'create').mockImplementation(async () => {
        open.push('created');
        throw Object.assign(
            new Error('Joined the room, but entering it failed.'),
            {
                name: 'RallarRoomJoinPartialFailureError',
                joinedRoom: tableOf({ groupId: 'created' })
            } satisfies Pick<RallarRoomJoinPartialFailureError, 'name' | 'joinedRoom'>
        );
    });
    await openLobby({ game: checkers });
    await press('Create table');
    expect(container.querySelector('[role=alert]')?.textContent).toBe('Could not create the table. Try again.');
    expect(open).toEqual(['table']);
});

it('leaves a lobby without a table at once for the table of a tapped notification', async () => {
    await openLobby({ game: checkers, tap: tapped });
    expect(container.textContent).toBe('Library');
});

it('asks before a tapped notification closes a game that lives in the pages', async () => {
    snapshot = tableOf({ game: chess, sessionIds: ['ben', 'ada'] });
    const lobby = { link: linkTo('chess') };
    await openLobby(lobby);
    fill('code', 'code');
    await press('Join table');
    await openLobby({ ...lobby, tap: tapped });
    expect(container.textContent).toContain('Opening that game ends what is on this screen.');
    await press('Open Checkers');
    expect(container.textContent).toBe('Library');
});
