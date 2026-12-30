import * as THREE from 'three';
import { expect, it } from 'vitest';

import { scenery } from '../../../../apps/fjordfall/friend/scenery.ts';

const island = scenery();
island.updateMatrixWorld();

it('gives walkers level ground all the way to the travel limit', () => {
    const ray = new THREE.Raycaster();
    ray.ray.direction.set(0, -1, 0);
    for (const radius of [0, 1.8, 3.5, 4.25]) {
        for (let spoke = 0; spoke < 36; spoke++) {
            const angle = spoke * Math.PI / 18;
            ray.ray.origin.set(radius * Math.cos(angle), 5, radius * Math.sin(angle));
            const surface = ray.intersectObject(island)[0]?.point.y;
            expect(surface).toBeGreaterThanOrEqual(-0.01);
            expect(surface).toBeLessThan(0.02);
        }
    }
});

it('frames the clearing with tall scenery behind the walkers and keeps the foreground open', () => {
    const bounds = new THREE.Box3().setFromObject(island);
    expect(bounds.max.y).toBeGreaterThan(1.55);
    expect(bounds.min.x).toBeGreaterThan(-5.9);
    expect(bounds.max.x).toBeLessThan(5.9);

    const sightline = new THREE.Raycaster();
    sightline.ray.direction.set(0, 0.6, 0.8);
    for (let x = -4; x <= 4; x += 0.5) {
        sightline.ray.origin.set(x, 0.35, Math.sqrt(4.25 ** 2 - x ** 2));
        expect(sightline.intersectObject(island)).toHaveLength(0);
    }
});

it('batches the entire static island into a handful of mobile draw calls', () => {
    let draws = 0;
    island.traverseVisible((object) => {
        if (object instanceof THREE.Mesh) {
            draws += Array.isArray(object.material) ? object.geometry.groups.length : 1;
        }
    });
    expect(draws).toBeGreaterThan(0);
    expect(draws).toBeLessThanOrEqual(4);
});
