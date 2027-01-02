import {
    describe,
    expect,
    it
} from 'vitest';

import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import type { Difficulty } from '../src/computer-match.tsx';
import { chooseTurn } from '../src/go/choose-turn.ts';
import {
    go,
    goDefinitions,
    type Action
} from '../src/go/go.ts';
import { resolveGrid } from '../src/go/stones.ts';
import { compareSeats } from './compare-seats.ts';

describe.each(goDefinitions)('$name computer', (game) => {
    const rules = game.rules(2);
    const { size } = resolveGrid(rules.initial().board);

    function play(actions: readonly Action[]) {
        let position = rules.initial();
        for (const action of actions) {
            const move = rules.apply(position, action);
            expect(move.left).toBeUndefined();
            position = move.right!;
        }
        return position;
    }

    it.each([0, 1])('Beginner chooses two liberties and Expert pressures the exposed edge as seat %i', (seat) => {
        const position = play(seat === 0 ? [size * size - 1, 3] : [3]);
        const twoLiberties = [0, 2, 4, size - 1, size * (size - 1), size * size - 1];
        const attacks = [2, 4, size + 3];
        const beginner = chooseTurn(position, 'Beginner', 0.5);
        const expert = chooseTurn(position, 'Expert', 0.5);
        expect(twoLiberties).toContain(beginner);
        expect(twoLiberties).not.toContain(chooseTurn(position, 'Easy', 0.5));
        expect(attacks).toContain(expert);
        expect(attacks).not.toContain(chooseTurn(position, 'Hard', 0.5));
        expect(rules.apply(position, beginner!).right?.side).toBe(1 - seat);
        expect(rules.apply(position, expert!).right?.side).toBe(1 - seat);
    });

    it.each(['Beginner', 'Expert'] as const)('%s plays after an opening pass and reviews a settled board', (level) => {
        const opening = play(['pass']);
        const reply = chooseTurn(opening, level, 0.5);
        expect(reply).toBeTypeOf('number');
        expect(rules.apply(opening, reply!).right?.passes).toBe(0);

        const middle = Math.floor(size / 2);
        const walls = Array.from({ length: size }, (_, row) => [row * size + middle, row * size + middle + 1]).flat();
        const settled = play([...walls, 'pass']);
        expect(chooseTurn(settled, level, 0)).toBe('pass');
        const review = play([...walls, 'pass', 'pass']);
        const disputed = rules.apply(review, middle + 1).right!;
        expect(chooseTurn(disputed, level, 0)).toBe('resume');
        expect(chooseTurn(review, level, 0)).toBe('agree');
        const pending = rules.apply(review, 'agree').right!;
        expect(chooseTurn(pending, level, 0)).toBe('agree');
        const scored = rules.apply(pending, 'agree').right!;
        expect(scored.result?.winner).toBe(0);
        expect(chooseTurn(scored, level, 0)).toBeUndefined();
    });
});

it.each([['Easy', 'Beginner'], ['Expert', 'Hard']] as const)(
    '9×9 Go %s beats %s more often in paired games',
    (stronger, weaker) => {
        compareSeats(stronger, weaker, { pairs: 3, play: playSmallBoard });
    }
);

function playSmallBoard(seed: number, levels: readonly [Difficulty, Difficulty]) {
    const rules = go.rules(2);
    const random = createSeededRandom(seed);
    let position = rules.initial();
    for (let turn = 0; turn < 250 && !position.result; turn++) {
        const action = chooseTurn(position, levels[position.side], random());
        if (!go.isAction(action)) {
            throw new Error('Missing Go move for seed ' + seed);
        }
        const move = rules.apply(position, action);
        if (!move.right) {
            throw new Error(move.left);
        }
        position = move.right;
    }
    if (!position.result) {
        throw new Error('Unfinished Go game for seed ' + seed);
    }
    return position.result.winner;
}
