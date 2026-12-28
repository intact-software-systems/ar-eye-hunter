import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { hasShellBank } from '../../../../apps/fjordfall/src/terrain/shell-bank.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const island = starterTerrain('Archipelago');

it('reserves the cove for the familiar archipelago and accepts unrelated changes', () => {
    expect(hasShellBank(island)).toBe(true);
    expect(hasShellBank({ ...island, edits: { ...island.edits, '28,0,42': 'Wood' } })).toBe(true);
    expect(hasShellBank()).toBe(false);
    expect(hasShellBank(starterTerrain('Fjordfall'))).toBe(false);
    expect(hasShellBank({ ...island, seed: 123 })).toBe(false);
    expect(hasShellBank({ ...island, size: 512 })).toBe(false);
    const generation = { islands: 0, mountains: 0, vegetation: 0, water: 0, climate: 'Mild' as const };
    expect(hasShellBank({ ...island, generation })).toBe(false);
});

it.each(['-5,0,17', '-5,0,18', '0,0,17', '-4,0,18', '0,0,19', '0,-1,19', '8,1,22', '16,0,29'])(
    'respects a player structure at %s on the bank or over the entire approach',
    (cell) => {
        expect(hasShellBank({ ...island, edits: { ...island.edits, [cell]: 'Rock' } })).toBe(false);
    }
);

it('requires dry ground for the landmark', () => {
    expect(hasShellBank({ ...island, edits: { ...island.edits, '0,-1,17': 'Water' } })).toBe(false);
});

it('keeps static player creations clear, including rotated edges, without suppressing a passing vehicle', () => {
    const world = createWorld('personal');
    const grid = world.sketch.grid.map((_, i) => Number(i < 40));
    const paper = { ...world, sketch: { ...world.sketch, grid, depth: 1 } };
    const item = createObject(paper, 'dock', { x: -2.5, z: 17.5 });
    expect(hasShellBank(island, [{ item }])).toBe(false);
    expect(hasShellBank(island, [{ item: { ...item, x: 11, z: 25 } }])).toBe(false);
    const nearby = { ...item, z: 16 };
    expect(hasShellBank(island, [{ item: nearby }])).toBe(true);
    expect(hasShellBank(island, [{ item: { ...nearby, turns: 1 } }])).toBe(false);
    expect(hasShellBank(island, [{ item: setAbility(item, 'Drive', true) }])).toBe(true);
});
