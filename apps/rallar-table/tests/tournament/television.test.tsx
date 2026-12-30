import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

import { computeDraw, createDraw } from '../../server/tournament/draw.ts';
import type { AssignmentView } from '../../src/tournament/cup.ts';
import type { Draw } from '../../src/tournament/draw.ts';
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
