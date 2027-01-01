import { expect, it } from 'vitest';

import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { createBackgammon, opening } from '../src/backgammon/backgammon.ts';
import * as Backgammon from '../src/backgammon/choose-turn.ts';
import type { Position } from '../src/backgammon/legal-turns.ts';
import { createChineseCheckers } from '../src/chinese-checkers/chinese-checkers.ts';
import * as ChineseCheckers from '../src/chinese-checkers/choose-turn.ts';
import { holes } from '../src/chinese-checkers/star.ts';
import type { Difficulty } from '../src/computer-match.tsx';
import * as Ludo from '../src/ludo/choose-turn.ts';
import { createLudo } from '../src/ludo/ludo.ts';
import type { TableRules, TurnState } from '../src/table-match.ts';
import { compareSeats } from './compare-seats.ts';

interface Race<P extends TurnState<number>, A> {
    readonly rules: TableRules<P, A>;
    readonly chooseTurn: (position: P, level: Difficulty, random: number) => A | undefined;
}

const matchups = [['Easy', 'Beginner'], ['Expert', 'Hard']] as const;

it.each([0, 1] as const)('Ludo seat %i can advance without moving into capture range', (side) => {
    const own = [36, 16, 4, -1];
    const rival = [11, -1, -1, -1];
    const position = { side, die: 2, pawns: side === 0 ? [own, rival] : [rival, own] };
    const rules = createLudo([0, 1] as const, () => 1);
    const draw = createSeededRandom(7)();
    const beginner = Ludo.chooseTurn(position, 'Beginner', draw)!;
    const expert = Ludo.chooseTurn(position, 'Expert', draw)!;
    expect(beginner).not.toBe(Ludo.chooseTurn(position, 'Easy', draw));
    expect(expert).not.toBe(Ludo.chooseTurn(position, 'Hard', draw));
    expect(rules.apply(position, beginner).right?.pawns[side]).toEqual([36, 16, 6, -1]);
    expect(rules.apply(position, expert).right?.pawns[side]).toEqual([36, 18, 4, -1]);
});

it.each([0, 1] as const)('Chinese Checkers seat %i steps or jumps toward the centre line', (side) => {
    const rules = createChineseCheckers([0, 1] as const);
    const position = { ...rules.initial(), side };
    const draw = createSeededRandom(side === 0 ? 1 : 9)();
    const beginner = ChineseCheckers.chooseTurn(position, 'Beginner', draw)!;
    const expert = ChineseCheckers.chooseTurn(position, 'Expert', draw)!;
    expect(beginner).not.toEqual(ChineseCheckers.chooseTurn(position, 'Easy', draw));
    expect(expert).not.toEqual(ChineseCheckers.chooseTurn(position, 'Hard', draw));
    expect(Math.abs(holes[beginner.from].r - holes[beginner.to].r)).toBe(1);
    expect(Math.abs(holes[expert.from].r - holes[expert.to].r)).toBe(2);
    expect(2 * holes[expert.to].q + holes[expert.to].r).toBe(0);
    expect(rules.apply(position, beginner).right).toBeDefined();
    expect(rules.apply(position, expert).right).toBeDefined();
});

it.each([0, 1] as const)('Backgammon seat %i can keep blots out of direct reach on a 2–1 opening', (side) => {
    const rules = createBackgammon(createRoll(1));
    const position = opening(side === 0 ? [2, 1] : [1, 2]);
    const draw = createSeededRandom(1)();
    const boards = (['Beginner', 'Easy', 'Hard', 'Expert'] as const).map((level) => {
        const turn = Backgammon.chooseTurn(position, level, draw)!;
        return rules.apply(position, turn).right!.points;
    });
    const [beginner, easy, hard, expert] = boards;
    expect(beginner).not.toEqual(easy);
    expect(expert).not.toEqual(hard);
    const blot = side === 0 ? 1 : -1;
    expect(beginner.filter((stack) => stack === blot).length).toBeGreaterThan(1);
    expect(expert.filter((stack) => stack === blot)).toHaveLength(1);
    expect(side === 0 ? expert.slice(0, 7) : expert.slice(-7)).not.toContain(blot);
});

