// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { RoomMatch } from '@shared-react/room-match/use-room-match.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../../src/catalogue.ts';
import { FriendMatch } from '../../src/checkers/friend-match.tsx';
import { TappedTableContext } from '../../src/kept-table/turn-alerts/tapped-table.tsx';
import type { EndedTable } from '../../src/party/group-table.tsx';
import type { TableRoom } from '../../src/table-room.ts';

const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'table' };
const fixture = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['ada', 'ben'] });
const both: GroupSnapshot = { ...fixture, group: { ...fixture.group, joinMode: 'code' } };
const page = vi.hoisted((): { view: RoomMatchView; played: Parameters<RoomMatch['play']>[]; } => ({
    view: {} as RoomMatchView,
    played: []
}));
vi.mock('@shared-react/room-match/use-room-match.ts', () => ({
    useRoomMatch: (): RoomMatch => ({
        view: page.view,
        start: () => {},
        play: (value, facts) => page.played.push([value, facts]),
        deal: () => {},
        pass: () => {},
        playAgain: () => {},
        reconnect: null,
        seatEnd: null
    })
}));

vi.mock('../../src/install/alert-device.ts', () => ({
    readAlertDevice: async () => ({ manager: {}, subscribed: false, publicKey: 'key' })
}));

function toList(...players: readonly string[]): RoomMatchView['list'] {
    return {
        listId: 'match-first',
        openedAtEpochMs: 1,
        seats: players.map((principalId, index) => ({ seat: index + 1, principalId }))
    };
}

