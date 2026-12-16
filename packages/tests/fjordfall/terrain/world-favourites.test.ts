import { expect, it } from 'vitest';
import { favouriteWorldIds, savedWorldLabel } from '../../../../apps/fjordfall/src/terrain/favourites/world-favourites.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('accepts only true world flags and ignores false, foreign and malformed entries', () => {
    expect(favouriteWorldIds([['world:a', true], ['world:b', false], ['world:c', 'true'], ['world:', true], ['a', true]])).toEqual(new Set(['a']));
});
it('keeps same-named destinations distinguishable even if one is filtered out', () => {
    const first = createWorld('a'), second = createWorld('b');
    expect(savedWorldLabel([first, second], second)).toBe('Fjordfall · 0 objects · 2');
    expect(savedWorldLabel([first, second], first, first.id)).toBe('This world · Fjordfall');
    expect(savedWorldLabel([second], second)).toBe('Fjordfall · 0 objects');
});
