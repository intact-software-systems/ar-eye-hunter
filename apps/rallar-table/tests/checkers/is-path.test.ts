import { expect, it } from 'vitest';

import { isPath } from '../../src/checkers/is-path.ts';

it('admits only paths on dark squares', () => {
    expect(isPath(['c3', 'e5', 'g7'])).toBe(true);
    expect(isPath(['c3', 'c4'])).toBe(false);
    expect(isPath(['c3'])).toBe(false);
});
