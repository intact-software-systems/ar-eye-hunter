import { Chess } from '@weshell/xiangqi.js';
import { expect, it } from 'vitest';

import { chooseTurn } from '../../src/xiangqi/choose-turn.ts';
import {
    legalMoves,
    toPosition,
    xiangqi
} from '../../src/xiangqi/xiangqi.ts';

it('returns a legal opening for both seats across the three levels', () => {
    const red = xiangqi.initial();
    const black = xiangqi.apply(red, 'b2e2').right!;
    for (const position of [red, black]) {
        for (const level of ['Easy', 'Medium', 'Hard'] as const) {
            expect(legalMoves(position)).toContain(chooseTurn(position, level, .7));
        }
    }
});

it('chooses an immediate win and stops after the win', () => {
    const attack = toPosition(new Chess('4k4/9/R4R3/9/9/9/9/9/9/3K5 w - - 0 1'));
    for (const level of ['Medium', 'Hard'] as const) {
        const action = chooseTurn(attack, level, .7)!;
        const end = xiangqi.apply(attack, action).right!;
        expect(end.result?.winner).toBe(0);
        expect(chooseTurn(end, level, .7)).toBeUndefined();
    }
});
