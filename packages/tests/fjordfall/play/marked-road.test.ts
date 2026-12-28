import { expect, it } from 'vitest';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain, type TerrainMaterial } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

function trip(gap: boolean) {
    const edits: Record<string, TerrainMaterial> = {};
    for (let i = -4; i <= 5; i++) {
        edits[[i, -1, 4].join(',')] = 'Road';
        edits[[i, -1, -4].join(',')] = 'Road';
    }
    for (let z = -4; z <= 4; z++) {
        edits[[5, -1, z].join(',')] = 'Road';
    }
    if (gap) {
        edits['5,-1,1'] = 'Water';
    }
    const world = { ...createWorld('post'), sketch: extrude(['GGG'], 3), terrain: { ...createTerrain('Blank world', 256, 715), edits } };
    const courier = createObject(world, 'walker', { x: -3.5, z: 4.5 });
    const friend = createObject(world, 'friend', { x: -3.5, z: -4.5 });
    const play = new SoloPlay({ ...world, objects: [courier, friend] });
    play.setCompanion({ home: courier, travelling: false, here: true });
    play.setRoutines(new Map([['walker', { x: -3.5, z: -3.5, post: 'friend' }]]));
    let far = -Infinity;
    for (let i = 0; i < 1100; i++) {
        const pose = play.advance(1 / 60, idleInput).poses.find((item) => item.id === 'walker')!;
        far = Math.max(far, pose.x);
        if (pose.parcel === 'Delivered') {
            return { far, delivered: true };
        }
    }
    return { far, delivered: false };
}
it('takes a marked road through two corners instead of cutting across the grass', () => {
    const result = trip(false);
    expect(result.far).toBeGreaterThan(5);
    expect(result.delivered).toBe(true);
});
it('keeps the parcel at home when a marked link breaks', () => {
    expect(trip(true).delivered).toBe(false);
});
