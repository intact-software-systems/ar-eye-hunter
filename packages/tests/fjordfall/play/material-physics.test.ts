import { expect, it } from 'vitest';
import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { BLOCK_SIZE } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation.ts';
import { materials, physicsFor } from '../../../../apps/fjordfall/src/play/material-physics.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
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

it('requires lift before a flight-only object can travel and stops on touchdown', () => {
    const plane = setAbility(fish, 'Fly', true);
    const play = new SoloPlay({ ...world, objects: [plane] }, plane.id);
    const forward = { ...idleInput, move: 1 };
    expect(play.advance(0.1, forward).speed).toBe(0);
    expect(play.advance(0.1, { ...forward, lift: 1 }).speed).toBeGreaterThan(0);
    expect(play.advance(0.2, { ...forward, lift: -1 }).speed).toBe(0);
});
it('continues across a lake only when buoyant', () => {
    const terrain = { ...createTerrain('Blank world', 256, 1), edits: { '0,-1,6': 'Water' } } as const;
    const car = setAbility(fish, 'Drive', true);
    for (const object of [car, setAbility(car, 'Float', true), { ...car, material: 'Wood' as const }]) {
        const play = new SoloPlay({ ...world, terrain, objects: [object] }, object.id);
        const frame = play.advance(.1, { ...idleInput, move: 1 });
        expect(frame.speed > 0).toBe(object !== car);
    }
});

it('moves the camera with its animated block and falls back when the part is hidden', () => {
    const block = fish.sketch.grid.findIndex(Boolean);
    const part = {
        id: 'mast',
        name: 'Mast',
        blocks: [block],
        locked: false,
        hidden: false,
        pivot: block,
        axis: 'y',
        travel: 4,
        light: '#123456',
        ability: 'Automatic',
        clip: createClip('Bounce', 'y', 4)
    } as const;
    const object = { ...fish, camera: { block, yaw: 0, pitch: 0 }, parts: [part] };
    const mounted = new SoloPlay({ ...world, objects: [object] }, object.id, true);
    const start = mounted.advance(0, idleInput).camera;
    let current = start;
    for (let frame = 0; frame < 30; frame++) {
        current = mounted.advance(1 / 60, idleInput).camera;
    }
    expect(current.y - start.y).toBeCloseTo(4 * BLOCK_SIZE);
    const hidden = new SoloPlay({ ...world, objects: [{ ...object, parts: [{ ...part, hidden: true }] }] }, object.id, true);
    expect(hidden.advance(0, idleInput).camera.y).not.toBe(start.y);
});
