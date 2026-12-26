import * as THREE from 'three';
import { expect, it } from 'vitest';

import { BLOCK_SIZE, blockCenter, computeVolume, type Sketch } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { starter, starterPatterns } from '../../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createAdventure } from '../../../../../apps/fjordfall/src/games/create-adventure.ts';
import { extrude } from '../../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { movementPath } from '../../../../../apps/fjordfall/src/parts/movement-path.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { groundLevel, terrainCell } from '../../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

function course(sketch: Sketch = starter(starterPatterns.Plane)) {
    const world = createWorld('colours');
    const source = { ...createObject(world, 'drawing', { x: 0, z: 3 }), sketch };
    const result = createAdventure({ world, source, adventure: 'The Lost Colours', power: 'Drive' });
    expect(result.left).toBeUndefined();
    return result.right!;
}

it('keeps a level snowy clearing beyond the last flower for the victory view', () => {
    const terrain = course().terrain!;
    for (let z = -5; z >= -14; z--) {
        for (let x = -3; x <= 3; x++) {
            expect(groundLevel(terrain, { x, z }), `ground at ${x}, ${z}`).toBe(0);
            expect(terrainCell(terrain, { x, y: -1, z })).toBe('Snow');
        }
    }
});

it('brings all three flowers to life by driving the drawing down the trail', () => {
    const world = course();
    const play = new SoloPlay(world);
    play.startAtCreation('ride');
    const progress = new Set<string>();
    for (let tick = 0; tick < 180; tick++) {
        const frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        progress.add(frame.game!.progress);
    }
    expect(progress.size).toBe(4);
    const final = play.advance(.1, idleInput);
    expect(final.game?.result).toBe('solo won');
    const fresh = new SoloPlay(world).advance(.1, idleInput);
    expect(fresh.game?.result).toBe('');
    const paint = new THREE.MeshLambertMaterial();
    for (const flower of world.objects.slice(1)) {
        const model = new CreationMesh(flower, paint);
        const volume = computeVolume(flower.sketch);
        const pixel = flower.parts![0].blocks[0];
        const point = new THREE.Vector3(...blockCenter(volume, pixel)).multiplyScalar(BLOCK_SIZE * flower.scale!);
        point.z += 1;
        const ray = new THREE.Raycaster(point, new THREE.Vector3(0, 0, -1));
        const snow = model.pieces.find((piece) => piece.part)?.surface.mesh;
        for (const frame of [fresh, final]) {
            model.play({ pose: frame.poses.find((pose) => pose.id === flower.id)!, tick: frame.tick, reduced: true });
            model.root.updateMatrixWorld();
            const hit = ray.intersectObject(model.root)[0];
            expect(hit.object === snow).toBe(frame === fresh);
        }
        model.dispose();
    }
    paint.dispose();
});

it('lets even a single block restore all three flowers going straight ahead', () => {
    const play = new SoloPlay(course(extrude(['1'], 1)));
    play.startAtCreation('ride');
    for (let tick = 0; tick < 180; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(play.advance(0, idleInput).game?.result).toBe('solo won');
});

it.each(
    [
        { kind: 'Flash lights', target: 'colour-yellow' },
        { kind: 'Toggle animation', target: 'colour-yellow', name: 'snow' }
    ] as const
)('accepts $kind out of order and keeps the colour restored on a repeat', (action) => {
    const world = course();
    const [ride, ...flowers] = world.objects;
    const wired = {
        ...ride,
        rules: [{
            id: 'signal',
            trigger: 'Lights input' as const,
            actions: [action]
        }]
    };
    const play = new SoloPlay({ ...world, objects: [wired, ...flowers] });
    play.startAtCreation('ride');
    const signal = { ...idleInput, lights: true };
    expect(play.advance(1 / 60, signal).game?.progress).toContain('1/3');
    for (let tick = 0; tick < 80; tick++) {
        play.advance(1 / 60, idleInput);
    }
    const repeat = play.advance(1 / 60, signal);
    expect(repeat.game?.progress).toContain('1/3');
    expect(repeat.poses.find((pose) => pose.id === action.target)?.animations).toEqual([{ id: 'snow', start: 1 }]);
    for (let tick = 0; tick < 110; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(play.advance(0, idleInput).game?.result).toBe('solo won');
});

it('lets a second drawing restore the whole garden on my path while I stay still', () => {
    const world = course();
    const helper = { ...createObject(world, 'helper', { x: -4, z: 6 }), sketch: starter(['RR', 'RY']) };
    const trail = movementPath(helper, world.objects.slice(1).map(({ x, z }) => ({ x, z })), world);
    expect(trail.problem).toBe('');
    const project = { ...world, objects: [...world.objects, trail.item!] };
    expect(validateWorld(project)).toEqual([]);
    const play = new SoloPlay(project);
    for (let step = 0; step < 160; step++) {
        play.advance(.1, idleInput);
    }
    expect(play.advance(0, idleInput).game?.result).toBe('solo won');
});
