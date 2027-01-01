import { assert, vi } from 'vitest';

import * as diceSource from '../../../src/roll-die.ts';

export function mockDice(dice: readonly number[]) {
    const faces = dice.values();
    return vi.spyOn(diceSource, 'rollDie').mockImplementation(() => {
        const face = faces.next().value;
        assert(face !== undefined, 'Unexpected die roll');
        return face;
    });
}
