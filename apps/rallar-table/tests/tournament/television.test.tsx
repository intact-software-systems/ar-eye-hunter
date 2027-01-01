// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    expect,
    test,
    vi
} from 'vitest';

import { computeDraw, createDraw } from '../../server/tournament/draw.ts';
import type { AssignmentView } from '../../src/tournament/cup.ts';
import type { Draw } from '../../src/tournament/draw.ts';
import type { TournamentScreen } from '../../src/tournament/screen.ts';
import { Television } from '../../src/tournament/television.tsx';

function render(draw: Draw, mixedGames = false, assignments: readonly AssignmentView[] = []) {
    const cup = { game: 'four-in-a-row', mixedGames, draw, tableCount: 2, finishes: [], assignments } as const;
    const view = {
        format: draw.format,
        mixedGames,
        revision: 1,
        title: 'Evening',
        stations: [],
        mode: 'auto',
        showingInvitation: false,
        entrants: [],
        preview: null,
        cup
    } as const;
    return renderToStaticMarkup(<Television screen={{ view, mode: 'bracket', invitation: null }} />);
}

test('league bracket mode announces the called pair beside the standings', () => {
    const draw = createDraw([1, 2, 3, 4], 'round-robin').right!;
    const display = render(draw, false, [{
        slot: 1,
        attempt: 1,
        table: 1,
        station: 2,
        physical: null,
        players: [1, 2],
        ready: [],
        allowed: [],
        view: { game: 'four-in-a-row', seat: null, ready: 0, interrupted: false, paused: false }
    }]);
    expect(display).toContain('Called · Table 1 · Station 2');
    expect(display).toContain('Player 1');
    expect(display).toContain('Player 2');
});

test('the TV distinguishes a completed drawn round robin from a pending winner', () => {
    const draw = createDraw([1, 2], 'round-robin').right!;
    expect(render(draw)).toContain('Next · Player 1 vs Player 2');
    const finished = computeDraw(draw, { slot: 1, attempt: 1, outcome: 'draw' }).right!;
    expect(render(finished)).toContain('Joint champions · Player 1, Player 2');
    expect(render(finished)).not.toContain('Next ·');
});

test('the TV shows the two most recent league finishes even when a lower slot finishes last', () => {
    let draw = createDraw([1, 2, 3, 4, 5, 6, 7, 8], 'round-robin').right!;
    for (const slot of [28, 27, 1, 28]) {
        draw = computeDraw(draw, { slot, attempt: 1, outcome: 'draw' }).right!;
    }
    const display = render(draw);
    expect(display).toContain('Draw #27 · Draw #1');
    expect(display).not.toContain('Draw #28');
});

test('league standings distinguish physical wins and draws from digital results', () => {
    let draw = createDraw([1, 2, 3, 4], 'round-robin').right!;
    draw = computeDraw(draw, { slot: 5, attempt: 1, outcome: 4 }).right!;
    draw = computeDraw(draw, { slot: 6, attempt: 1, outcome: 2 }).right!;
    draw = computeDraw(draw, { slot: 1, attempt: 1, outcome: 1 }, 'physical').right!;
    const display = render(draw, false, [{
        slot: 2,
        attempt: 1,
        table: 1,
        station: 1,
        physical: null,
        players: [3, 4],
        ready: [],
        allowed: [],
        view: { game: 'four-in-a-row', seat: null, ready: 0, interrupted: false, paused: false }
    }]);
    expect.soft(display).toContain('Player 2 won #6 · Player 1 won #1 · Physical board');
    draw = computeDraw(draw, { slot: 2, attempt: 1, outcome: 'draw' }, 'physical').right!;
    expect.soft(render(draw)).toContain('Draw #2 · Physical board');
    draw = computeDraw(draw, { slot: 3, attempt: 1, outcome: 3 }).right!;
    draw = computeDraw(draw, { slot: 4, attempt: 1, outcome: 2 }, 'physical').right!;
    expect(render(draw)).toContain('Player 2 won #4 · Physical board');
});

test('a new challenger faces the previous winner on TV', () => {
    const draw = createDraw([1, 2, 3], 'winner-stays').right!;
    const next = computeDraw(draw, { slot: 1, attempt: 1, outcome: 2 }).right!;
    expect(render(next)).toContain('Next · Player 2 vs Player 3');
    const finished = computeDraw(next, { slot: 2, attempt: 1, outcome: 3 }).right!;
    expect(render(finished)).toContain('Champion · Player 3');
    expect(render(finished)).not.toContain('Next ·');
});

