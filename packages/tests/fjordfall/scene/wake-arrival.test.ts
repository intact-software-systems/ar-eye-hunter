import * as THREE from 'three';
import { expect, it } from 'vitest';

import { wholeCreation } from '../../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { createClip, type PartPose } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { focusTool } from '../../../../apps/fjordfall/src/parts/selection-draft.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { boot, world } from './travel/travel-fixture.ts';

const motion = { ...wholeCreation(boot), id: 'bob', ability: 'Automatic' as const, clip: createClip('Bob', 'y', 3) };
const item = { ...boot, parts: [motion] };
const wake: PartPose = { translation: [1, 2, 0], rotation: [0, 350, -8], scale: 1.1 };

it('shows the released pose at the first displayed tick while controls and the live clip advance', () => {
    const play = new SoloPlay({ ...world, objects: [item] });
    play.startAtCreation(item.id);
    const material = new THREE.MeshLambertMaterial();
    const mesh = new CreationMesh(item, material);
    const actual = mesh.pieces[0].surface.mesh;
    const reference = new CreationMesh(item, material);
    try {
        mesh.build({ ...focusTool(item.id, motion), pose: wake });
        const initial = actual.matrixWorld.clone();
        const drive = { ...idleInput, move: 1 };
        function advance(reduced = false) {
            const frame = play.advance(.05, drive);
            const pose = frame.poses[0];
            const input = { pose, reduced, tick: frame.tick };
            mesh.play(input);
            reference.play(input);
            mesh.root.updateMatrixWorld(true);
            reference.root.updateMatrixWorld(true);
            return pose;
        }
        mesh.arrive(wake);
        const start = advance();
        expect(actual.matrixWorld).toEqual(initial);
        const moving = advance();
        expect(moving.z).not.toBe(start.z);
        expect(actual.matrixWorld).not.toEqual(initial);
        expect(actual.matrixWorld.elements[0]).toBeGreaterThan(1);
        const live = reference.pieces[0].surface.mesh;
        expect(actual.matrixWorld).not.toEqual(live.matrixWorld);
        for (let i = 0; i < 6; i++) {
            advance();
        }
        expect(actual.matrixWorld).toEqual(live.matrixWorld);
        mesh.arrive(wake);
        advance(true);
        expect(actual.matrixWorld).toEqual(live.matrixWorld);
        advance();
        expect(actual.matrixWorld).toEqual(live.matrixWorld);
        mesh.arrive(wake);
        mesh.build();
        advance();
        expect(actual.matrixWorld).toEqual(live.matrixWorld);
    }
    finally {
        mesh.dispose();
        reference.dispose();
        material.dispose();
    }
});
