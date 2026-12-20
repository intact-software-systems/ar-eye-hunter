import { MeshLambertMaterial } from 'three';
import { expect, it } from 'vitest';

import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    restPose,
    sampleAnimation,
    validateAnimation,
    type AnimationKey
} from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { recordedClip, recordMotion } from '../../../../apps/fjordfall/src/parts/animation/record-motion.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { focusTool } from '../../../../apps/fjordfall/src/parts/selection-draft.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const start = [{ ...restPose, time: 0 }];

it('keeps rest, chronology and final displacement during a long drag', () => {
    let keys: readonly AnimationKey[] = start;
    for (let index = 0; index <= 700; index++) {
        keys = recordMotion(keys, { elapsed: index / 10, x: index, y: -index });
        expect(keys.length).toBeLessThanOrEqual(64);
    }
    expect(keys[0]).toEqual({ ...restPose, time: 0 });
    expect(keys.at(-1)).toMatchObject({ time: 60, translation: [64, -64, 0] });
    expect(keys.slice(1).every((key, index) => key.time > keys[index].time)).toBe(true);
    expect(recordedClip(keys)).toMatchObject({ name: 'Recorded', duration: 60, loop: false, keys });
});

it('preserves the timing of a quick joint flick that returns home within 100 ms', () => {
    let keys: readonly AnimationKey[] = start;
    for (const [elapsed, x] of [[.025, -3], [.05, -6], [.075, -3], [.095, 0]]) {
        keys = recordMotion(keys, { elapsed, x, y: 0, axis: 'z' });
    }
    const clip = recordedClip(keys, 'z');
    expect(clip.keys.map((key) => key.rotation[2])).toEqual([0, -30, -60, -30, 0, 0]);
    expect(sampleAnimation(clip, .05).rotation[2]).toBeCloseTo(-60);
    expect(clip.duration).toBeCloseTo(.295);
});

it('keeps a rest key and the latest angle when joint samples share a timestamp', () => {
    let keys: readonly AnimationKey[] = start;
    for (const [elapsed, x] of [[0, 2], [.03, 4], [.03, 5]]) {
        keys = recordMotion(keys, { elapsed, x, y: 0, axis: 'z' });
    }
    const clip = recordedClip(keys, 'z');
    const arm = createPart({ id: 'arm', name: 'Arm', blocks: [10], light: '#ffffff' });
    expect(validateAnimation({ ...arm, clip })).toEqual([]);
    expect(clip.keys[0]).toEqual(start[0]);
    expect(clip.keys.map((key) => key.rotation[2])).toEqual([0, 20, 50, 0]);
    expect(clip.keys.at(-1)).toEqual({ ...restPose, time: clip.duration });
});

it('keeps the minimum duration of an ordinary movement recording', () => {
    const keys = recordMotion(start, { elapsed: .025, x: 2, y: 0 });
    expect(recordedClip(keys).duration).toBe(.1);
});

it('turns around the chosen axis, ignores vertical drag and eases into the next loop', () => {
    const keys = recordMotion(start, { elapsed: .8, x: -4.5, y: 20, axis: 'y' });
    const clip = recordedClip(keys, 'y');
    expect(clip).toMatchObject({ name: 'Joint dance', duration: 1, loop: true });
    expect(sampleAnimation(clip, .8)).toEqual({ ...restPose, rotation: [0, -45, 0] });
    expect(sampleAnimation(clip, .9).rotation[1]).toBeCloseTo(-22.5);
    expect(sampleAnimation(clip, 1)).toEqual(restPose);
    expect(sampleAnimation(clip, 1.4).rotation[1]).toBeCloseTo(-22.5);
});

it('retains the last drag angle and a full return at both recording limits', () => {
    let keys: readonly AnimationKey[] = start;
    for (let index = 1; index <= 63; index++) {
        keys = recordMotion(keys, { elapsed: index * 60 / 63, x: index, y: 0, axis: 'x' });
    }
    const clip = recordedClip(keys, 'x');
    expect(clip.keys.length).toBeLessThanOrEqual(64);
    expect(clip.keys.slice(1).every((key, i) => key.time > clip.keys[i].time)).toBe(true);
    expect(clip.keys.at(-2)).toEqual({ ...restPose, time: 59.8, rotation: [120, 0, 0] });
    expect(clip.keys.at(-1)).toEqual({ ...restPose, time: 60 });
    expect(clip.duration).toBe(60);
});

it('keeps the rendered joint anchored at its selected end during a turn', () => {
    const sketch = createSketch();
    const grid = sketch.grid.slice();
    grid.fill(5, 10, 14);
    const part = { ...createPart({ id: 'arm', name: 'Arm', blocks: [10, 11, 12], light: '#ffffff' }), pivot: 12 };
    const model = {
        ...createObject(createWorld('bay'), 'robot', { x: 0, z: 0 }),
        sketch: { ...sketch, grid, depth: 1 },
        parts: [part]
    };
    const tool = focusTool(model.id, part);
    const material = new MeshLambertMaterial();
    const mesh = new CreationMesh(model, material, tool);
    try {
        const arm = mesh.pieces.find((piece) => piece.selected)!;
        const keys = recordMotion(start, { elapsed: .5, x: -18, y: 8, axis: 'z' });
        mesh.build({ ...tool, pose: sampleAnimation(recordedClip(keys, 'z'), .5) });
        expect(arm.surface.mesh.position).toEqual(arm.pivot);
        expect(arm.surface.mesh.rotation.z).toBeCloseTo(-2 * Math.PI / 3);
    }
    finally {
        mesh.dispose();
        material.dispose();
    }
});