it.each([0, 1] as const)('Backgammon Expert seat %i bears off both checkers when a lone checker is safe', (side) => {
    const points = [0, 2, 0, 3, 0, 4, ...Array<number>(17).fill(0), -15];
    const position: Position = {
        points: side === 0 ? points : points.toReversed().map((stack) => -stack),
        side,
        bar: [0, 0],
        off: side === 0 ? [6, 0] : [0, 6],
        dice: [4, 2]
    };
    const rules = createBackgammon(createRoll(1));
    const turn = Backgammon.chooseTurn(position, 'Expert', 0)!;
    expect(rules.apply(position, turn).right?.off[side]).toBe(8);
});

it.each(matchups)('Ludo %s beats %s more often with paired rolls', (stronger, weaker) => {
    compareSeats(stronger, weaker, {
        pairs: 64,
        play(seed, levels) {
            const rules = createLudo([0, 1] as const, createRoll(seed));
            return playRace({ rules, chooseTurn: Ludo.chooseTurn }, seed, levels);
        }
    });
});

it.each(matchups)('Chinese Checkers %s beats %s more often across both camps', (stronger, weaker) => {
    compareSeats(stronger, weaker, {
        pairs: 12,
        play(seed, levels) {
            const rules = createChineseCheckers([0, 1] as const);
            return playRace({ rules, chooseTurn: ChineseCheckers.chooseTurn }, seed, levels);
        }
    });
});

it.each(matchups)('Backgammon %s beats %s more often with paired rolls', (stronger, weaker) => {
    compareSeats(stronger, weaker, {
        pairs: stronger === 'Expert' ? 24 : 8,
        play(seed, levels) {
            const rules = createBackgammon(createRoll(seed));
            return playRace({ rules, chooseTurn: Backgammon.chooseTurn }, seed, levels);
        }
    });
});

it.each(['Beginner', 'Expert'] as const)('finishes larger %s races at every supported size', (level) => {
    for (const seats of [[0, 1, 2], [0, 1, 2, 3], [0, 1, 2, 3, 4, 5]]) {
        const levels = seats.map(() => level);
        if (seats.length <= 4) {
            const rules = createLudo(seats, createRoll(1));
            playRace({ rules, chooseTurn: Ludo.chooseTurn }, 1, levels);
        }
        const rules = createChineseCheckers(seats);
        playRace({ rules, chooseTurn: ChineseCheckers.chooseTurn }, 1, levels);
    }
});

function createRoll(seed: number) {
    const dice = createSeededRandom(seed + 100);
    return () => 1 + Math.floor(dice() * 6);
}

function playRace<P extends TurnState<number>, A>(
    { rules, chooseTurn }: Race<P, A>,
    seed: number,
    levels: readonly Difficulty[]
): P['side'] {
    const random = createSeededRandom(seed);
    let position = rules.initial();
    const played = new Set<number>();
    for (let turn = 0; !position.result && turn < 1000; turn++) {
        played.add(position.side);
        const level = levels[position.side];
        const action = chooseTurn(position, level, random());
        const next = action === undefined ? undefined : rules.apply(position, action).right;
        if (!next) {
            throw new Error(rules.id + ' illegal ' + level + ' turn ' + turn + ' seed ' + seed);
        }
        position = next;
    }
    expect(played.size).toBe(levels.length);
    if (!position.result || position.result.winner === 'draw') {
        throw new Error(rules.id + ' no winner for seed ' + seed);
    }
    for (const level of new Set(levels)) {
        expect(chooseTurn(position, level, random())).toBeUndefined();
    }
    return position.result.winner;
}
