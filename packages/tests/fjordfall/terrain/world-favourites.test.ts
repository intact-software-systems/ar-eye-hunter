import { expect, it } from 'vitest';

import {
    favouriteWorldIds,
    savedWorldLabel,
    savedWorldName
} from '../../../../apps/fjordfall/src/terrain/favourites/world-favourites.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('accepts only true world flags and ignores false, foreign and malformed entries', () => {
    expect(favouriteWorldIds([['world:a', true], ['world:b', false], ['world:c', 'true'], ['world:', true], ['a', true]])).toEqual(new Set(['a']));
});
it('keeps same-named destinations distinguishable even if one is filtered out', () => {
    const first = createWorld('a');
    const second = createWorld('b');
    const label = savedWorldLabel([first, second], second);
    expect(label).not.toBe(savedWorldLabel([first, second], first));
    expect(savedWorldLabel([second, first], second)).toBe(label);
    expect(savedWorldLabel([first, second], first, first.id)).toMatch(/^This world · Save [0-9]+ · Fjordfall$/);
    expect(savedWorldLabel([second], second)).toBe('Fjordfall · 0 objects');
});

it('keeps the same save tags when an earlier identity joins the namesakes', () => {
    const pair = [createWorld('b'), createWorld('c')];
    const trio = [createWorld('a'), ...pair];
    for (const world of pair) {
        expect(savedWorldName(trio, world)).toBe(savedWorldName(pair, world));
    }
});

it('distinguishes a literal name matching a generated save tag', () => {
    const pair = [createWorld('b'), createWorld('c')];
    const literal = { ...createWorld('d'), name: savedWorldName(pair, pair[0]) };
    const worlds = [...pair, literal];
    expect(new Set(worlds.map((world) => savedWorldName(worlds, world))).size).toBe(3);
});

it('keeps colliding numeric tags distinct even when recency reverses', () => {
    const pair = [createWorld('world-39'), createWorld('world-2334')];
    const reversed = [...pair].reverse();
    const original = [pair[0], createWorld('c')];
    const known = savedWorldName(original, pair[0]);
    const extended = [...original, pair[1]];
    expect(savedWorldName(extended, pair[1])).not.toBe(known);
    expect(savedWorldName(pair, pair[0])).not.toBe(savedWorldName(pair, pair[1]));
    for (const world of pair) {
        expect(savedWorldName(reversed, world)).toBe(savedWorldName(pair, world));
    }
});