const playing: RoomMatchView = {
    status: 'playing',
    isConnected: true,
    hasRead: true,
    error: null,
    isFull: true,
    canStart: false,
    canPlayAgain: false,
    list: toList('ada', 'ben'),
    seat: 1,
    moves: [],
    ownMove: null,
    refusal: null,
    share: null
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
let signedOut: boolean;
let dismissed: boolean;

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
    signedOut = false;
    dismissed = false;
    canEnd = true;
    page.played = [];
    snapshot = both;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** The player tapped the notification of a table. */
function tap(groupId: string) {
    const visit = { groupId, principalId: 'ada', series: '' };
    return {
        visit,
        dismiss: () => {
            dismissed = true;
        }
    };
}

interface Shown {
    readonly tapped?: ReturnType<typeof tap>;
    readonly moves?: readonly (readonly [number, ApiJsonValue])[];
    readonly table?: Partial<TableRoom>;
}

async function show(view: Partial<RoomMatchView>, { moves = [], table: options, tapped }: Shown = {}) {
    const list = moves.map(([seat, value], index) => ({ number: index + 1, seat, acceptedAtEpochMs: 1, value }));
    page.view = { ...playing, moves: list, ...view };
    const room: Partial<TableRoom['room']> = { roomRef, snapshot: () => snapshot };
    const table = { game: catalogue[0], room: room as TableRoom['room'], count: 2, creator: true, ...options };
    await act(async () =>
        root.render(
            <TappedTableContext value={tapped}>
                <FriendMatch
                    table={table}
                    leave={() => {
                        left = true;
                    }}
                    endTable={async (ending) => {
                        if (!canEnd) {
                            throw new Error('offline');
                        }
                        closed.push(ending);
                    }}
                    onEnd={(end) => ended.push(end)}
                    signedOut={() => {
                        signedOut = true;
                    }}
                />
            </TappedTableContext>
        )
    );
}

async function press(label: string) {
    const button = [...container.querySelectorAll('button')].find((item) => item.textContent === label || item.getAttribute('aria-label')?.startsWith(label));
    await act(async () => button!.click());
}

const waiting: Partial<RoomMatchView> = { status: 'waiting-for-players', seat: null, list: null, isFull: false };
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

it('offers to tell about a turn only at the board, because nobody can move before', async () => {
    vi.stubGlobal('Notification', { permission: 'default' });
    await show(waiting);
    expect(container.textContent).not.toContain('Tell me when it’s my turn');
    await show({});
    expect(container.textContent).toContain('Tell me when it’s my turn');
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

const invited = (status: 'left' | 'active' | 'invited'): GroupSnapshot => {
    return {
        ...both,
        group: { ...both.group, joinMode: 'invite-only' },
        members: both.members.map((member) => member.principalId === 'ben' ? { ...member, status } as GroupMember : member)
    };
};

it('ends a waiting table that only its invited friend could enter, once that friend left', async () => {
    snapshot = invited('active');
    await show(waiting);
    expect(container.textContent).not.toContain('the invitation you sent');
    snapshot = invited('left');
    await act(async () => tellRoomChange());
    expect(ended.map(({ status }) => status)).toEqual(['Your friend left before the game started. The table has closed.']);
});

it('waits for a friend whose invitation is open, and for a guest, who can come back with the link', async () => {
    snapshot = invited('invited');
    await show(waiting);
    snapshot = { ...invited('left'), group: { ...invited('left').group, temporaryPlayerRoom: true } } as GroupSnapshot;
    await show(waiting, { table: { temporary: {} } });
    await act(async () => tellRoomChange());
    expect(ended).toEqual([]);
});

it('tells the result of a game whose invited friend left, and not that it never started', async () => {
    snapshot = invited('left');
    await show({ ...waiting, isConnected: false });
    expect(ended).toEqual([]);
    await show({}, { moves: [[2, { resign: true }]] });
    expect(ended.map(({ result, status }) => [result, status])).toEqual([
        ['You won · Resignation', 'Your friend ended the game. The table has closed.']
    ]);
});

it('ends nothing before it knows whether the game started', async () => {
    await show({ ...waiting, isConnected: false });
    expect(container.textContent).toContain('Connecting to table…');
    expect(container.textContent).not.toMatch(/End game|Close table/);
    expect(container.textContent).toContain('Game library');
});

it('says in plain words that the table cannot be read', async () => {
    await show({ ...waiting, isConnected: false, error: 'Failed to fetch' });
    expect(container.textContent).toContain('Cannot reach the table. Trying again…');
    await show({ isConnected: false, error: 'Failed to fetch' });
    expect(container.textContent).toContain('Connection lost. Trying again…');
    expect(container.textContent).not.toContain('Failed to fetch');
});

it('keeps the meaning of an open question while the connection is lost, and takes no answer until it is back', async () => {
    await show(waiting);
    await press('Close table');
    await show({ ...waiting, isConnected: false });
    expect(container.textContent).toContain('Close this table? You cannot return to it later.');
    await press('Close now');
    expect(closed).toEqual([]);
    await show(waiting);
    await press('Close now');
    expect(closed).toEqual(['table']);
});

it('asks again when the game started behind an open question', async () => {
    await show(waiting);
    await press('Close table');
    await show({ status: 'rules-differ' });
    expect(container.textContent).not.toContain('Close this table?');
    await press('End game');
    await press('End for both');
    expect(closed).toEqual(['game']);
});

it('does not say who ended a table that closed', async () => {
    await show(waiting);
    snapshot = { ...both, group: { ...both.group, status: 'archived' } } as GroupSnapshot;
    await act(async () => tellRoomChange());
    expect(ended.map(({ status }) => status)).toEqual(['The table has closed. It was ended, or its time is over.']);
});

it('ends the game when its friend left, although somebody else took the free place', async () => {
    await show({ list: toList('ada', 'cleo') });
    expect(ended.map(({ status }) => status)).toEqual(['Your friend ended the game. The table has closed.']);
});

it('tells a person without a seat that the table has its players', async () => {
    await show({ seat: null, list: toList('ben', 'cleo') });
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

it('moves the focus to the choice about an unsent move, and back to where it was', async () => {
    await show({ ownMove: 'sending' });
    const library = [...container.querySelectorAll('button')].find(({ textContent }) => textContent === '← Library')!;
    library.focus();
    await press('← Library');
    expect(document.activeElement?.textContent).toBe('Stay');
    expect(document.activeElement?.closest('fieldset')?.querySelector('legend')?.textContent)
        .toBe('Your move is still on its way. The library opens once it has arrived.');
    await press('Stay');
    expect(document.activeElement).toBe(library);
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

it('hands the player whose sign-in ended back to the lobby, and the game goes on', async () => {
    await show({ isConnected: false });
    await act(async () => endSession());
    expect(signedOut).toBe(true);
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
    expect(page.played).toEqual([[{ path: ['a3', 'b4'] }, { alertSeats: [2] }]]);
    await show({}, { moves: [[1, { path: ['a3', 'b4'] }]] });
    expect(container.textContent).toContain('Friend’s turn');
});

it('offers a rematch in the same list and swaps the colours once the friend agrees', async () => {
    const resigned = [2, { resign: true }] as const;
    await show({}, { moves: [resigned] });
    expect(container.textContent).toContain('You won');
    await press('Rematch');
    expect(page.played).toEqual([[{ rematch: true }, { alertSeats: [2] }]]);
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
    expect(page.played).toEqual(Array(2).fill([{ rematch: true }, { alertSeats: [2] }]));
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

it('stays at the board whose notification was tapped, and leaves it for another table', async () => {
    await show({}, { tapped: tap('table') });
    expect([dismissed, left]).toEqual([true, false]);
    await show({}, { tapped: tap('other') });
    expect(left).toBe(true);
});

it('lets the player decide about another table when the move that was on its way is refused', async () => {
    const tapped = tap('other');
    await show({ ownMove: 'sending' }, { tapped });
    expect(container.textContent).toContain('The other game opens once it has arrived.');
    await show({ ownMove: null, refusal: 'number-conflict' }, { tapped });
    expect(left).toBe(false);
    await press('Open Checkers');
    expect(left).toBe(true);
});

it('forgets the tapped table when the player stays for an unsent move', async () => {
    const tapped = tap('other');
    await show({ ownMove: 'sending' }, { tapped });
    await press('Stay');
    expect([dismissed, left]).toEqual([true, false]);
});
