import { expect, it } from 'vitest';

import { createPosition } from '../../src/checkers/checkers.ts';
import { isPath, isPosition } from '../../src/checkers/is-position.ts';

it('admits only paths on dark squares and bounded, recognizable game state', () => {
    const position = createPosition();
    expect(isPosition(JSON.parse(JSON.stringify(position)))).toBe(true);
    expect(isPath(['c3', 'e5', 'g7'])).toBe(true);
    expect(isPath(['c3', 'c4'])).toBe(false);
    expect(isPath(['c3'])).toBe(false);
    expect(isPosition({ ...position, board: { a1: 'queen' } })).toBe(false);
    expect(isPosition({ ...position, occurrences: { invalid: 4 } })).toBe(false);
    expect(isPosition({ ...position, quiet: -1 })).toBe(false);
    expect(isPosition({ ...position, result: { winner: 7, reason: 'invalid' } })).toBe(false);
});
