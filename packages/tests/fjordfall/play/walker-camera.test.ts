import { expect, it } from 'vitest';

import { proposePower } from '../../../../apps/fjordfall/src/abilities/movement-power.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { GRID_SIZE } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { firstPersonRadius } from '../../../../apps/fjordfall/src/scene/camera/camera-fit.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it.each(['Walk', 'Drive', 'Fly'] as const)('keeps the %s chase view under a high overhang', (power) => {
    const terrain = createTerrain('Blank world', 256, 715);
    const world = { ...createWorld('plain'), terrain, sketch: createTrout() };
    const trout = createObject(world, 'trout', { x: 10.5, z: 10.5 });
    const rider = proposePower(world, trout, power);
    if (typeof rider === 'string') {
        throw new Error(rider);
    }
    const placed = { ...world, objects: [rider] };
    const aspect = 390 / 844;
    function camera(edits: typeof terrain.edits) {
        const play = new SoloPlay({ ...placed, terrain: { ...terrain, edits } });
        play.startAtCreation(trout.id, aspect);
        return play.advance(1 / 60, { ...idleInput, aspect }).camera;
    }
    const clear = camera({});
    expect(clear.y).toBeLessThan(20);
    expect(camera({ '10,20,13': 'Wood' })).toEqual(clear);
});

it('keeps the Archipelago walker visible past the pine on Steer it and while moving forward', () => {
    const terrain = starterTerrain('Archipelago');
    const world = { ...createWorld('bay'), terrain, sketch: createTrout() };
    // The shore placement faces away from the pine at (12, 7).
    const trout = createObject(world, 'trout', { x: 12.7, z: 1.7 });
    const walker = proposePower(world, { ...trout, speed: 2 }, 'Walk');
    if (typeof walker === 'string') {
        throw new Error(walker);
    }
    const aspect = 390 / 844;
    const play = new SoloPlay({ ...world, objects: [walker] });
    play.startAtCreation(walker.id, aspect);
    for (let tick = 0; tick <= 96; tick++) {
        const frame = play.advance(1 / 60, { ...idleInput, aspect, move: tick ? 1 : 0 });
        const pose = frame.poses.find((body) => body.id === walker.id)!;
        const { camera } = frame;
        expect(Math.hypot(camera.x - pose.x, camera.z - pose.z)).toBeGreaterThan(firstPersonRadius);
        expect(pose.x).toBeCloseTo(walker.x);
        if (tick === 96) {
            expect(pose.z).toBeLessThan(walker.z);
        }
        // Trace the rendered sight line down to the legs, below the camera's clearance check.
        const materials = new Set<string>();
        for (let step = 0; step < 100; step++) {
            const t = step / 100;
            const cell = terrainCell(terrain, {
                x: Math.floor(camera.x + t * (pose.x - camera.x)),
                y: Math.floor(camera.y + t * (pose.y + .5 - camera.y)),
                z: Math.floor(camera.z + t * (pose.z - camera.z))
            });
            materials.add(cell);
        }
        expect([...materials], 'tick ' + tick).toEqual(['Air']);
    }
});

it('keeps the chase view when a one-block-deep driver stops against a tall drawing', () => {
    const world = createWorld('cove');
    function panel(z: number, width: number, height: number) {
        const grid = world.sketch.grid.map((_, i) => Number(i % GRID_SIZE < width && i < height * GRID_SIZE));
        return createObject({ ...world, sketch: { ...world.sketch, depth: 1, grid } }, 'panel-' + z, { x: 0, z });
    }
    const post = panel(7, 1, 21);
    const driver = proposePower(world, panel(8, 24, 12), 'Drive');
    if (typeof driver === 'string') {
        throw new Error(driver);
    }
    const play = new SoloPlay({ ...world, objects: [post, driver] });
    const aspect = 390 / 844;
    play.startAtCreation(driver.id, aspect);
    const gas = { ...idleInput, aspect, move: 1 };
    for (let tick = 0; tick < 54; tick++) {
        play.advance(1 / 60, gas);
    }
    const frame = play.advance(1 / 60, { ...idleInput, aspect });
    const stopped = frame.poses.find((pose) => pose.id === driver.id)!;
    expect(stopped.z).toBeCloseTo(7.1);
    expect(frame.camera.z - stopped.z).toBeGreaterThan(firstPersonRadius);
});
