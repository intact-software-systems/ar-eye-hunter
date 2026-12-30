import * as THREE from 'three';
import { expect, it } from 'vitest';

import { Explorer } from '../../../../apps/fjordfall/friend/explorer.ts';

it('breathes at rest with feet planted at the position and heading chosen by the scene', () => {
    const explorer = new Explorer();
    explorer.model.position.set(2, 3, -1);
    explorer.model.rotation.y = 1;
    explorer.pose(0, false);
    const standing = new THREE.Box3().setFromObject(explorer.model, true);
    expect(standing.min.y).toBeCloseTo(3);
    expect(standing.max.y).toBeCloseTo(4.6, 1);

    explorer.pose(0.6, false);
    const breathing = new THREE.Box3().setFromObject(explorer.model, true);
    expect(breathing.min.y).toBeCloseTo(3);
    expect(Math.abs(breathing.max.y - standing.max.y)).toBeGreaterThan(0.005);
    expect(explorer.model.position.toArray()).toEqual([2, 3, -1]);
    expect(explorer.model.rotation.y).toBe(1);
});

it('alternates the leading boot along the forward axis and brings both feet together on stop', () => {
    const explorer = new Explorer();
    const leads = [];
    for (let frame = 0; frame < 20; frame++) {
        explorer.pose(frame / 20, true);
        explorer.model.updateMatrixWorld();
        leads.push(bootFront(explorer, 0.13) - bootFront(explorer, -0.13));
    }
    expect(Math.min(...leads)).toBeLessThan(-0.15);
    expect(Math.max(...leads)).toBeGreaterThan(0.15);

    explorer.pose(1, false);
    explorer.model.updateMatrixWorld();
    expect(bootFront(explorer, 0.13)).toBeCloseTo(bootFront(explorer, -0.13));
});

function bootFront(explorer: Explorer, x: number) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, 0.14, 1), new THREE.Vector3(0, 0, -1));
    const [hit] = ray.intersectObject(explorer.model);
    expect(hit).toBeDefined();
    return hit.point.z;
}
