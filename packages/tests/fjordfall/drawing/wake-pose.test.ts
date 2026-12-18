import * as THREE from 'three';
import { expect, it } from 'vitest';

import { wakePose } from '../../../../apps/fjordfall/src/drawing/wake-pose.ts';
import { createClip, restPose, sampleAnimation } from '../../../../apps/fjordfall/src/parts/animation.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { focusTool } from '../../../../apps/fjordfall/src/parts/selection-draft.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('lifts and rocks once over the selected motion, then settles into its exact timing', () => {
    const clip = createClip('Spin', 'y', 3);
    expect(wakePose(clip, 0, false)).toEqual({ pose: restPose, wakeTime: 0 });
    const first = wakePose(clip, .16, false);
    const second = wakePose(clip, .48, false);
    expect(first.pose.translation[1]).toBeGreaterThan(0);
    expect(first.pose.rotation[2] * second.pose.rotation[2]).toBeLessThan(0);
    expect(first.pose.rotation[1]).toBeCloseTo(360 * .16);
    expect(first.pose.scale).toBe(1);
    for (const time of [.65, 1.16, 5.48]) {
        expect(wakePose(clip, time, false)).toEqual({ pose: sampleAnimation(clip, time), wakeTime: time });
    }
});

it('holds a readable joint pose with no extra lift or drift in still mode', () => {
    const clip = createClip('Bob', 'y', 3);
    const still = wakePose(clip, 0, true);
    expect(still).toEqual({ pose: sampleAnimation(clip, .37), wakeTime: .37 });
    expect(wakePose(clip, 23, true)).toEqual(still);
});

it('flexes only the authored automatic wing during Wake and restores the resting editor pose', () => {
    const world = createWorld('garden');
    const wing = {
        ...createPart({ id: 'wing', name: 'Wing', blocks: [0, 1], light: '#ffd400' }),
        ability: 'Automatic',
        clip: createClip('Flap', 'x', 1)
    } as const;
    const manual = { ...wing, id: 'tail', name: 'Tail', blocks: [3], pivot: 3, ability: 'Manual' } as const;
    const body = { ...wing, id: 'body', name: 'Body', whole: true, blocks: [], pivot: 2, clip: createClip('Bob', 'y', 3) } as const;
    const item: WorldObject = {
        ...createObject(world, 'moth', { x: 0, z: 0 }),
        sketch: { ...world.sketch, grid: world.sketch.grid.map((_, i) => i < 4 ? i + 1 : 0), depth: 1 },
        parts: [wing, manual, body]
    };
    const material = new THREE.MeshLambertMaterial();
    const tool = focusTool(item.id, body);
    const mesh = new CreationMesh(item, material, tool);
    try {
        const active = mesh.pieces.find((piece) => piece.part === wing)!;
        const idle = mesh.pieces.find((piece) => piece.part === manual)!;
        const preview = { ...tool, ...wakePose(body.clip, 1 / 3, false) };
        mesh.build(preview);
        expect(active.surface.mesh.rotation.x).toBeCloseTo(Math.PI / 4);
        expect(active.surface.mesh.position).toEqual(active.pivot);
        expect(idle.surface.mesh.rotation.x).toBe(0);
        mesh.build({ ...tool, pose: restPose });
        expect(active.surface.mesh.rotation.x).toBe(0);
    }
    finally {
        mesh.dispose();
        material.dispose();
    }
});
