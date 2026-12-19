import { PerspectiveCamera, Vector3 } from 'three';
import { expect, it } from 'vitest';

import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { nearClip, verticalFovDegrees } from '../../../../../apps/fjordfall/src/play/visibility.ts';
import type { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { ResidentEncounter } from '../../../../../apps/fjordfall/src/scene/residents/resident-encounter.ts';
import { starterTerrain } from '../../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

const landscapes = ['Archipelago', 'Highlands', 'Snowlands', 'Grasslands', 'Sky Islands'] as const;

it.each(landscapes)('fits the full demonstration on a phone when walking straight to the prompt in %s', (landscape) => {
    const world = { ...createWorld('visit'), terrain: starterTerrain(landscape) };
    const play = new SoloPlay(world);
    const encounter = new ResidentEncounter(world);
    const aspect = 360 / 740;
    const camera = new PerspectiveCamera(verticalFovDegrees, aspect, nearClip, 300);
    const objects = new Map<string, CreationMesh>();
    try {
        for (let step = 0; step < 90; step++) {
            const frame = play.advance(1 / 60, { ...idleInput, aspect, move: 1 });
            encounter.advance(frame, { walker: play.walkingView(), reduced: false, level: 1 }, objects);
            if (!encounter.near) {
                continue;
            }
            const { x, y, z, pitch, yaw } = frame.camera;
            camera.position.set(x, y, z);
            camera.rotation.set(pitch, yaw, 0, 'YXZ');
            camera.updateMatrixWorld();

            // The animated cast can reach either edge of the two-metre clearing.
            const site = encounter.root.position;
            for (const edge of [-1, 1]) {
                const point = new Vector3(site.x + edge, 1, site.z + 1).project(camera);
                expect(Math.abs(point.x)).toBeLessThan(1);
            }
            return;
        }
        expect.fail('No prompt on the straight approach');
    }
    finally {
        encounter.dispose();
    }
});
