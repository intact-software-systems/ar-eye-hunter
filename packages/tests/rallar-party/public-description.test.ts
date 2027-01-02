import { expect, it } from 'vitest';

import { publicDescription } from '../../../apps/rallar-party/public-description.ts';

it('publishes only Trivia identity, how many can play and scoring objective', () => {
    expect(publicDescription).toStrictEqual({
        id: 'trivia',
        name: 'Trivia',
        capacity: 6,
        minimumPlayers: 2,
        objective: expect.stringMatching(/one point.*correct answer/i)
    });
});
