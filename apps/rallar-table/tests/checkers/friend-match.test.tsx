// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { PlayedRoomMatch } from '@shared-react/room-match/use-room-match.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../../src/catalogue.ts';
import { FriendMatch } from '../../src/checkers/friend-match.tsx';
import type { EndedTable } from '../../src/party/group-table.tsx';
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
let ended: EndedTable[];
let left: boolean;
/** What the player ended: the waiting table or the game. */
let closed: ('table' | 'game')[];
let canEnd: boolean;
let endSession: () => void;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(rallar, 'session').mockReturnValue({ clientId: 'ada' } as ReturnType<typeof rallar.session>);
    vi.spyOn(rallar.rooms, 'onChange').mockImplementation((listener) => {
        tellRoomChange = listener as () => void;
        return () => {};
    });
    vi.spyOn(rallar.auth, 'onChange').mockImplementation((listener) => {
        endSession = () => listener({ reason: 'expired', authenticated: false });
        return () => {};
    });
    ended = [];
    closed = [];
    left = false;
    canEnd = true;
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

interface Shown {
    readonly moves?: readonly (readonly [number, ApiJsonValue])[];
    readonly table?: Partial<TableRoom>;
}

async function show(view: Partial<RoomMatchView>, { moves = [], table: options }: Shown = {}) {
    const list = moves.map(([seat, value], index) => ({ number: index + 1, seat, acceptedAtEpochMs: 1, value }));
    page.view = { ...playing, moves: list, ...view };
    const room: Partial<TableRoom['room']> = { roomRef, snapshot: () => snapshot };
    const table = { game: catalogue[0], room: room as TableRoom['room'], count: 2, creator: true, ...options };
    await act(async () =>
        root.render(
            <FriendMatch
                table={table}
                leave={() => {
                    left = true;
                }}
                endTable={async (isWaiting) => {
                    if (!canEnd) {
                        throw new Error('offline');
                    }
                    closed.push(isWaiting ? 'table' : 'game');
                }}
                onEnd={(end) => ended.push(end)}
            />
        )
    );
}

async function press(label: string) {
    const button = [...container.querySelectorAll('button')].find((item) => item.textContent === label || item.getAttribute('aria-label')?.startsWith(label));
    await act(async () => button!.click());
}

const waiting: Partial<RoomMatchView> = { status: 'waiting-for-players', seat: null, players: [], isFull: false };
const friendStatus = (status: 'left' | 'active'): GroupSnapshot => ({
    ...both,
    members: both.members.map((member) => member.principalId === 'ben' ? { ...member, status } as GroupMember : member)
});

it('closes a waiting table after a second press, and a friend’s seat in the same way', async () => {
    await show(waiting);
    expect(container.textContent).toContain('Waiting for your friend. The game starts when you are both here.');
    await press('Close table');
    expect(closed).toEqual([]);
    await press('Close now');
    expect(closed).toEqual(['table']);
});

it('tells a friend who waits alone what to do', async () => {
    await show(waiting, { table: { creator: false } });
    expect(container.textContent).toContain('Ask your friend to open the game.');
});

it('keeps waiting when a friend leaves before the start, also after a return', async () => {
    await show(waiting, { table: { resuming: { series: '' } } });
    snapshot = friendStatus('left');
    await act(async () => tellRoomChange());
    expect(ended).toEqual([]);
    expect(container.textContent).toContain('Waiting for your friend.');
    expect(container.textContent).toContain('Your friend can use the invitation you sent.');
});

it('does not say who ended a table that closed', async () => {
    await show(waiting);
    snapshot = { ...both, group: { ...both.group, status: 'archived' } } as GroupSnapshot;
    await act(async () => tellRoomChange());
    expect(ended.map(({ status }) => status)).toEqual(['The table has closed. It was ended, or its time is over.']);
});

it('ends the game when its friend left, although somebody else took the free place', async () => {
    await show({ players: ['ada', 'cleo'] });
    expect(ended.map(({ status }) => status)).toEqual(['Your friend ended the game. The table has closed.']);
});

