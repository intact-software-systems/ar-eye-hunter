import * as THREE from 'three';
import { expect, it } from 'vitest';

import { Fjord } from '../../../../apps/fjordfall/magic-pencil/fjord.ts';

it('supports the explorer at the landing and fills the foreground in both orientations', () => {
    const fjord = new Fjord();
    for (const [width, height] of [[10.5, 23], [23, 10.5]]) {
        fjord.frame(width, height);
        fjord.pose(2);
        fjord.model.updateMatrixWorld();
        expect(surface(fjord, 0, 3.95)).toBeCloseTo(0.22);
        expect(surface(fjord, 0, 45)).toBeCloseTo(0.22);
        expect(surface(fjord, 0, 3.7)).toBeUndefined();
        for (const side of [-1, 1]) {
            expect(surface(fjord, side, 4)).toBeGreaterThan(0.55);
            expect(surface(fjord, side * 1.23, 4)).toBeCloseTo(0, 1);
        }
    }
    fjord.dispose();
});

it('leaves the surrounding water clear for the backdrop and the pencil', () => {
    const fjord = new Fjord();
    fjord.frame(10.5, 23);
    fjord.model.updateMatrixWorld();
    const bounds = new THREE.Box3().setFromObject(fjord.model);
    expect(bounds.min.z).toBeGreaterThan(3.5);
    expect(bounds.min.x).toBeGreaterThan(-2);
    expect(bounds.max.x).toBeLessThan(2);
    fjord.dispose();
});

function surface(fjord: Fjord, x: number, z: number) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, 10, z), new THREE.Vector3(0, -1, 0));
    return ray.intersectObject(fjord.model)[0]?.point.y;
}