test('a completed draw counts toward progress and the next mixed round announces its board', () => {
    const draw = createDraw([1, 2, 3], 'round-robin').right!;
    const next = computeDraw(draw, { slot: 1, attempt: 1, outcome: 'draw' }).right!;
    const display = render(next, true);
    expect(display).toContain('1 of 3 matches');
    expect(display).toContain('Draw #1');
    expect(display).toContain('Next · Player 3 vs Player 1 · Checkers');
});

const blackHoleDraw = { winner: 'draw', reason: 'A1 · Red 1 · Blue 1. Equal sums.' } as const;
const repetition = { winner: 'draw', reason: 'Position repeated three times.' } as const;
const fullBoard = { winner: 'draw', reason: 'Full board' } as const;
const tiedBoards = [
    {
        title: 'Black Hole',
        game: 'black-hole',
        match: {
            result: blackHoleDraw,
            id: '6/1/1',
            history: [],
            revision: 20,
            position: {
                board: [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8, -8, 9, -9, 10, -10],
                side: 1,
                last: 20,
                next: 10,
                result: blackHoleDraw
            }
        }
    },
    {
        title: 'Checkers',
        game: 'checkers',
        match: {
            result: repetition,
            id: '6/1/1',
            history: [],
            revision: 36,
            position: {
                board: { a1: 'redKing', h8: 'ivoryKing' },
                side: 0,
                quiet: 8,
                occurrences: { '0:a1:redKing,h8:ivoryKing': 3 },
                result: repetition
            }
        }
    },
    {
        title: 'Four in a Row',
        game: 'four-in-a-row',
        match: {
            result: fullBoard,
            id: '6/1/1',
            history: [],
            revision: 42,
            position: {
                columns: [
                    [1, 0, 0, 1, 1, 1],
                    [0, 1, 1, 0, 0, 1],
                    [0, 1, 0, 0, 1, 0],
                    [0, 1, 1, 1, 0, 1],
                    [1, 0, 0, 0, 1, 1],
                    [0, 0, 1, 0, 1, 1],
                    [0, 0, 1, 0, 1, 0]
                ],
                side: 0,
                result: fullBoard
            }
        }
    }
] as const;

test.each(tiedBoards)('Auto shows the tied $title board for twelve seconds across TV polls', async ({ title, ...board }) => {
    const draw = createDraw([1, 2], 'round-robin').right!;
    const completed = computeDraw(draw, { slot: 1, attempt: 1, outcome: 'draw' }).right!;
    const finish: AssignmentView = {
        table: 1,
        slot: 1,
        attempt: 1,
        players: [1, 2],
        physical: null,
        station: 1,
        allowed: [],
        ready: [0, 1],
        view: {
            ...board,
            ready: 2,
            seat: null,
            paused: false,
            interrupted: false
        }
    };
    const screen: TournamentScreen = {
        mode: 'auto',
        invitation: null,
        view: {
            title: 'Cup',
            format: 'round-robin',
            mixedGames: false,
            revision: 29,
            mode: 'auto',
            showingInvitation: false,
            stations: [1],
            entrants: [],
            preview: null,
            cup: { game: board.game, mixedGames: false, tableCount: 1, draw: completed, assignments: [], finishes: [finish] }
        }
    };
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const container = document.createElement('div');
    const root = createRoot(container);
    const selector = '[aria-label="' + title + ' board"]';
    try {
        await act(async () => root.render(<Television screen={screen} />));
        expect(container.querySelector(selector)).not.toBeNull();
        if (board.game === 'black-hole') {
            expect(container.textContent).toContain('Around A1');
        }
        expect(container.querySelector(selector + ' button:not([disabled])')).toBeNull();
        let elapsed = 0;
        for (const milliseconds of [6000, 5999, 1, 4000]) {
            elapsed += milliseconds;
            await act(async () => {
                vi.advanceTimersByTime(milliseconds);
                root.render(<Television screen={structuredClone(screen)} />);
            });
            expect(!!container.querySelector(selector)).toBe(elapsed < 12000);
        }
        expect(container.textContent).toContain('Joint champions · Player 1, Player 2');
        expect(container.textContent).toContain('Championship points');
        expect(container.querySelector(selector)).toBeNull();
        await act(async () => root.render(<Television screen={{ ...screen, mode: 1 }} />));
        expect(container.querySelector(selector)).not.toBeNull();
        await act(async () => root.render(<Television screen={screen} />));
        expect(container.textContent).toContain('Joint champions');
    }
    finally {
        await act(async () => root.unmount());
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
