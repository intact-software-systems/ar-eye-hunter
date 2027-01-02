// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import * as courts from '@shared-react/temporary-game/use-room-match.ts';
import * as seats from '@shared-web/game/temporary-game-seat.ts';

import { TableCourt } from '../../../src/game-night/destination/table-court.tsx';
import { scope } from '../../../src/table-participants.ts';

// Friend Checkers counts its own rules version, and the court keeps the version of the rules that its pages replay.
vi.mock('../../../src/games.ts', async (load) => {
    const games = await load<typeof import('../../../src/games.ts')>();
    return { ...games, checkersGame: { ...games.checkersGame, version: 7 } };
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
});

async function openCourt(path: string, activity: string) {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    history.replaceState(null, '', path + '?game=court');
    vi.spyOn(seats, 'enterTemporaryGame').mockResolvedValue({
        roomRef: { ...scope, groupId: 'court' },
        sessionId: 'player',
        invitationSecret: undefined,
        court: { activity, matchId: 'match', returnUrl: '/' }
    });
    const play = vi.fn();
    const match = vi.spyOn(courts, 'useRoomMatch').mockReturnValue({
        view: {
            status: 'playing',
            seat: 1,
            isFull: true,
            hasRead: true,
            share: null,
            isConnected: true,
            error: null,
            moves: [],
            ownMove: null,
            refusal: null
        },
        play,
        deal() {},
        pass() {},
        playAgain() {},
        seatEnd: null,
        reconnect: null
    });
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(<TableCourt />));
    const close = () => act(async () => root.unmount());
    return { container, play, match, close };
}

it.each([
    ['/checkers-court', 'checkers', 'Checkers', ['c3', 'b4'], { path: ['c3', 'b4'] }],
    ['/table-court/four-in-a-row', 'four-in-a-row', 'Four in a Row', ['Column 3'], { turn: 2 }]
])('opens %s and plays a turn and a resignation into the move list', async (path, game, name, clicks, entry) => {
    const { container, play, match, close } = await openCourt(path, game);
    try {
        await vi.waitFor(() => expect(container.querySelector('h1')?.textContent).toBe(name));
        expect(match.mock.lastCall?.[1].rulesId).toBe(game + '.v1');
        const press = (label: string) =>
            act(async () =>
                Array.from(container.querySelectorAll('button')).find((button) => (button.getAttribute('aria-label') ?? button.textContent)?.startsWith(label))
                    ?.click()
            );
        for (const label of clicks) {
            await press(label);
        }
        expect(play.mock.lastCall).toEqual([entry]);
        await press('Resign');
        await press('Confirm resignation');
        expect(play.mock.lastCall).toEqual([{ resign: true }]);
    }
    finally {
        await close();
    }
});

it('refuses a seat of another game, and a game that needs dice or hidden values', async () => {
    const other = await openCourt('/table-court/chess', 'checkers');
    expect(other.container.textContent).toContain('This seat belongs to a different game.');
    await other.close();
    const hidden = await openCourt('/table-court/battleship', 'battleship');
    expect(hidden.container.textContent).toContain('Open Table from your Game Night seat.');
    await hidden.close();
});
