import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { materials, physicsFor } from '../../../../apps/fjordfall/src/play/material-physics.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
const world = createWorld('fjord');
const fish = { ...createObject(world, 'trout', { x: 0, z: 7 }), sketch: createTrout() };
it('derives material properties and validates explicit settings', () => {
    expect(physicsFor({ ...fish, material: 'Ice' }).grip).toBeLessThan(physicsFor({ ...fish, material: 'Stone' }).grip);
    expect(materials.Rubber.restitution).toBeGreaterThan(materials.Metal.restitution);
    expect(physicsFor({ ...fish, material: 'Metal', physics: materials.Wood })).toEqual(materials.Wood);
    expect(validateWorld({ ...world, objects: [{ ...fish, physics: { ...materials.Metal, weight: -1 } }] })).not.toEqual([]);
});
it('rejects a camera on empty air', () => {
    const camera = { block: 0, yaw: 0, pitch: 0 };
    expect(validateWorld({ ...world, objects: [{ ...fish, camera }] })).toContain('Choose a solid block for the camera.');
    expect(validateWorld({ ...world, objects: [{ ...fish, camera: { ...camera, block: fish.sketch.grid.findIndex(Boolean) } }] })).toEqual([]);
});
