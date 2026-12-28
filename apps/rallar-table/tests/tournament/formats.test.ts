import { expect, test } from 'vitest';

import { computeDraw, createDraw } from '../../server/tournament/draw.ts';
import { isComplete, standings } from '../../src/tournament/draw.ts';

test('every round robin pairs everyone once, spreads starts and schedules no one twice per round', () => {
    for (let size = 2; size <= 8; size++) {
        const ids = [13, 7, 5, 14, 1, 3, 28, 17].slice(0, size);
        const draw = createDraw(ids, 'round-robin').right!;
        expect(draw.matches.length).toBe(size * (size - 1) / 2);
        const rounds = new Set(draw.matches.map((match) => match.round));
        expect(rounds.size).toBe(size % 2 ? size : size - 1);
        for (const round of rounds) {
            const players = draw.matches.filter((match) => match.round === round).flatMap((match) => match.players);
            expect(new Set(players).size).toEqual(players.length);
        }
        for (const id of ids) {
            const games = draw.matches.filter((match) => match.players.includes(id));
            const opponents = games.flatMap((game) => game.players).filter((player) => player !== id);
            expect(opponents.sort()).toEqual(ids.filter((player) => player !== id).sort());
            const starts = games.filter((game) => game.players[0] === id).length;
            expect(Math.abs(starts - (games.length - starts))).toBeLessThanOrEqual(1);
        }
    }
});

test('league draws are final, tied leaders share first place and independent results commute', () => {
    const initial = createDraw([3, 2, 1], 'round-robin').right!;
    const results = initial.matches.map(({ slot, attempt, players }) => ({
        slot,
        attempt,
        outcome: players.includes(1) ? players[0] === 1 ? players[1]! : players[0]! : 'draw' as const
    }));
    const tied = results.reduce((draw, result) => computeDraw(draw, result).right!, initial);
    const reverse = results.toReversed().reduce((draw, result) => computeDraw(draw, result).right!, initial);
    expect(reverse.matches).toEqual(tied.matches);
    expect(reverse.champion).toEqual(tied.champion);
    expect(tied.matches.every(isComplete)).toBe(true);
    expect(tied.champion).toBeNull();
    expect(standings(tied)).toEqual([
        { id: 2, played: 2, wins: 1, draws: 1, points: 4, rank: 1 },
        { id: 3, played: 2, wins: 1, draws: 1, points: 4, rank: 1 },
        { id: 1, played: 2, wins: 0, draws: 0, points: 0, rank: 3 }
    ]);
    const drawn = results.find((result) => result.outcome === 'draw')!;
    expect(computeDraw(tied, drawn).right).toEqual(tied);
    expect(computeDraw(tied, { ...drawn, outcome: 2 }).left).toEqual(expect.any(String));
    const won = results.reduce((draw, result) =>
        computeDraw(draw, {
            ...result,
            outcome: result.outcome === 'draw' ? 2 : result.outcome
        }).right!, initial);
    expect(won.champion).toBe(2);
});

test('winner stays lets each challenger play once and only the last winner takes the crown', () => {
    let draw = createDraw([12, 7, 8, 9, 3], 'winner-stays').right!;
    expect(draw.matches.map((entry) => entry.players)).toEqual([[12, 7], [null, 8], [null, 9], [null, 3]]);
    expect(computeDraw(draw, { slot: 2, attempt: 1, outcome: 8 }).left).toEqual(expect.any(String));
    draw = computeDraw(draw, { slot: 1, attempt: 1, outcome: 7 }).right!;
    expect(draw.matches[1].players).toEqual([7, 8]);
    draw = computeDraw(draw, { slot: 2, attempt: 1, outcome: 'draw' }).right!;
    expect(draw.matches[1]).toMatchObject({ attempt: 2, players: [8, 7], drawn: false });
    draw = computeDraw(draw, { slot: 2, attempt: 2, outcome: 8 }).right!;
    draw = computeDraw(draw, { slot: 3, attempt: 1, outcome: 8 }).right!;
    expect(draw.champion).toBeNull();
    expect(draw.matches[3].players).toEqual([8, 3]);
    expect(computeDraw(draw, { slot: 4, attempt: 1, outcome: 3 }).right?.champion).toBe(3);
});

test('both alternative formats require two to eight entrants', () => {
    for (const format of ['round-robin', 'winner-stays'] as const) {
        expect(createDraw([1], format).left).toEqual(expect.any(String));
        expect(createDraw([1, 2, 3, 4, 5, 6, 7, 8, 9], format).left).toEqual(expect.any(String));
        expect(createDraw([1, 2], format).right?.matches).toHaveLength(1);
    }
});
