import { expect, it } from 'vitest';
import { achieved, adventureWorld } from '../../../../apps/fjordfall/src/drawing/guide/adventures.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';

it('places the island exercise in open water beside the dock', () => {
    const terrain = starterTerrain('Archipelago');
    for (const x of [15, 16, 17]) {
        for (const z of [33, 34, 35]) {
            expect(terrainCell(terrain, { x, y: -1, z }), x + ',' + z).toBe('Water');
        }
    }
});

it('starts unique practice worlds without replacing a project or gifting completion', () => {
    for (const name of ['Island', 'Fish', 'Racing', 'Escape room'] as const) {
        const original = adventureWorld(name, 'a', []);
        const next = adventureWorld(name, 'b', [original]);
        expect(next.id).toBe('b');
        expect(next.name).toBe(name + ' 2');
        expect(achieved(name, next)).toBe(false);
    }
});
it('requires a key that opens the exit, with the clue first', () => {
    const world = adventureWorld('Escape room', 'id', []);
    const [key, exit] = world.game!.objectives;
    const clue = { ...key, dialogue: 'Go!' };
    const game = { ...world.game!, quest: true, objectives: [clue, exit] };
    expect(achieved('Escape room', { ...world, game })).toBe(true);
    for (const objectives of [[exit, clue], [clue, { ...exit, item: 'Other' }], [{ ...clue, dialogue: '  ' }, exit]]) {
        expect(achieved('Escape room', { ...world, game: { ...game, objectives } })).toBe(false);
    }
});
