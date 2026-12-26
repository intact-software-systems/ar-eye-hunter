import { expect, test } from 'vitest';

import { computeDraw, createDraw } from '../../server/tournament/draw.ts';

test('a knockout requires four or eight distinct registered numbers', () => {
    for (const ids of [[1, 2], [1, 2, 3, 4, 5, 6], [1, 2, 2, 3], [1, 2, 3, 0], [4, 5, 6, 7.5]]) {
        expect(createDraw(ids).left).toEqual(expect.any(String));
    }
});

test('the preview preserves draw order, advances each semifinalist once and waits for both finalists', () => {
    const initial = createDraw([19, 3, 21, 8]).right!;
    expect(initial).toEqual({
        format: 'knockout',
        champion: null,
        matches: [
            { slot: 1, round: 'Semifinal', sources: null, players: [19, 3], attempt: 1, winner: null, drawn: false, evidence: null },
            { slot: 2, round: 'Semifinal', sources: null, players: [21, 8], attempt: 1, winner: null, drawn: false, evidence: null },
            { slot: 3, round: 'Final', sources: [1, 2], players: [null, null], attempt: 1, winner: null, drawn: false, evidence: null }
        ]
    });
    const first = { slot: 1, attempt: 1, outcome: 19 };
    const second = { slot: 2, attempt: 1, outcome: 8 };
    const final = { slot: 3, attempt: 1, outcome: 8 };
    const partial = computeDraw(initial, second).right!;
    expect(initial.matches[1].winner).toBeNull();
    expect(initial.matches[2].players).toEqual([null, null]);
    expect(partial.matches[2].players).toEqual([null, 8]);
    expect(computeDraw(partial, final).left).toEqual(expect.any(String));
    expect(computeDraw(partial, { ...first, slot: 4 }).left).toEqual(expect.any(String));
    expect(computeDraw(partial, { ...first, outcome: 8 }).left).toEqual(expect.any(String));
    expect(computeDraw(partial, { ...second, outcome: 21 }).left).toEqual(expect.any(String));

    const ready = computeDraw(partial, first).right!;
    const reversed = computeDraw(computeDraw(initial, first).right!, second).right!;
    expect(ready).toEqual(reversed);
    expect(ready.matches[2].players).toEqual([19, 8]);
    expect(ready.champion).toBeNull();
    const finished = computeDraw(ready, final).right!;
    expect(finished.champion).toBe(8);
    expect(computeDraw(finished, second).right).toEqual(finished);
    expect(computeDraw(finished, final).right).toEqual(finished);
    expect(computeDraw(finished, { ...final, outcome: 'replay' }).left).toEqual(expect.any(String));
});

test('a draw swaps starters while an interruption keeps them, and old attempts cannot advance', () => {
    const initial = createDraw([5, 6, 7, 8]).right!;
    const drawn = computeDraw(initial, { slot: 1, attempt: 1, outcome: 'draw' }).right!;
    expect(drawn.matches[0]).toMatchObject({ players: [6, 5], attempt: 2, winner: null });
    const replay = computeDraw(drawn, { slot: 1, attempt: 2, outcome: 'replay' }).right!;
    expect(replay.matches[0]).toMatchObject({ players: [6, 5], attempt: 3, winner: null });
    expect(replay.matches[2].players).toEqual([null, null]);
    expect(computeDraw(replay, { slot: 1, attempt: 2, outcome: 5 }).left).toEqual(expect.any(String));
    const first = computeDraw(replay, { slot: 1, attempt: 3, outcome: 6 }).right!;
    expect(first.matches[2].players).toEqual([6, null]);
});

test('eight entrants play seven matches with stable paths through swapped semifinal starts', () => {
    let draw = createDraw([11, 20, 3, 4, 5, 6, 7, 8]).right!;
    expect(draw.matches.map((match) => match.round)).toEqual([
        'Quarterfinal',
        'Quarterfinal',
        'Quarterfinal',
        'Quarterfinal',
        'Semifinal',
        'Semifinal',
        'Final'
    ]);
    expect(draw.matches.map((match) => match.sources)).toEqual([null, null, null, null, [1, 2], [3, 4], [5, 6]]);
    for (const [slot, outcome] of [[3, 6], [2, 3], [1, 20], [4, 7]]) {
        draw = computeDraw(draw, { slot, attempt: 1, outcome }).right!;
    }
    expect(draw.matches[4].players).toEqual([20, 3]);
    expect(draw.matches[5].players).toEqual([6, 7]);
    draw = computeDraw(draw, { slot: 5, attempt: 1, outcome: 'draw' }).right!;
    draw = computeDraw(draw, { slot: 6, attempt: 1, outcome: 7 }).right!;
    expect(draw.matches[4].players).toEqual([3, 20]);
    expect(draw.matches[4].sources).toEqual([2, 1]);
    draw = computeDraw(draw, { slot: 5, attempt: 2, outcome: 3 }).right!;
    expect(draw.matches[6].players).toEqual([3, 7]);
    const finished = computeDraw(draw, { slot: 7, attempt: 1, outcome: 3 }).right!;
    expect(finished.matches.map((match) => match.winner)).toEqual([20, 3, 6, 7, 3, 7, 3]);
    expect(finished.champion).toBe(3);
});
