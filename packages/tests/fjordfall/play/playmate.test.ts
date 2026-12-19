import { expect, it } from 'vitest';
import { decodeStoredBond, isBond } from '../../../../apps/fjordfall/src/world/decode-stored-bond.ts';
const peer = { world: 'bay', object: 'pot', travelling: false };
const game = { world: 'bay', peer: 'pot', toy: 'ball', kind: 'Pass' };
const visitor = { world: 'sky', object: 'kite', travelling: true, met: ['bay:pot'] };
it('remembers a toy and game for a specific pair and forgets when the peer goes away', () => {
    const choice = { ...visitor, game };
    expect(decodeStoredBond({ ...choice, friends: [peer] }).bond).toEqual(choice);
    expect(decodeStoredBond(choice).bond).toEqual({ world: 'sky', object: 'kite', travelling: true });
});
it('rejects a corrupted game but recovers other memories', () => {
    const bad = { ...visitor, game: { ...game, toy: {} } };
    expect(isBond(bad)).toBe(false);
    expect(decodeStoredBond({ ...bad, friends: [peer] }).bond).toEqual(visitor);
});

it('keeps a flying friend’s original fins without adding wings, including after resting', () => {
    const rocket = { world: 'sky', object: 'rocket', travelling: true, movement: 'Fly', withoutWings: true };
    expect(decodeStoredBond(rocket).bond).toEqual(rocket);
    expect(decodeStoredBond({ ...rocket, travelling: false }).bond?.withoutWings).toBe(true);
    const bad = { ...rocket, withoutWings: 'yes' };
    expect(isBond(bad)).toBe(false);
    expect(decodeStoredBond(bad).bond).toEqual({ world: 'sky', object: 'rocket', travelling: true, movement: 'Fly' });
});
