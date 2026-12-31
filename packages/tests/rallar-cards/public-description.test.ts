import { expect, it } from 'vitest';

import { publicDescription } from '../../../apps/rallar-cards/public-description.ts';

it('publishes only Hearts identity, player capacity and the penalty objective', () => {
    expect(publicDescription).toStrictEqual({
        id: 'hearts',
        name: 'Hearts',
        capacity: 4,
        objective: expect.stringMatching(/hearts.*queen of spades.*100.*lowest score/i)
    });
});
