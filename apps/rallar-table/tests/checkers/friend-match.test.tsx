// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { PlayedRoomMatch } from '@shared-react/room-match/use-room-match.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../../src/catalogue.ts';
import { FriendMatch } from '../../src/checkers/friend-match.tsx';
import type { TableRoom } from '../../src/table-room.ts';

const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'table' };
const both = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['ada', 'ben'] });
const page = vi.hoisted((): { view: RoomMatchView; played: Parameters<PlayedRoomMatch['play']>[]; } => ({
    view: {} as RoomMatchView,
    played: []
}));
vi.mock('@shared-react/room-match/use-room-match.ts', () => ({
    useRoomMatch: (): PlayedRoomMatch => ({
        view: page.view,
        play: (value, alertSeats) => page.played.push([value, alertSeats]),
        reconnect: null
    })
}));

const playing: RoomMatchView = {
    status: 'playing',
    isConnected: true,
    error: null,
    isFull: true,
    seat: 1,
    players: ['ada', 'ben'],
    moves: [],
    ownMove: null,
    refusal: null
};
let root: Root;
let container: HTMLElement;
let snapshot: GroupSnapshot;
let tellRoomChange: () => void;
const calls = { leave: vi.fn(), started: vi.fn(), onEnd: vi.fn(), endGame: vi.fn<() => Promise<void>>() };

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(rallar, 'session').mockReturnValue({ clientId: 'ada' } as ReturnType<typeof rallar.session>);
    vi.spyOn(rallar.rooms, 'onChange').mockImplementation((listener) => {
        tellRoomChange = listener as () => void;
        return () => {};
    });
    Object.values(calls).forEach((call) => call.mockReset());
    page.played = [];
    snapshot = both;
    container = document.createElement('div');
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function show(view: Partial<RoomMatchView>, moves: readonly (readonly [number, ApiJsonValue])[] = []) {
    const list = moves.map(([seat, value], index) => ({ number: index + 1, seat, acceptedAtEpochMs: 1, value }));
    page.view = { ...playing, moves: list, ...view };
    const room: Partial<TableRoom['room']> = { roomRef, snapshot: () => snapshot };
    const table = { game: catalogue[0], room: room as TableRoom['room'], count: 2, creator: true };
    await act(async () => root.render(<FriendMatch table={table} {...calls} />));
}

async function press(label: string) {
    const button = [...container.querySelectorAll('button')].find((item) => item.textContent === label || item.getAttribute('aria-label')?.startsWith(label));
    await act(async () => button!.click());
}

it('waits for both players before the game, and keeps the game from then on', async () => {
    await show({ status: 'waiting-for-players', seat: null, isFull: false });
    expect(container.textContent).toContain('The game starts when you are both here.');
    expect(calls.started).not.toHaveBeenCalled();
    await show({});
    expect(calls.started).toHaveBeenCalledOnce();
});

it('asks for a reload when the game runs under other rules', async () => {
    await show({ status: 'rules-differ', seat: 1 });
    expect(container.textContent).toContain('This game started with another version of Checkers. Reload the page.');
});

it('says whose turn it is and sends a turn for an away friend, whose seat it names', async () => {
    await show({ isFull: false });
    expect(container.textContent).toContain('Your turn');
    expect(container.textContent).toContain('Your friend is away. The game waits for them, and your own move still counts.');
    await press('a3 ');
    await press('b4 ');
    expect(page.played).toEqual([[{ path: ['a3', 'b4'] }, [2]]]);
    await show({}, [[1, { path: ['a3', 'b4'] }]]);
    expect(container.textContent).toContain('Friend’s turn');
});

it('offers a rematch in the same list and swaps the colours once the friend agrees', async () => {
    const resigned = [2, { resign: true }] as const;
    await show({}, [resigned]);
    expect(container.textContent).toContain('You won');
    await press('Rematch');
    expect(page.played).toEqual([[{ rematch: true }, [2]]]);
    await show({}, [resigned, [1, { rematch: true }]]);
    expect(container.textContent).toContain('You asked for a rematch. It starts when your friend agrees.');
    await show({}, [resigned, [2, { rematch: true }]]);
    expect(container.textContent).toContain('Your friend asks for a rematch.');
    await show({}, [resigned, [1, { rematch: true }], [2, { rematch: true }]]);
    expect(container.textContent).toContain('You · Ivory');
    expect(container.textContent).toContain('Friend’s turn');
});

it('takes the offer that came first when both players ask for a rematch at the same moment', async () => {
    const resigned = [2, { resign: true }] as const;
    await show({}, [resigned]);
    await press('Rematch');
    await show({ refusal: 'number-conflict' }, [resigned, [2, { rematch: true }]]);
    expect(page.played).toEqual([[{ rematch: true }, [2]], [{ rematch: true }, [2]]]);
});

it('says what to do when the table reached its longest length', async () => {
    await show({ refusal: 'move-limit' });
    expect(container.textContent).toContain('this table has reached its longest length. End the game and open a new table.');
});

it('ends the game only after a second press, and says when that failed', async () => {
    calls.endGame.mockRejectedValue(new Error('offline'));
    await show({});
    await press('End game');
    expect(calls.endGame).not.toHaveBeenCalled();
    await press('End for both');
    expect(calls.endGame).toHaveBeenCalledOnce();
    expect(container.textContent).toContain('Could not end the game.');
    await press('Keep playing');
    expect(container.textContent).not.toContain('End this game for both of you?');
});

it('tells the player that the friend ended the game, with the result it had', async () => {
    await show({}, [[2, { resign: true }]]);
    expect(calls.onEnd).not.toHaveBeenCalled();
    snapshot = { ...both, members: both.members.filter(({ principalId }) => principalId === 'ada').concat({ ...both.members[1], status: 'left' } as never) };
    await act(async () => tellRoomChange());
    expect(calls.onEnd).toHaveBeenCalledWith({
        title: 'Checkers',
        result: 'You won · Resignation',
        status: 'Your friend ended the game. The table has closed.'
    });
});
