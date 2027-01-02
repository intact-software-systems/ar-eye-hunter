import { Chess } from '@weshell/xiangqi.js';
import { expect, it } from 'vitest';

import { chooseTurn } from '../../src/xiangqi/choose-turn.ts';
import {
    legalMoves,
    toPosition,
    xiangqi
} from '../../src/xiangqi/xiangqi.ts';

const red = xiangqi.initial();
const black = xiangqi.apply(red, 'b2e2').right!;

for (const [seat, position] of [['Red', red], ['Black', black]] as const) {
    it.each(['Easy', 'Medium', 'Hard'] as const)('chooses a legal opening for ' + seat + ' on %s', (level) => {
        expect(legalMoves(position)).toContain(chooseTurn(position, level, .7));
    });
}

it.each(['Medium', 'Hard'] as const)('chooses an immediate win on %s and stops after the win', (level) => {
    const attack = toPosition(new Chess('4k4/9/R4R3/9/9/9/9/9/9/3K5 w - - 0 1'));
    const action = chooseTurn(attack, level, .7)!;
    const end = xiangqi.apply(attack, action).right!;
    expect(end.result?.winner).toBe(0);
    expect(chooseTurn(end, level, .7)).toBeUndefined();
});
