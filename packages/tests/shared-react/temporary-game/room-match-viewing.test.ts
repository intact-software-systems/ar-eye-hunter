// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { RoomMatchViewing } from '@shared-react/temporary-game/room-match-viewing.tsx';
import type { RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { PlayerRoomPage, ROOM_ONE } from '../room-viewing/player-room-page.ts';

const entry = vi.hoisted(() => ({ rallar: {} }));
vi.mock('@shared-web/browser/rallar.ts', () => entry);

type ShownView = Pick<RoomMatch['view'], 'listId' | 'moves' | 'status'>;

const move: RoomMoveList.Move = { number: 1, seat: 1, acceptedAtEpochMs: 1, value: 'e4' };

let page: PlayerRoomPage;
beforeEach(() => {
    page = new PlayerRoomPage();
    Object.assign(entry.rallar, page.browser);
});
afterEach(async () => {
    await page.close();
    vi.unstubAllGlobals();
});

function show(match: Partial<ShownView>, seatEnd: string | null = null) {
    return page.render(createElement(RoomMatchViewing, {
        match: { view: { listId: 'match-1', moves: [move], status: 'playing', ...match }, seatEnd },
        room: ROOM_ONE,
        toView: (moves: readonly RoomMoveList.Move[]) => ({ moveCount: moves.length }),
        whatViewersSee: 'Viewers see the number of moves.',
        viewerPage: '/watch'
    }));
}

it('asks the player to agree to the match that is played now, and sends its view once all agreed', async () => {
    page.subjectId = 'match-1';
    page.agreed = ['ben'];
    await show({});
    expect(page.line()).toBe('Let people watch · 1 of 2 agreed');
    await page.press('I agree');
    expect(page.changes).toEqual([{ room: 'one', action: 'agree', subjectId: 'match-1' }]);
    expect(page.line()).toBe('Let people watch · Others can watch now');
    expect(page.sent).toEqual(['one match-1 {"moveCount":1}']);
});

it('needs a new agreement for the next match', async () => {
    page.subjectId = 'match-1';
    page.agreed = ['ada', 'ben'];
    await show({ listId: 'match-2', moves: [] });
    expect(page.line()).toBe('Let people watch');
    expect(page.link()).toBeUndefined();
    expect(page.sent).toEqual([]);
});

it.each([
    ['before the match is open', { listId: null }, null],
    ['when the page cannot read the match', { status: 'rules-differ' as const }, null],
    ['after the seat ended', {}, 'Your seat at this table has ended.']
])('shows nothing %s', async (_, match, seatEnd) => {
    await show(match, seatEnd);
    expect(page.container.textContent).toBe('');
    expect(page.readCount).toBe(0);
});

it('shows nothing to somebody who only watches in the room', async () => {
    await page.becomeSpectator();
    await show({});
    expect(page.container.textContent).toBe('');
});
