import * as Shogi from 'tsshogi';
import { expect, it } from 'vitest';

import { chooseTurn } from '../../src/shogi/choose-turn.ts';
import { legalMoves, shogi, toPosition } from '../../src/shogi/shogi.ts';

it('returns a legal opening as either side for each level', () => {
    const sente = shogi.initial();
    const gote = shogi.apply(sente, '7g7f').right!;
    for (const position of [sente, gote]) {
        for (const level of ['Easy', 'Medium', 'Hard'] as const) {
            expect(legalMoves(position)).toContain(chooseTurn(position, level, .5));
        }
    }
});

it('finds a mating gold drop over a forbidden pawn drop and stops after mate', () => {
    const attack = toPosition(Shogi.Position.newBySFEN('3lkl3/3p1p3/4G4/9/9/9/9/9/K8 b GP 1')!);
    for (const level of ['Medium', 'Hard'] as const) {
        expect(chooseTurn(attack, level, .2)).toBe('G*5b');
    }
    expect(chooseTurn(shogi.apply(attack, 'G*5b').right!, 'Hard', .2)).toBeUndefined();
});
