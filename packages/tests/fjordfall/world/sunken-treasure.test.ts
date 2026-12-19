import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createPlayObjects } from '../../../../apps/fjordfall/src/play/session/create-play-objects.ts';
import { createTerrain, type TerrainMaterial } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { findSpot } from '../../../../apps/fjordfall/src/world/release/find-spot.ts';
import { readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const edits: Record<string, TerrainMaterial> = {};
for (let x = -4; x < 4; x++) {
    for (let z = -2; z < 2; z++) {
        for (let y = -4; y < 0; y++) {
            edits[[x, y, z].join(',')] = 'Water';
        }
    }
}
const bay = { ...createWorld('lake'), terrain: { ...createTerrain('Blank world', 256, 7), edits } };
const treasure = { ...createObject(bay, 'treasure', { x: 0, z: 0 }), sketch: createTrout(), height: -3 };
const submerged = { ...bay, objects: [treasure] };

it('preserves the base of stationary underwater artwork on import and in play', async () => {
    const imported = await readWorldFile(new File([JSON.stringify(submerged)], 'bay.json'));
    expect(imported.right).toEqual(submerged);
    expect(createPlayObjects(submerged)[0].baseElevation).toBe(-3);
    expect(validateWorld({ ...bay, objects: [{ ...treasure, height: 0 }] })).toEqual([]);
});

it('requires water under the entire footprint and rejects collisions even below water', () => {
    expect(validateWorld({ ...submerged, terrain: { ...bay.terrain, edits: {} } }).join()).toMatch(/water/i);
    expect(validateWorld({ ...submerged, objects: [{ ...treasure, cargo: 'Lift' }] }).join()).toMatch(/surface/i);
    for (const patch of [{ height: -4.1 }, { x: 3 }, { turns: 1 }]) {
        expect(validateWorld({ ...bay, objects: [{ ...treasure, ...patch }] }).join()).toMatch(/water/i);
    }
    expect(validateWorld({ ...submerged, objects: [treasure, { ...treasure, id: 'copy', height: -2.9 }] })).toContain('Objects cannot overlap.');
});

it('finds the nearest clear water at the requested depth without resurfacing the treasure', () => {
    const pending = { ...treasure, x: 4 };
    const moved = findSpot(bay, { pending }, 'Water');
    expect(moved).toMatchObject({ height: -3 });
    expect(typeof moved !== 'string' && validateWorld({ ...bay, objects: [moved] })).toEqual([]);
    const impossible = findSpot(bay, { pending: { ...treasure, height: -6 } }, 'Water');
    expect(impossible).toMatch(/deeper water/i);
});
