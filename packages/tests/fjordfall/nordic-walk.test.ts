import { Vector3 } from 'three';
import { expect, it } from 'vitest';

import { nordicWalk } from '../../../apps/fjordfall/src/home/nordic-walk.ts';
import { idleInput, SoloPlay } from '../../../apps/fjordfall/src/play/solo-play.ts';
import { computeTerrainLight } from '../../../apps/fjordfall/src/scene/landscape/compute-terrain-light.ts';
import { validateWorld } from '../../../apps/fjordfall/src/world/world-file.ts';

it('walks the bank to a cave behind the falls and back on dry ground', () => {
    const world = nordicWalk('stream');
    expect(validateWorld(world)).toEqual([]);
    const { edits } = world.terrain;
    expect(edits['1,3,-6']).toBe('Water');
    expect(edits['0,3,-8']).toBe('Rock');
    const play = new SoloPlay(world);
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 360 && frame.camera.z > -8; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.z).toBeLessThanOrEqual(-8);
    expect(frame.camera.y).toBeLessThan(2);
    for (let i = 0; i < 360 && frame.camera.z < 10; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: -1 });
    }
    expect(frame.camera.z).toBeGreaterThanOrEqual(10);
});

it('lights the two walk-in cabins at night without rewriting their roofs in winter', () => {
    const world = nordicWalk('snow');
    expect(world.terrain.edits['-5,5,1']).toBe('Rock');
    const winter = { ...world, terrain: { ...world.terrain, season: 'Winter' as const, night: true } };
    expect(validateWorld(winter)).toEqual([]);
    const lamps = new SoloPlay(winter).advance(1 / 30, idleInput).poses.filter((p) => p.lit);
    expect(lamps).toHaveLength(4);
    expect(lamps.every((lamp) => lamp.y < 2)).toBe(true);
    expect(winter.terrain.edits).toEqual(nordicWalk('summer').terrain.edits);
});

it('keeps a white and black editable drawing beside the path', () => {
    const hare = nordicWalk('example').objects.find((item) => item.name === 'Snow hare');
    expect(hare?.sketch.grid).toEqual(expect.arrayContaining([15, 16]));
});

it('shows a winter cap on the exposed roof edge above timber', () => {
    const { terrain } = nordicWalk('caps');
    const cell = { x: -5, y: 5, z: 1 };
    const axes = { u: new Vector3(1, 0, 0), v: new Vector3(0, 1, 0), normal: new Vector3(0, 0, 1) };
    const face = { material: 'Rock' as const, cell, outside: { ...cell, z: 2 }, submerged: false };
    const summer = computeTerrainLight(face, terrain, axes);
    const winter = computeTerrainLight(face, { ...terrain, season: 'Winter' }, axes);
    expect(winter.color.r).toBeGreaterThan(summer.color.r * 2);
});

it('mixes tall and young pines along the stream', () => {
    const { edits } = nordicWalk('wood').terrain;
    expect(edits['-4,8,-5']).toBe('Leaves');
    expect(edits['5,6,-4']).toBe('Leaves');
    expect(edits['5,8,-4']).toBeUndefined();
});

it.each(['Summer', 'Winter'] as const)('takes the hidden west turn into the ice cave in %s', (season) => {
    const world = nordicWalk('stream');
    const play = new SoloPlay({ ...world, terrain: { ...world.terrain, season } });
    let frame = play.advance(0, idleInput);
    for (let t = 0; t < 390 && frame.camera.z > -9; t++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    for (let t = 0; t < 300 && frame.camera.x > -13; t++) {
        frame = play.advance(1 / 60, { ...idleInput, strafe: -1 });
    }
    expect(frame.camera.x).toBeLessThan(-12);
    expect(world.objects.find((o) => o.name === 'Ice bell')?.rules[0].trigger).toBe('Interact');
    expect(world.terrain.edits['-4,3,-9']).toBe('Snow');
    for (let t = 0; t < 300 && frame.camera.x < 0; t++) {
        frame = play.advance(1 / 60, { ...idleInput, strafe: 1 });
    }
    expect(frame.camera.x).toBeGreaterThan(-.1);
});
