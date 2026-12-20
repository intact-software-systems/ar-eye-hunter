import * as THREE from 'three';
import { expect, it } from 'vitest';

import { replyPose } from '../../../../apps/fjordfall/src/drawing/wake/reply-pose.ts';
import { wakePose, wakeTravel } from '../../../../apps/fjordfall/src/drawing/wake/wake-pose.ts';
import {
    createClip,
    restPose,
    sampleAnimation
} from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { focusTool } from '../../../../apps/fjordfall/src/parts/selection-draft.ts';
import { nearClip, verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { BuildCamera } from '../../../../apps/fjordfall/src/scene/camera/build-camera.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { motionPreview } from '../../../../apps/fjordfall/src/swimming/motion-picker.tsx';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it.each(['Spin', 'Swing', 'Bob'] as const)('keeps a single dot in the phone frame throughout the first %s', (name) => {
    const paper = createWorld('dot');
    const sketch = { ...paper.sketch, depth: 1, grid: paper.sketch.grid.map((_, i) => Number(i === 2080)) };
    const source = createObject({ ...paper, sketch }, 'dot', { x: 0, z: 0 });
    const { world, motion } = motionPreview(source, name);
    const item = world.objects[0];
    const build = new BuildCamera(new THREE.PerspectiveCamera(verticalFovDegrees, 259 / 198, nearClip, 300));
    build.open({ worldId: world.id, mode: 'Create', purpose: 'motion', item });
    const tool = focusTool(item.id, motion);
    const material = new THREE.MeshLambertMaterial();
    const mesh = new CreationMesh(item, material, tool);
    const screen = new THREE.Box3();
    const travel = wakeTravel(item.sketch);
    try {
        for (let frame = 0; frame <= 40; frame++) {
            const wake = wakePose({ clip: motion.clip, travel, still: false }, frame / 60);
            for (const pose of [wake.pose, replyPose(wake.pose, { side: -1, travel }, .2), replyPose(wake.pose, { side: 1, travel }, .2)]) {
                mesh.build({ ...tool, ...wake, pose });
                const dot = mesh.pieces[0].surface.mesh;
                for (let index = 0; index < dot.geometry.getAttribute('position').count; index++) {
                    const point = dot.getVertexPosition(index, new THREE.Vector3());
                    screen.expandByPoint(point.applyMatrix4(dot.matrixWorld).project(build.camera));
                }
            }
        }
        expect(screen.max.y).toBeLessThan(1);
        expect(screen.min.y).toBeGreaterThan(-1);
        expect(screen.min.x).toBeGreaterThan(-1);
        expect(screen.max.x).toBeLessThan(1);
    }
    finally {
        mesh.dispose();
        material.dispose();
    }
});

it('lifts and rocks once over the selected motion, then settles into its exact timing', () => {
    const clip = createClip('Spin', 'y', 3);
    const motion = { clip, travel: 2, still: false };
    expect(wakePose(motion, 0)).toEqual({ pose: restPose, wakeTime: 0 });
    const first = wakePose(motion, .16);
    const second = wakePose(motion, .48);
    expect(first.pose.translation[1]).toBeGreaterThan(0);
    expect(first.pose.rotation[2] * second.pose.rotation[2]).toBeLessThan(0);
    expect(first.pose.rotation[1]).toBeCloseTo(360 * .16);
    expect(first.pose.scale).toBe(1);
    for (const time of [.65, 1.16, 5.48]) {
        expect(wakePose(motion, time)).toEqual({ pose: sampleAnimation(clip, time), wakeTime: time });
    }
});

it('holds a readable joint pose with no extra lift or drift in still mode', () => {
    const clip = createClip('Bob', 'y', 3);
    const motion = { clip, travel: 1, still: true };
    const still = wakePose(motion, 0);
    expect(still).toEqual({ pose: sampleAnimation(clip, .37), wakeTime: .37 });
    expect(wakePose(motion, 23)).toEqual(still);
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
        const preview = { ...tool, ...wakePose({ clip: body.clip, still: false, travel: 1 }, 1 / 3) };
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