it('tells a person without a seat that the table has its players', async () => {
    await show({ seat: null, players: ['ben', 'cleo'] });
    expect(container.textContent).toContain('This table already has its two players.');
    expect(ended).toEqual([]);
});

it('leaves only after the last move has arrived, or when the player says so', async () => {
    await show({ ownMove: 'sending' });
    await press('← Library');
    expect(left).toBe(false);
    expect(container.textContent).toContain('Your move is still on its way.');
    await show({ ownMove: null });
    expect(left).toBe(true);
});

it('stays when the last move was refused, and leaves at once without one', async () => {
    await show({ ownMove: 'unanswered' });
    await press('← Library');
    await show({ ownMove: null, refusal: 'number-conflict' });
    expect(left).toBe(false);
    await press('← Library');
    expect(left).toBe(true);
});

it('leaves an unsent move behind when the player insists', async () => {
    await show({ ownMove: 'unanswered' });
    await press('← Library');
    await press('Leave anyway');
    expect(left).toBe(true);
});

it('says that the sign-in ended instead of trying for ever', async () => {
    await show({ isConnected: false });
    await act(async () => endSession());
    expect(container.textContent).toContain('Your sign-in has ended.');
    expect(container.textContent).not.toContain('Trying again…');
    expect(ended).toEqual([]);
});

it('tells a guest whose session ended that the table has closed', async () => {
    await show({}, { table: { temporary: {} } });
    await act(async () => endSession());
    expect(ended.map(({ status }) => status)).toEqual(['The table has closed. It was ended, or its time is over.']);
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
    await show({}, { moves: [[1, { path: ['a3', 'b4'] }]] });
    expect(container.textContent).toContain('Friend’s turn');
});

it('offers a rematch in the same list and swaps the colours once the friend agrees', async () => {
    const resigned = [2, { resign: true }] as const;
    await show({}, { moves: [resigned] });
    expect(container.textContent).toContain('You won');
    await press('Rematch');
    expect(page.played).toEqual([[{ rematch: true }, [2]]]);
    await show({}, { moves: [resigned, [1, { rematch: true }]] });
    expect(container.textContent).toContain('You asked for a rematch. It starts when your friend agrees.');
    await show({}, { moves: [resigned, [2, { rematch: true }]] });
    expect(container.textContent).toContain('Your friend asks for a rematch.');
    await show({}, { moves: [resigned, [1, { rematch: true }], [2, { rematch: true }]] });
    expect(container.textContent).toContain('You · Ivory');
    expect(container.textContent).toContain('Friend’s turn');
});

it('takes the offer that came first when both players ask for a rematch at the same moment', async () => {
    const resigned = [2, { resign: true }] as const;
    await show({}, { moves: [resigned] });
    await press('Rematch');
    await show({ refusal: 'number-conflict' }, { moves: [resigned, [2, { rematch: true }]] });
    expect(page.played).toEqual([[{ rematch: true }, [2]], [{ rematch: true }, [2]]]);
});

it('says what to do when the table reached its longest length', async () => {
    await show({ refusal: 'move-limit' });
    expect(container.textContent).toContain('this table has reached its longest length. End the game and open a new table.');
});

it('ends the game only after a second press, and says when that failed', async () => {
    await show({});
    canEnd = false;
    await press('End game');
    await press('End for both');
    expect(container.textContent).toContain('Could not end the game.');
    await press('Keep playing');
    expect(container.textContent).not.toContain('End this game for both of you?');
    canEnd = true;
    await press('End game');
    expect(closed).toEqual([]);
    await press('End for both');
    expect(closed).toEqual(['game']);
});

it('tells the player that the friend ended the game, with the result it had', async () => {
    await show({}, { moves: [[2, { resign: true }]] });
    expect(ended).toEqual([]);
    snapshot = friendStatus('left');
    await act(async () => tellRoomChange());
    expect(ended).toEqual([{
        title: 'Checkers',
        result: 'You won · Resignation',
        status: 'Your friend ended the game. The table has closed.'
    }]);
});
