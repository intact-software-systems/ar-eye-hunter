// @vitest-environment happy-dom
import * as THREE from 'three';
import {
    expect,
    it,
    vi
} from 'vitest';

import { createTrickStage } from '../../../../apps/fjordfall/src/controls/stage-renderer.ts';
import { Daylight } from '../../../../apps/fjordfall/src/scene/landscape/daylight.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

vi.mock('three', async (original) => ({
    ...await original<typeof import('three')>(),
    WebGLRenderer: class {
        setPixelRatio() {}
        setSize() {}
        render(scene: THREE.Scene, camera: THREE.Camera) {
            scene.updateMatrixWorld();
            camera.updateMatrixWorld();
        }
        dispose() {}
        forceContextLoss() {}
    }
}));

function preview(width: number, depth: number, level: number) {
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: width }, clientHeight: { value: 140 } });
    const world = createWorld('bay');
    const grid = world.sketch.grid.map((_, i) => i < 64 || (depth > 1 && i % 64 === 0) ? 3 : 0);
    const item = { ...createObject(world, 'tail', { x: 0, z: 7 }), sketch: { ...world.sketch, depth, grid } };
    return createTrickStage(canvas, item, { level });
}

it('keeps an off-centre stripe and a deep L inside the fixed frame through all eight turns', () => {
    for (const width of [140, 460]) {
        for (const depth of [1, 16]) {
            const stage = preview(width, depth, 0);
            const { camera, pivot } = stage.life;
            try {
                stage.draw({ yaw: 0, roll: 0, lift: .32 }, 'Day');
                const frame = camera.projectionMatrix.clone();
                for (let i = 0; i < 8; i++) {
                    stage.draw({ yaw: i * Math.PI / 4, roll: 0, lift: .32 }, 'Night');
                    const bounds = new THREE.Box3().setFromObject(pivot, true);
                    for (const corner of [bounds.min, bounds.max]) {
                        const point = corner.project(camera);
                        expect(Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z))).toBeLessThan(1);
                    }
                    expect(camera.projectionMatrix.equals(frame)).toBe(true);
                }
            }
            finally {
                stage.dispose();
            }
        }
    }
});

it('matches the fixed daylight rig at Low and Ultra and darkens both lights at night', () => {
    const world = new Daylight(new THREE.Scene());
    for (const level of [0, 3]) {
        const stage = preview(320, 1, level);
        try {
            world.illuminate(undefined, new THREE.Vector3(), { level, seconds: 0, reduced: true, skyVisible: false });
            const sun = stage.life.scene.children.find((light) => light instanceof THREE.DirectionalLight)!;
            const sky = stage.life.scene.children.find((light) => light instanceof THREE.HemisphereLight)!;
            stage.draw({ yaw: 0, roll: 0, lift: .32 }, 'Day');
            expect(sun.color.equals(world.sun.color)).toBe(true);
            expect(sun.intensity).toBe(world.sun.intensity);
            expect(sky.intensity).toBe(world.ambient.intensity);
            stage.draw({ yaw: 0, roll: 0, lift: .32 }, 'Night');
            expect(sun.intensity).toBeLessThan(world.sun.intensity);
            expect(sky.intensity).toBeLessThan(world.ambient.intensity);
        }
        finally {
            stage.dispose();
        }
    }
});
