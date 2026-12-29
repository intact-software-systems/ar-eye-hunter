import { expect, it } from 'vitest';

import { publicDescription } from '../../../apps/rallar-party/public-description.ts';

it('publishes only Trivia identity, player capacity and scoring objective', () => {
    expect(publicDescription).toStrictEqual({
        id: 'trivia',
        name: 'Trivia',
        capacity: 6,
        objective: expect.stringMatching(/one point.*correct answer/i)
    });
});
