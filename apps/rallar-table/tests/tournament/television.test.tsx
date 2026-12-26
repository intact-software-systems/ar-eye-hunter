import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

import { computeDraw, createDraw } from '../../server/tournament/draw.ts';
import type { Draw } from '../../src/tournament/draw.ts';
import { Television } from '../../src/tournament/television.tsx';

function render(draw: Draw, mixedGames = false) {
    const cup = { game: 'four-in-a-row', mixedGames, draw, tableCount: 2, assignments: [] } as const;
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
    return renderToStaticMarkup(<Television screen={{ view, mode: 'auto', invitation: null }} />);
}

test('the TV distinguishes a completed drawn round robin from a pending winner', () => {
    const draw = createDraw([1, 2], 'round-robin').right!;
    expect(render(draw)).toContain('Next · Player 1 vs Player 2');
    const finished = computeDraw(draw, { slot: 1, attempt: 1, outcome: 'draw' }).right!;
    expect(render(finished)).toContain('Joint champions · Player 1, Player 2');
    expect(render(finished)).not.toContain('Next ·');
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
