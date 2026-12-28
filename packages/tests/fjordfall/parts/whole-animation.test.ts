import { Box3, MeshLambertMaterial } from 'three';
import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { reconcileCreation } from '../../../../apps/fjordfall/src/drawing/revision/reconcile-creation.ts';
import { copyWorld } from '../../../../apps/fjordfall/src/library/placement/copy-world.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { computeSketchEdit, type ObjectPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('bay');
const sketch = createTrout();
const block = sketch.grid.findIndex(Boolean);
const whole: ObjectPart = {
    whole: true,
    id: 'body',
    name: 'Whole creation',
    blocks: [],
    pivot: block,
    locked: false,
    hidden: false,
    axis: 'y',
    travel: 4,
    light: '#123456',
    ability: 'Automatic',
    clip: createClip('Bounce', 'y', 4)
};
const tail: ObjectPart = {
    id: 'tail',
    name: 'Tail',
    blocks: [block],
    pivot: block,
    locked: false,
    hidden: false,
    axis: 'x',
    travel: 2,
    light: '#abcdef',
    ability: 'Automatic',
    clip: createClip('Bounce', 'x', 2)
};
const fish = { ...createObject(world, 'fish', { x: 0, z: 7 }), sketch, parts: [whole, tail], camera: { block, yaw: 0, pitch: 0 } };
const bay = { ...world, objects: [fish] };

it('preserves one independent whole track through edits and library transfer', () => {
    expect(validateWorld(bay)).toEqual([]);
    expect(computeSketchEdit(fish, sketch)?.parts).toEqual(fish.parts);
    expect(reconcileCreation(fish, 2).after.parts).toContainEqual(whole);
    let id = 0;
    const copy = copyWorld(bay, new Map(), () => 'copy' + ++id).right!;
    expect(validateWorld(copy)).toEqual([]);
    expect(copy.objects[0].parts?.[0]).toMatchObject({ whole: true, clip: whole.clip });
    expect(copy.objects[0].parts?.[0].id).not.toBe(whole.id);
    for (const parts of [[whole, { ...whole, id: 'other' }], [{ ...whole, blocks: [block] }], [{ ...tail, blocks: [] }]]) {
        expect(validateWorld({ ...world, objects: [{ ...fish, parts }] })).not.toEqual([]);
    }
});

it('applies parent motion to the rendered body and the camera attached to a moving part', () => {
    const play = new SoloPlay(bay, fish.id, { mode: 'camera' });
    const mesh = new CreationMesh(fish, new MeshLambertMaterial());
    const start = play.advance(0, idleInput);
    mesh.play({ pose: start.poses[0], tick: 0, reduced: false });
    const base = new Box3().setFromObject(mesh.root).min.y;
    let frame = start;
    for (let i = 0; i < 30; i++) {
        frame = play.advance(1 / 60, idleInput);
    }
    mesh.play({ pose: frame.poses[0], tick: frame.tick, reduced: false });
    expect(new Box3().setFromObject(mesh.root).min.y - base).toBeCloseTo(.4);
    expect(frame.camera.x - start.camera.x).toBeCloseTo(.2);
    expect(frame.camera.y - start.camera.y).toBeCloseTo(.4);
    mesh.dispose();
});

it('starts on approach then contact, holds the tick and retriggers on return', () => {
    const target = { ...fish, z: 5, parts: [{ ...whole, ability: 'Approach' as const }, { ...tail, ability: 'Touch' as const }] };
    const level = { ...world, objects: [target] };
    const play = new SoloPlay(level);
    function walk(move: number, steps: number) {
        let frame = play.advance(0, idleInput);
        for (let i = 0; i < steps; i++) {
            frame = play.advance(1 / 60, { ...idleInput, move });
        }
        return frame.poses[0].animations;
    }
    expect(walk(0, 1)).toEqual([]);
    const first = walk(1, 110);
    expect(first.map((a) => a.id)).toEqual(['body', 'tail']);
    expect(first[0].start).toBeLessThan(first[1].start);
    expect(walk(1, 20)).toEqual(first);
    walk(-1, 90);
    const again = walk(1, 110);
    expect(again[0].start).toBeGreaterThan(first[1].start);
    expect(again[1].start).toBeGreaterThan(again[0].start);
    expect(validateWorld(level)).toEqual([]);
});
